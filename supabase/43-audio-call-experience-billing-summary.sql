-- Audio call v2: one selected funding source, reliable summaries, and forced end state.
alter table public.audio_call_participants
  add column if not exists funding_source text not null default 'health'
  check (funding_source in ('health','care_quota'));

create index if not exists audio_call_participants_call_status_idx
  on public.audio_call_participants(call_id,status);

create or replace function public.sh_call_join_authorize_v2(p_call_id uuid,p_funding_source text default 'health')
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare c public.audio_calls%rowtype; a public.appointments%rowtype; is_staff boolean;
        min_balance numeric; balance numeric; quota numeric; sub_id bigint; participant_status text;
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 if p_funding_source not in ('health','care_quota') then raise exception 'Choose Health wallet or Care Quota'; end if;
 select * into strict c from public.audio_calls where id=p_call_id;
 if c.status not in ('ready','active') or c.daily_room_name is null then raise exception 'This call is not available'; end if;
 select * into strict a from public.appointments where id=c.appointment_id;
 is_staff:=public.sh_admin_can('visits.manage');
 select status into participant_status from public.audio_call_participants where call_id=c.id and user_id=auth.uid();
 if participant_status='joined' then raise exception 'You are already connected to this call from another session'; end if;
 if not is_staff and ((a.user_id<>auth.uid()) or participant_status='removed') and not exists(
   select 1 from public.audio_call_invites i where i.call_id=c.id and i.invitee_id=auth.uid()
    and i.status='accepted' and i.admin_approved and i.expires_at>now()
 ) then raise exception 'You are not approved to join this call'; end if;
 if not is_staff then
   if p_funding_source='health' then
     select minimum_join_balance_health into min_balance from public.call_system_settings where id=1;
     select health_balance into balance from public.wallets where user_id=auth.uid();
     if coalesce(balance,0)<coalesce(min_balance,0) then raise exception 'Your Health balance is below the minimum required to join this call'; end if;
   else
     select id,quota_remaining into sub_id,quota from public.subscriptions
       where user_id=auth.uid() and active and expires_at>now() order by expires_at desc limit 1;
     if sub_id is null or coalesce(quota,0)<=0 then raise exception 'You do not have available Care Quota. Choose Health wallet instead.'; end if;
   end if;
 end if;
 if not exists(select 1 from public.audio_call_participants where call_id=c.id and user_id=auth.uid()) then
   if (select count(*) from public.audio_call_participants where call_id=c.id and status in ('joined','invited'))>=c.participant_limit then
     raise exception 'This call has reached its participant limit'; end if;
   insert into public.audio_call_participants(call_id,user_id,participant_role,status,funding_source)
   values(c.id,auth.uid(),case when is_staff then 'staff' else 'member' end,'invited',p_funding_source);
 else
   update public.audio_call_participants set status='invited',funding_source=p_funding_source
   where call_id=c.id and user_id=auth.uid() and status in ('left','removed','invited');
 end if;
 return json_build_object('call_id',c.id,'room_name',c.daily_room_name,'room_url',c.daily_room_url,
   'is_owner',is_staff,'user_id',auth.uid(),'funding_source',case when is_staff then 'staff' else p_funding_source end,
   'duration_min',a.duration_min,'unlimited',coalesce(a.audio_unlimited,false),'started_at',c.started_at);
end $$;

create or replace function public.sh_call_confirm_join(p_call_id uuid,p_room_name text,p_session_id text)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare access json; p public.audio_call_participants%rowtype;
        result json; booked_member uuid; is_staff boolean;
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 select * into p from public.audio_call_participants where call_id=p_call_id and user_id=auth.uid();
 if not found then raise exception 'Call participant was not authorized'; end if;
 if p.status='joined' and p.daily_session_id=p_session_id then return json_build_object('duplicate',true,'processed',true); end if;
 if p.status='joined' and p.daily_session_id is distinct from p_session_id then raise exception 'Already connected from another session'; end if;
 access:=public.sh_call_join_authorize_v2(p_call_id,p.funding_source);
 if access->>'room_name' is distinct from p_room_name then raise exception 'Call room does not match this booking'; end if;
 is_staff:=p.participant_role='staff';
 result:=public.sh_call_apply_daily_event('participant.joined:'||p_session_id,'participant.joined',
   p_room_name,auth.uid(),p_session_id,null);
 if is_staff then
   update public.audio_calls set status='active',started_at=now() where id=p_call_id and status='ready';
   select a.user_id into booked_member from public.audio_calls c join public.appointments a on a.id=c.appointment_id
   where c.id=p_call_id and c.status in ('ready','active');
   if booked_member is not null then
     perform public.sh_emit_notification(booked_member,'audio_call.ready',p_call_id::text,
       'Your audio consultation is ready','Your clinician has entered the private audio room. Open your dashboard to join now.');
   end if;
 end if;
 return result;
end $$;

create or replace function public.sh_call_settle_participant(p_participant_id uuid,p_elapsed_seconds numeric default null)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare p public.audio_call_participants%rowtype; bal numeric; new_bal numeric;
 quota numeric; elapsed numeric; due numeric; affordable numeric; sub_id bigint;
 charge_seconds numeric; warning numeric; rate numeric; source text;
begin
 select * into p from public.audio_call_participants where id=p_participant_id for update;
 if not found or p.status<>'joined' or p.participant_role<>'member' then return json_build_object('ignored',true); end if;
 elapsed:=coalesce(p_elapsed_seconds,extract(epoch from (now()-coalesce(p.last_metered_at,p.joined_at))));
 elapsed:=greatest(0,least(elapsed,86400));
 if elapsed<=0 then return json_build_object('settled_seconds',0); end if;
 source:=coalesce(p.funding_source,'health');
 if source='health' then
   select health_balance into bal from public.wallets where user_id=p.user_id for update;
   rate:=p.health_rate_per_minute;
 else
   select id,quota_remaining into sub_id,quota from public.subscriptions
     where user_id=p.user_id and active and expires_at>now() order by expires_at desc limit 1 for update;
   rate:=p.quota_rate_per_minute;
 end if;
 due:=case when source='health' then round(rate*elapsed/60,2) else round(rate*elapsed/60,3) end;
 charge_seconds:=elapsed;
 if source='health' and (bal is null or bal+0.001<due) then
   affordable:=case when rate>0 then greatest(0,coalesce(bal,0))/rate*60 else elapsed end;
 elsif source='care_quota' and (sub_id is null or coalesce(quota,0)+0.0001<due) then
   affordable:=case when rate>0 then greatest(0,coalesce(quota,0))/rate*60 else 0 end;
 else affordable:=elapsed;
 end if;
 charge_seconds:=greatest(0,least(elapsed,affordable));
 due:=case when source='health' then round(rate*charge_seconds/60,2) else round(rate*charge_seconds/60,3) end;
 if source='health' then
   update public.wallets set health_balance=health_balance-due
   where user_id=p.user_id and health_balance>=due returning health_balance into new_bal;
   if not found then due:=0; charge_seconds:=0; new_bal:=bal; end if;
   if due>0 then
     insert into public.wallet_tx(user_id,amount,kind,note)
     values(p.user_id,-due,'audio_call','Audio consultation · connected-time billing');
   end if;
 else
   update public.subscriptions set quota_remaining=quota_remaining-due where id=sub_id and quota_remaining>=due;
   if not found then due:=0; charge_seconds:=0; end if;
   new_bal:=quota-due;
 end if;
 select low_balance_warning_health into warning from public.call_system_settings where id=1;
 update public.audio_call_participants set billable_seconds=billable_seconds+charge_seconds,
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
   'health',case when source='health' then due else 0 end,'quota',case when source='care_quota' then due else 0 end,
   'remaining',new_bal,'disconnect',charge_seconds+0.001<elapsed);
end $$;

create or replace function public.sh_call_member_status(p_call_id uuid)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare c public.audio_calls%rowtype; a public.appointments%rowtype; p public.audio_call_participants%rowtype;
        staff boolean; balance numeric; quota numeric; started timestamptz; summary json;
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 select * into strict c from public.audio_calls where id=p_call_id;
 select * into strict a from public.appointments where id=c.appointment_id;
 staff:=public.sh_admin_can('visits.manage');
 select * into p from public.audio_call_participants where call_id=c.id and user_id=auth.uid();
 if a.user_id<>auth.uid() and not staff and not exists(select 1 from public.audio_call_invites where call_id=c.id and invitee_id=auth.uid() and status='accepted' and admin_approved) then
   raise exception 'Not authorized to view this call';
 end if;
 select health_balance into balance from public.wallets where user_id=auth.uid();
 select quota_remaining into quota from public.subscriptions where user_id=auth.uid() and active and expires_at>now() order by expires_at desc limit 1;
 return json_build_object('call_id',c.id,'status',c.status,'duration_min',a.duration_min,
   'unlimited',coalesce(a.audio_unlimited,false),'started_at',c.started_at,'ended_at',c.ended_at,
   'end_reason',c.end_reason,'is_staff',staff,
   'counterpart_name',(select coalesce(pr.full_name,pr.username,case when other.participant_role='staff' then 'Hospital clinician' else 'Member' end)
     from public.audio_call_participants other join public.profiles pr on pr.id=other.user_id
     where other.call_id=c.id and other.user_id<>auth.uid() and other.status='joined'
     order by other.joined_at limit 1),
   'participant_status',p.status,
   'funding_source',p.funding_source,'health_charged',coalesce(p.health_charged,0),
   'quota_charged',coalesce(p.quota_charged,0),'billable_seconds',coalesce(p.billable_seconds,0),
   'health_balance',coalesce(balance,0),'quota_remaining',coalesce(quota,0),
   'summary_url','/calls/'||c.id::text||'/summary');
end $$;

create or replace function public.sh_call_summary(p_call_id uuid)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare c public.audio_calls%rowtype; a public.appointments%rowtype; p public.audio_call_participants%rowtype;
        staff boolean; member_id uuid; result json;
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 select * into strict c from public.audio_calls where id=p_call_id;
 select * into strict a from public.appointments where id=c.appointment_id;
 staff:=public.sh_admin_can('visits.manage');
 select * into p from public.audio_call_participants where call_id=c.id and user_id=auth.uid();
 if a.user_id<>auth.uid() and not staff and not found then raise exception 'Not authorized to view this call summary'; end if;
 select json_agg(json_build_object('name',coalesce(pr.full_name,pr.username,'Member'),
   'role',ap.participant_role,'status',ap.status,'funding_source',ap.funding_source,
   'duration_seconds',case when ap.participant_role='staff' then greatest(0,extract(epoch from (coalesce(ap.left_at,c.ended_at,now())-coalesce(ap.joined_at,c.started_at)))) else ap.billable_seconds end,'health_spent',ap.health_charged,'quota_spent',ap.quota_charged))
 into result from public.audio_call_participants ap join public.profiles pr on pr.id=ap.user_id
 where ap.call_id=c.id and (staff or ap.user_id=auth.uid());
 return json_build_object('call_id',c.id,'appointment_id',c.appointment_id,
   'status',case when p.status='left' and c.status<>'ended' then 'completed for you' else c.status end,
   'started_at',c.started_at,'ended_at',coalesce(c.ended_at,p.left_at),
   'end_reason',coalesce(c.end_reason,case when p.status='left' then 'You left the call' else null end),
   'participants',coalesce(result,'[]'::json));
end $$;

create or replace function public.sh_call_end_and_get_room(p_call_id uuid,p_reason text default 'staff ended')
returns text language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare room text; member record; c public.audio_calls%rowtype; a public.appointments%rowtype;
begin
 perform public.sh_admin_require('visits.manage');
 select * into c from public.audio_calls where id=p_call_id for update;
 if not found then raise exception 'Call not found'; end if;
 if c.status not in ('ready','active') then raise exception 'Call is already ended'; end if;
 select * into a from public.appointments where id=c.appointment_id;
 room:=c.daily_room_name;
 for member in select id,user_id from public.audio_call_participants where call_id=p_call_id and participant_role='member' and status='joined'
 loop perform public.sh_call_settle_participant(member.id,null); end loop;
 update public.audio_calls set status='ended',ended_at=now(),ended_by=auth.uid(),end_reason=left(coalesce(p_reason,'staff ended'),160)
 where id=p_call_id;
 update public.audio_call_participants set status='left',left_at=coalesce(left_at,now())
 where call_id=p_call_id and status in ('joined','invited');
 for member in select user_id,funding_source,health_charged,quota_charged,billable_seconds
   from public.audio_call_participants where call_id=p_call_id and participant_role='member'
 loop
   perform public.sh_emit_notification(member.user_id,'audio_call.ended',p_call_id::text,
     'Audio consultation completed',
     'Your consultation ended. Duration: '||round(coalesce(member.billable_seconds,0))::text||
     ' seconds. Health spent: '||to_char(coalesce(member.health_charged,0),'FM999999990.00')||
     '. Care Quota spent: '||to_char(coalesce(member.quota_charged,0),'FM999999990.000')||'.');
 end loop;
 perform public.sh_admin_audit('audio_call_ended','Call '||p_call_id::text||' ended by staff');
 return room;
end $$;

revoke all on function public.sh_call_join_authorize_v2(uuid,text) from public,anon;
revoke all on function public.sh_call_member_status(uuid) from public,anon;
revoke all on function public.sh_call_summary(uuid) from public,anon;
grant execute on function public.sh_call_join_authorize_v2(uuid,text) to authenticated;
grant execute on function public.sh_call_member_status(uuid) to authenticated;
grant execute on function public.sh_call_summary(uuid) to authenticated;

update public.notification_event_settings
set in_app_enabled=true,browser_enabled=true
where event_key='audio_call.ended';


-- Route completed-call push notifications straight to the summary screen.
create or replace function public.sh_emit_notification(p_user uuid,p_event_key text,p_related_id text,p_title text,p_body text)
returns void language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare config public.notification_event_settings%rowtype;
 destination_email text; email_enabled_for_member boolean:=false; target_url text;
begin
 if p_user is null or p_event_key is null then return; end if;
 select * into config from public.notification_event_settings where event_key=p_event_key;
 if not found then return; end if;
 if config.in_app_enabled then
   insert into public.notifications(user_id,title,body,event_key,related_id)
   values(p_user,left(coalesce(p_title,'Sure Health update'),140),left(coalesce(p_body,''),800),p_event_key,p_related_id)
   on conflict(user_id,event_key,related_id) where related_id is not null and event_key is not null do nothing;
 end if;
 if config.email_enabled then
   select u.email,coalesce(pr.notify_email,true) into destination_email,email_enabled_for_member
   from auth.users u left join public.profiles pr on pr.id=u.id where u.id=p_user;
   if coalesce(email_enabled_for_member,false) and nullif(btrim(destination_email),'') is not null then
     insert into public.outbound_emails(user_id,to_email,subject,body,status,event_key,related_id)
     values(p_user,destination_email,left(coalesce(p_title,'Sure Health update'),140),left(coalesce(p_body,''),800),'queued',p_event_key,p_related_id)
     on conflict(user_id,event_key,related_id) where user_id is not null and related_id is not null and event_key is not null do nothing;
   end if;
 end if;
 if config.browser_enabled then
   target_url:=case
     when p_event_key='audio_call.ended' then '/calls/'||p_related_id||'/summary'
     when p_event_key like 'audio_call.%' then '/dashboard/appointments'
     when p_event_key like 'pharmacy.%' then '/dashboard/products'
     when p_event_key like 'visit.%' then '/dashboard/appointments'
     when p_event_key like 'membership.%' or p_event_key like 'care_code.%' then '/dashboard/membership'
     when p_event_key like 'withdrawal.%' or p_event_key like 'wallet.%' then '/dashboard/wallet'
     else '/dashboard/notifications' end;
   insert into public.push_outbox(user_id,event_key,related_id,title,body,data,scheduled_for)
   values(p_user,p_event_key,p_related_id,left(coalesce(p_title,'Sure Health update'),140),left(coalesce(p_body,''),800),
     jsonb_build_object('url',target_url),now())
   on conflict(user_id,event_key,related_id) where related_id is not null do nothing;
 end if;
end $$;
