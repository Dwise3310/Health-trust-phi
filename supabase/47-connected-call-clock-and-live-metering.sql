-- Sure Health · 47 · connected-time clock, per-member deadline and authoritative live status
-- Apply manually in Supabase SQL Editor after migration 46.
-- Rotate the cron credential so Supabase and Vercel use the same secret.
update public.call_system_secrets set cron_secret_hash=decode('ba4e9720d33e8bd27424c860b949cc70bac6ecb5a0c15ecabf5a192cd3b255c5','hex'),cron_secret=null,updated_at=now() where id=1;
update public.push_server_config set cron_secret_hash='ba4e9720d33e8bd27424c860b949cc70bac6ecb5a0c15ecabf5a192cd3b255c5',updated_at=now() where id=1;
alter table public.audio_calls
  add column if not exists connected_at timestamptz,
  add column if not exists call_deadline_at timestamptz;

create or replace function public.sh_call_settle_participant(p_participant_id uuid,p_elapsed_seconds numeric default null)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $
declare p public.audio_call_participants%rowtype; bal numeric; new_bal numeric;
 quota numeric; sub_id bigint; elapsed numeric; charge_seconds numeric;
 affordable numeric; rate numeric; due numeric; warning numeric; source text;
begin
 select * into p from public.audio_call_participants where id=p_participant_id for update;
 if not found or p.status<>'joined' or p.participant_role<>'member' then return json_build_object('ignored',true); end if;
 elapsed:=greatest(0,least(coalesce(p_elapsed_seconds,extract(epoch from (now()-coalesce(p.last_metered_at,p.joined_at)))),86400));
 if elapsed<=0 then return json_build_object('settled_seconds',0); end if;
 source:=coalesce(p.funding_source,'health');
 if source='health' then
   select health_balance into bal from public.wallets where user_id=p.user_id for update;
   rate:=p.health_rate_per_minute;
   affordable:=case when rate>0 then greatest(0,coalesce(bal,0)+p.health_charged)*60/rate-p.billable_seconds else elapsed end;
 else
   select id,quota_remaining into sub_id,quota from public.subscriptions
   where user_id=p.user_id and active and expires_at>now() order by expires_at desc limit 1 for update;
   rate:=p.quota_rate_per_minute;
   affordable:=case when sub_id is null then 0 when rate>0 then greatest(0,coalesce(quota,0)+p.quota_charged)*60/rate-p.billable_seconds else elapsed end;
 end if;
 charge_seconds:=greatest(0,least(elapsed,affordable));
 if source='health' then
   due:=greatest(0,round(rate*(p.billable_seconds+charge_seconds)/60,2)-p.health_charged);
   update public.wallets set health_balance=health_balance-due
   where user_id=p.user_id and health_balance>=due returning health_balance into new_bal;
   if not found then due:=0;charge_seconds:=0;new_bal:=bal; end if;
   if due>0 then
     insert into public.wallet_tx(user_id,amount,kind,note)
     values(p.user_id,-due,'audio_call','Audio consultation · connected-time billing');
   end if;
 else
   due:=greatest(0,round(rate*(p.billable_seconds+charge_seconds)/60,3)-p.quota_charged);
   update public.subscriptions set quota_remaining=quota_remaining-due
   where id=sub_id and quota_remaining>=due;
   if not found then due:=0;charge_seconds:=0; end if;
   new_bal:=coalesce(quota,0)-due;
 end if;
 select low_balance_warning_health into warning from public.call_system_settings where id=1;
 update public.audio_call_participants set
   billable_seconds=billable_seconds+charge_seconds,
   health_charged=health_charged+case when source='health' then due else 0 end,
   quota_charged=quota_charged+case when source='care_quota' then due else 0 end,
   last_metered_at=now(),
   status=case when charge_seconds+0.001<elapsed then 'removed' else status end,
   left_at=case when charge_seconds+0.001<elapsed then now() else left_at end,
   low_balance_notified_at=case when source='health' and coalesce(new_bal,0)<=coalesce(warning,0) and low_balance_notified_at is null then now() else low_balance_notified_at end
 where id=p.id;
 if source='health' and coalesce(new_bal,0)<=coalesce(warning,0) and p.low_balance_notified_at is null then
   perform public.sh_emit_notification(p.user_id,'audio_call.low_balance',p.call_id::text,
     'Low Health balance during call','Your Health balance is low. You may be disconnected if it runs out during this call.');
 end if;
 return json_build_object('settled_seconds',charge_seconds,'funding_source',source,
   'health',case when source='health' then due else 0 end,
   'quota',case when source='care_quota' then due else 0 end,
   'remaining',new_bal,'disconnect',charge_seconds+0.001<elapsed);
end $;
revoke all on function public.sh_call_settle_participant(uuid,numeric) from public,anon,authenticated;

create or replace function public.sh_call_set_daily_room(p_call_id uuid,p_room_name text,p_room_url text)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $
declare c public.audio_calls%rowtype;
begin
 perform public.sh_admin_require('visits.manage');
 update public.audio_calls set daily_room_name=p_room_name,daily_room_url=p_room_url,
   status='ready',started_at=null,connected_at=null,call_deadline_at=null
 where id=p_call_id and status in ('scheduled','ready') returning * into c;
 if not found then raise exception 'Call cannot be started'; end if;
 insert into public.audio_call_participants(call_id,user_id,participant_role,status)
 values(c.id,c.created_by,'staff','invited') on conflict(call_id,user_id) do nothing;
 perform public.sh_admin_audit('audio_call_ready','Daily room created for appointment '||c.appointment_id);
 return json_build_object('call_id',c.id,'room_name',c.daily_room_name,'room_url',c.daily_room_url,'status',c.status);
end $;
revoke all on function public.sh_call_set_daily_room(uuid,text,text) from public,anon;
grant execute on function public.sh_call_set_daily_room(uuid,text,text) to authenticated;

create or replace function public.sh_call_confirm_join(p_call_id uuid,p_room_name text,p_session_id text)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare access json; p public.audio_call_participants%rowtype; result json;
        staff_joined timestamptz; member_joined timestamptz; booked_member uuid;
        duration integer; unlimited boolean;
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 select * into p from public.audio_call_participants where call_id=p_call_id and user_id=auth.uid();
 if not found then raise exception 'Call participant was not authorized'; end if;
 if p.status='joined' and p.daily_session_id=p_session_id then
   return json_build_object('duplicate',true,'processed',true);
 end if;
 if p.status='joined' and p.daily_session_id is distinct from p_session_id then
   raise exception 'Already connected from another session';
 end if;
 access:=public.sh_call_join_authorize_v2(p_call_id,p.funding_source);
 if access->>'room_name' is distinct from p_room_name then raise exception 'Call room does not match this booking'; end if;
 result:=public.sh_call_apply_daily_event('participant.joined:'||p_session_id,'participant.joined',
   p_room_name,auth.uid(),p_session_id,null);
 select a.user_id,a.duration_min,coalesce(a.audio_unlimited,false)
 into booked_member,duration,unlimited
 from public.audio_calls c join public.appointments a on a.id=c.appointment_id where c.id=p_call_id;
 if p.participant_role='staff' then
   update public.audio_calls set status='active' where id=p_call_id and status='ready';
   perform public.sh_emit_notification(booked_member,'audio_call.ready',p_call_id::text,
     'Your audio consultation is ready','Your clinician has entered the private audio room. Open Sure Health to join now.');
 end if;
 select joined_at into staff_joined from public.audio_call_participants
 where call_id=p_call_id and participant_role='staff' and status='joined'
 order by joined_at limit 1;
 select joined_at into member_joined from public.audio_call_participants
 where call_id=p_call_id and user_id=booked_member and participant_role='member' and status='joined';
 if staff_joined is not null and member_joined is not null then
   update public.audio_calls set
     status='active',
     connected_at=coalesce(connected_at,greatest(staff_joined,member_joined)),
     started_at=coalesce(connected_at,greatest(staff_joined,member_joined)),
     call_deadline_at=case when unlimited then null else coalesce(call_deadline_at,member_joined+make_interval(mins=>greatest(duration,1))) end
   where id=p_call_id and status in ('ready','active');
 end if;
 return result;
end $$;

create or replace function public.sh_call_cron_end_with_reason(p_call_id uuid,p_reason text)
returns text language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $
declare room text; r record; member record;
begin
 select daily_room_name into room from public.audio_calls
 where id=p_call_id and status in ('ready','active') for update;
 if not found then return null; end if;
 for r in select id from public.audio_call_participants
   where call_id=p_call_id and status='joined' and participant_role='member'
 loop perform public.sh_call_settle_participant(r.id,null); end loop;
 update public.audio_calls set status='ended',ended_at=now(),
   end_reason=left(coalesce(p_reason,'Audio consultation ended'),160)
 where id=p_call_id and status in ('ready','active');
 update public.audio_call_participants set status='left',left_at=coalesce(left_at,now())
 where call_id=p_call_id and status in ('joined','invited');
 for member in select user_id,funding_source,health_charged,quota_charged,billable_seconds
   from public.audio_call_participants where call_id=p_call_id and participant_role='member'
 loop
   perform public.sh_emit_notification(member.user_id,'audio_call.ended',p_call_id::text,
     'Audio consultation ended',
     'Your consultation ended. Reason: '||left(coalesce(p_reason,'Call ended'),120)||
     '. Duration: '||round(coalesce(member.billable_seconds,0))::text||
     ' seconds. Health spent: '||to_char(coalesce(member.health_charged,0),'FM999999990.00')||
     '. Care Quota spent: '||to_char(coalesce(member.quota_charged,0),'FM999999990.000')||'.');
 end loop;
 return room;
end $;
revoke all on function public.sh_call_cron_end_with_reason(uuid,text) from public,anon,authenticated;

create or replace function public.sh_call_member_status(p_call_id uuid)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare c public.audio_calls%rowtype; a public.appointments%rowtype; p public.audio_call_participants%rowtype;
        staff boolean; balance numeric; quota numeric; other_name text; billing_interval integer; unbilled numeric; meter_elapsed numeric;
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 select * into strict c from public.audio_calls where id=p_call_id;
 select * into strict a from public.appointments where id=c.appointment_id;
 staff:=public.sh_admin_can('visits.manage');
 select * into p from public.audio_call_participants where call_id=c.id and user_id=auth.uid();
 if a.user_id<>auth.uid() and not staff and not exists(
   select 1 from public.audio_call_invites where call_id=c.id and invitee_id=auth.uid()
    and status='accepted' and admin_approved
 ) then raise exception 'Not authorized to view this call'; end if;
 -- A foreground status poll is a precise deadline guard; the cron is the
 -- background fallback when every participant has closed the browser.
 if c.status in ('ready','active') and c.call_deadline_at is not null and now()>=c.call_deadline_at then
   perform public.sh_call_cron_end_with_reason(c.id,'Booked consultation duration elapsed');
   select * into c from public.audio_calls where id=p_call_id;
   select * into p from public.audio_call_participants where call_id=c.id and user_id=auth.uid();
 end if;
 select billing_interval_seconds into billing_interval from public.call_system_settings where id=1;
 select health_balance into balance from public.wallets where user_id=auth.uid();
 select quota_remaining into quota from public.subscriptions
 where user_id=auth.uid() and active and expires_at>now() order by expires_at desc limit 1;
 if p.participant_role='member' and p.status='joined' then
   meter_elapsed:=greatest(0,extract(epoch from (now()-coalesce(p.last_metered_at,p.joined_at))));
   if p.funding_source='care_quota' then
     unbilled:=greatest(0,round(p.quota_rate_per_minute*(p.billable_seconds+meter_elapsed)/60,3)-p.quota_charged);
     if coalesce(quota,0)+0.0001<unbilled then
       perform public.sh_call_settle_participant(p.id,null);
       perform public.sh_call_cron_end_with_reason(c.id,'Member Care Quota exhausted');
       select * into c from public.audio_calls where id=p_call_id;
       select * into p from public.audio_call_participants where call_id=c.id and user_id=auth.uid();
     end if;
   else
     unbilled:=greatest(0,round(p.health_rate_per_minute*(p.billable_seconds+meter_elapsed)/60,2)-p.health_charged);
     if coalesce(balance,0)+0.001<unbilled then
       perform public.sh_call_settle_participant(p.id,null);
       perform public.sh_call_cron_end_with_reason(c.id,'Member Health balance exhausted');
       select * into c from public.audio_calls where id=p_call_id;
       select * into p from public.audio_call_participants where call_id=c.id and user_id=auth.uid();
     end if;
   end if;
 end if;
 select coalesce(pr.full_name,pr.username,'Participant') into other_name
 from public.audio_call_participants other join public.profiles pr on pr.id=other.user_id
 where other.call_id=c.id and other.user_id<>auth.uid() and other.status='joined'
 order by other.joined_at limit 1;
 return json_build_object(
   'call_id',c.id,'status',c.status,'duration_min',a.duration_min,
   'unlimited',coalesce(a.audio_unlimited,false),'started_at',c.started_at,
   'connected_at',c.connected_at,'call_deadline_at',c.call_deadline_at,
   'ended_at',c.ended_at,'end_reason',c.end_reason,'is_staff',staff,
   'counterpart_name',other_name,'participant_status',p.status,
   'funding_source',p.funding_source,'preferred_funding_source',p.funding_source,'health_charged',coalesce(p.health_charged,0),
   'quota_charged',coalesce(p.quota_charged,0),'billable_seconds',coalesce(p.billable_seconds,0),
   'joined_at',p.joined_at,'last_metered_at',p.last_metered_at,'billing_interval_seconds',coalesce(billing_interval,60),
   'health_rate_per_minute',coalesce(p.health_rate_per_minute,0),
   'quota_rate_per_minute',coalesce(p.quota_rate_per_minute,0),
   'health_balance',coalesce(balance,0),'quota_remaining',coalesce(quota,0),
   'server_now',now(),'summary_url','/calls/'||c.id::text||'/summary'
 );
end $$;

create or replace function public.sh_call_cron_process(p_secret text,p_presence jsonb)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare c public.audio_calls%rowtype; p public.audio_call_participants%rowtype;
 person jsonb; room_presence jsonb; live_id text; live_user uuid; result json; room_to_delete text;
 ejections jsonb:='[]'::jsonb; deletions jsonb:='[]'::jsonb;
 max_minutes integer; billing_seconds integer; settled integer:=0; disconnected integer:=0;
begin
 if not exists(select 1 from public.call_system_secrets where id=1
   and cron_secret_hash=extensions.digest(convert_to(coalesce(p_secret,''),'UTF8'),'sha256')) then raise exception 'Unauthorized cron request'; end if;
 select max_call_minutes,billing_interval_seconds into max_minutes,billing_seconds
 from public.call_system_settings where id=1;
 for c in select * from public.audio_calls where status in ('ready','active') and daily_room_name is not null
 loop
   if (c.call_deadline_at is not null and now()>=c.call_deadline_at)
      or (c.connected_at is not null and now()>=c.connected_at+make_interval(mins=>max_minutes)) then
     room_to_delete:=public.sh_call_cron_end_with_reason(c.id,case when c.call_deadline_at is not null and now()>=c.call_deadline_at then 'Booked consultation duration elapsed' else 'Maximum call safety duration reached' end);
     if room_to_delete is not null then deletions:=deletions||jsonb_build_array(room_to_delete); end if;
     continue;
   end if;
   room_presence:=coalesce(p_presence->c.daily_room_name,'[]'::jsonb);
   for person in select value from jsonb_array_elements(room_presence)
   loop
     live_id:=person->>'id'; live_user:=null;
     if live_id is not null and (person->>'userId') ~* '^[0-9a-f-]{36}$' then
       live_user:=(person->>'userId')::uuid;
       perform public.sh_call_apply_daily_event('participant.joined:'||live_id,'participant.joined',
         c.daily_room_name,live_user,live_id,null);
     end if;
   end loop;
   for p in select * from public.audio_call_participants where call_id=c.id and status='joined'
   loop
     person:=null;
     select value into person from jsonb_array_elements(room_presence)
     where value->>'id'=p.daily_session_id and value->>'userId'=p.user_id::text limit 1;
     if person is null then
       if p.daily_session_id is not null then
         perform public.sh_call_apply_daily_event('participant.left:'||p.daily_session_id,'participant.left',
           c.daily_room_name,p.user_id,p.daily_session_id,null);
       end if;
     elsif p.participant_role='member' and
       (p.last_metered_at is null or now()>=p.last_metered_at+make_interval(secs=>billing_seconds)) then
       result:=public.sh_call_settle_participant(p.id,null);
       settled:=settled+1;
       if coalesce((result->>'disconnect')::boolean,false) then
         disconnected:=disconnected+1;
         room_to_delete:=public.sh_call_cron_end_with_reason(c.id,'Member funding balance exhausted');
         if room_to_delete is not null then deletions:=deletions||jsonb_build_array(room_to_delete); end if;
         exit;
       end if;
     end if;
   end loop;
 end loop;
 return json_build_object('success',true,'settled',settled,'disconnected',disconnected,
   'eject',ejections,'delete_rooms',deletions);
end $$;

revoke all on function public.sh_call_confirm_join(uuid,text,text) from public,anon;
grant execute on function public.sh_call_confirm_join(uuid,text,text) to authenticated;
revoke all on function public.sh_call_member_status(uuid) from public,anon;
grant execute on function public.sh_call_member_status(uuid) to authenticated;
revoke all on function public.sh_call_cron_process(text,jsonb) from public;
grant execute on function public.sh_call_cron_process(text,jsonb) to anon,authenticated;

revoke all on function public.sh_call_cron_end_with_reason(uuid,text) from public,anon,authenticated;
