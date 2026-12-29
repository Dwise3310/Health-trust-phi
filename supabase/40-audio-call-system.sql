-- Sure Health · 40 · complete Daily audio calling, invitations, billing and settlement
-- Run after 39-audio-call-rooms.sql. Apply manually in Supabase SQL Editor.

alter table public.audio_call_participants
  add column if not exists tier_snapshot text,
  add column if not exists health_rate_per_minute numeric(10,4) not null default 0,
  add column if not exists quota_rate_per_minute numeric(10,4) not null default 0,
  add column if not exists last_metered_at timestamptz,
  add column if not exists billable_seconds numeric(14,3) not null default 0,
  add column if not exists health_charged numeric(14,2) not null default 0,
  add column if not exists quota_charged numeric(14,3) not null default 0,
  add column if not exists daily_session_id text,
  add column if not exists low_balance_notified_at timestamptz;

alter table public.audio_call_invites
  add column if not exists admin_approved boolean not null default false,
  add column if not exists approved_by uuid references public.profiles(id),
  add column if not exists approved_at timestamptz;

create unique index if not exists audio_call_participant_session_unique
  on public.audio_call_participants(daily_session_id) where daily_session_id is not null;

create table if not exists public.call_system_secrets (
  id smallint primary key check(id=1),
  daily_webhook_secret bytea,
  daily_webhook_id text,
  cron_secret text,
  cron_secret_hash bytea not null,
  updated_at timestamptz not null default now()
);
insert into public.call_system_secrets(id,cron_secret_hash)
values(1,decode('1572d8711bf8ce1e5aae0042dc27648fdff8d5ceeead129588a89cdba3bc9e64','hex'))
on conflict(id) do update set cron_secret_hash=excluded.cron_secret_hash,updated_at=now();
alter table public.call_system_secrets enable row level security;
revoke all on public.call_system_secrets from public,anon,authenticated;

-- The member/staff authorization gate. A user can have only one active session per call.
create or replace function public.sh_call_staff_can_start(p_appointment_id bigint)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare a public.appointments%rowtype; s public.call_system_settings%rowtype; c public.audio_calls%rowtype;
begin
 perform public.sh_admin_require('visits.manage');
 select * into strict a from public.appointments where id=p_appointment_id and kind='audio';
 if a.status in ('cancelled','done') then raise exception 'This appointment is no longer available'; end if;
 select * into strict s from public.call_system_settings where id=1;
 insert into public.audio_calls(appointment_id,created_by,participant_limit)
 values(a.id,auth.uid(),s.participant_limit)
 on conflict(appointment_id) do update set
   created_by=case when audio_calls.status in ('scheduled','ready') then excluded.created_by else audio_calls.created_by end
 returning * into c;
 if c.status in ('ended','cancelled') then raise exception 'This call has already ended'; end if;
 return json_build_object('call_id',c.id,'participant_limit',c.participant_limit,
   'status',c.status,'daily_room_name',c.daily_room_name,'daily_room_url',c.daily_room_url);
end $$;

create or replace function public.sh_call_set_daily_room(p_call_id uuid,p_room_name text,p_room_url text)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare c public.audio_calls%rowtype; a public.appointments%rowtype;
begin
 perform public.sh_admin_require('visits.manage');
 update public.audio_calls set daily_room_name=p_room_name,daily_room_url=p_room_url,
   status='ready',started_at=coalesce(started_at,now())
 where id=p_call_id and status in ('scheduled','ready') returning * into c;
 if not found then raise exception 'Call cannot be started'; end if;
 select * into strict a from public.appointments where id=c.appointment_id;
 insert into public.audio_call_participants(call_id,user_id,participant_role,status)
 values(c.id,c.created_by,'staff','invited') on conflict(call_id,user_id) do nothing;
 perform public.sh_emit_notification(a.user_id,'audio_call.ready',c.id::text,
   'Your audio consultation is ready','Reception has started your scheduled audio consultation. Open your dashboard to join.');
 perform public.sh_admin_audit('audio_call_ready','Daily room created for appointment '||c.appointment_id);
 return json_build_object('call_id',c.id,'room_name',c.daily_room_name,'room_url',c.daily_room_url,'status',c.status);
end $$;

create or replace function public.sh_call_join_authorize(p_call_id uuid)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare c public.audio_calls%rowtype; a public.appointments%rowtype; is_staff boolean;
 min_balance numeric; balance numeric; participant_status text;
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 select * into strict c from public.audio_calls where id=p_call_id;
 if c.status not in ('ready','active') or c.daily_room_name is null then raise exception 'This call is not available'; end if;
 select * into strict a from public.appointments where id=c.appointment_id;
 is_staff := public.sh_admin_can('visits.manage');
 select status into participant_status from public.audio_call_participants
 where call_id=c.id and user_id=auth.uid();
 if participant_status='joined' then raise exception 'You are already connected to this call from another session'; end if;
 if not is_staff and ((a.user_id<>auth.uid()) or participant_status='removed') and not exists(
   select 1 from public.audio_call_invites i
   where i.call_id=c.id and i.invitee_id=auth.uid() and i.status='accepted'
     and i.admin_approved and i.expires_at>now()
 ) then raise exception 'You are not approved to join this call'; end if;
 if not is_staff then
   select minimum_join_balance_health into min_balance from public.call_system_settings where id=1;
   select health_balance into balance from public.wallets where user_id=auth.uid();
   if coalesce(balance,0)<coalesce(min_balance,0) then raise exception 'Your Health balance is below the minimum required to join this call'; end if;
 end if;
 if not exists(select 1 from public.audio_call_participants p where p.call_id=c.id and p.user_id=auth.uid()) then
   if (select count(*) from public.audio_call_participants p where p.call_id=c.id and p.status in ('joined','invited'))>=c.participant_limit then
     raise exception 'This call has reached its participant limit';
   end if;
   insert into public.audio_call_participants(call_id,user_id,participant_role,status)
   values(c.id,auth.uid(),case when is_staff then 'staff' else 'member' end,'invited');
 else
   update public.audio_call_participants set status='invited'
   where call_id=c.id and user_id=auth.uid() and status in ('left','removed');
 end if;
 return json_build_object('call_id',c.id,'room_name',c.daily_room_name,'room_url',c.daily_room_url,'is_owner',is_staff,'user_id',auth.uid());
end $$;

create or replace function public.sh_call_invite_member(p_call_id uuid,p_username text)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare c public.audio_calls%rowtype; a public.appointments%rowtype; target uuid; expiry timestamptz;
 active_count integer;
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 select * into strict c from public.audio_calls where id=p_call_id and status in ('ready','active');
 select * into strict a from public.appointments where id=c.appointment_id;
 if a.user_id<>auth.uid() and not public.sh_admin_can('visits.manage') then raise exception 'Only the booking member or authorized staff can invite'; end if;
 select id into target from public.profiles where lower(username)=lower(trim(p_username));
 if target is null then raise exception 'No member was found with that username'; end if;
 if target=auth.uid() then raise exception 'You cannot invite yourself'; end if;
 if exists(select 1 from public.audio_call_participants where call_id=p_call_id and user_id=target and status in ('joined','invited')) then
   raise exception 'That member is already in this call';
 end if;
 select count(*) into active_count from public.audio_call_participants
 where call_id=p_call_id and status in ('joined','invited');
 active_count:=active_count+(select count(*) from public.audio_call_invites i
   where i.call_id=p_call_id and i.invitee_id not in
    (select p.user_id from public.audio_call_participants p where p.call_id=p_call_id)
    and i.status in ('pending','accepted') and i.expires_at>now());
 if active_count>=c.participant_limit then raise exception 'This call has reached its participant limit'; end if;
 select now()+make_interval(mins=>invite_expiry_minutes) into expiry from public.call_system_settings where id=1;
 insert into public.audio_call_invites(call_id,inviter_id,invitee_id,expires_at,status,admin_approved,approved_by,approved_at)
 values(p_call_id,auth.uid(),target,expiry,'pending',false,null,null)
 on conflict(call_id,invitee_id) do update set inviter_id=excluded.inviter_id,
   expires_at=excluded.expires_at,status='pending',responded_at=null,
   admin_approved=false,approved_by=null,approved_at=null;
 perform public.sh_emit_notification(target,'audio_call.invite',p_call_id::text,
   'Audio call invitation','You have been invited to join an audio consultation. Open your dashboard to respond.');
 return json_build_object('invitee_id',target,'expires_at',expiry);
end $$;

create or replace function public.sh_call_respond_invite(p_invite_id uuid,p_accept boolean)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare i public.audio_call_invites%rowtype; c public.audio_calls%rowtype;
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 select * into strict i from public.audio_call_invites where id=p_invite_id and invitee_id=auth.uid() for update;
 if i.status<>'pending' or i.expires_at<=now() then
   update public.audio_call_invites set status='expired' where id=p_invite_id and status='pending';
   raise exception 'This invitation has expired';
 end if;
 select * into strict c from public.audio_calls where id=i.call_id and status in ('ready','active');
 if p_accept then
   update public.audio_call_invites set status='accepted',responded_at=now() where id=i.id;
   if i.admin_approved then
     insert into public.audio_call_participants(call_id,user_id,participant_role,status)
     values(c.id,auth.uid(),'member','invited') on conflict(call_id,user_id) do update set status='invited';
   end if;
 else
   update public.audio_call_invites set status='declined',responded_at=now() where id=i.id;
 end if;
 return json_build_object('accepted',p_accept,'admin_approved',i.admin_approved,'call_id',c.id);
end $$;

create or replace function public.sh_call_pending_invites()
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 update public.audio_call_invites set status='expired'
 where invitee_id=auth.uid() and status='pending' and expires_at<=now();
 return coalesce((select json_agg(json_build_object(
   'id',i.id,'call_id',i.call_id,'expires_at',i.expires_at,
   'inviter',coalesce(p.full_name,p.username,'Sure Health member')
 ) order by i.created_at desc)
 from public.audio_call_invites i join public.audio_calls c on c.id=i.call_id
 join public.profiles p on p.id=i.inviter_id
 where i.invitee_id=auth.uid() and i.status='pending' and c.status in ('ready','active')), '[]'::json);
end $$;

create or replace function public.sh_call_member_active()
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 return coalesce((select json_agg(json_build_object(
  'call_id',c.id,'room_url',c.daily_room_url,'room_name',c.daily_room_name,
  'status',c.status,'scheduled_at',a.scheduled_at,'duration_min',a.duration_min,
  'unlimited',coalesce(a.audio_unlimited,false),'participant_status',coalesce(p.status,'invited'),
  'health_charged',coalesce(p.health_charged,0),'quota_charged',coalesce(p.quota_charged,0),
  'health_balance',coalesce(w.health_balance,0)
 ) order by a.scheduled_at desc)
 from public.audio_calls c join public.appointments a on a.id=c.appointment_id
 left join public.audio_call_participants p on p.call_id=c.id and p.user_id=auth.uid()
 left join public.wallets w on w.user_id=auth.uid()
 where (a.user_id=auth.uid() or p.user_id=auth.uid())
   and p.status is distinct from 'removed'
   and a.kind='audio' and c.status in ('ready','active')), '[]'::json);
end $$;

create or replace function public.sh_call_settle_participant(p_participant_id uuid,p_elapsed_seconds numeric default null)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare p public.audio_call_participants%rowtype; bal numeric; new_bal numeric;
 quota numeric; elapsed numeric; health_due numeric; quota_due numeric;
 affordable numeric; sub_id bigint; charge_seconds numeric; warning numeric;
begin
 select * into p from public.audio_call_participants where id=p_participant_id for update;
 if not found or p.status<>'joined' or p.participant_role<>'member' then return json_build_object('ignored',true); end if;
 elapsed:=coalesce(p_elapsed_seconds,extract(epoch from (now()-coalesce(p.last_metered_at,p.joined_at))));
 elapsed:=greatest(0,least(elapsed,86400));
 if elapsed<=0 then return json_build_object('settled_seconds',0); end if;
 select health_balance into bal from public.wallets where user_id=p.user_id for update;
 select id,quota_remaining into sub_id,quota from public.subscriptions
 where user_id=p.user_id and active and expires_at>now() order by expires_at desc limit 1 for update;
 health_due:=round(p.health_rate_per_minute*elapsed/60,2);
 quota_due:=case when sub_id is null then 0 else round(p.quota_rate_per_minute*elapsed/60,3) end;
 charge_seconds:=elapsed;
 if bal is null or bal+0.001<health_due or (quota_due>0 and coalesce(quota,0)+0.0001<quota_due) then
   affordable:=least(
     case when p.health_rate_per_minute>0 then greatest(0,coalesce(bal,0))/p.health_rate_per_minute*60 else elapsed end,
     case when p.quota_rate_per_minute>0 and sub_id is not null then greatest(0,coalesce(quota,0))/p.quota_rate_per_minute*60 else elapsed end
   );
   charge_seconds:=greatest(0,least(elapsed,affordable));
   health_due:=round(p.health_rate_per_minute*charge_seconds/60,2);
   quota_due:=case when sub_id is null then 0 else round(p.quota_rate_per_minute*charge_seconds/60,3) end;
 end if;
 if health_due>0 then
   update public.wallets set health_balance=health_balance-health_due
   where user_id=p.user_id and health_balance>=health_due returning health_balance into new_bal;
   if not found then health_due:=0; charge_seconds:=0; new_bal:=bal; end if;
   if health_due>0 then
     insert into public.wallet_tx(user_id,amount,kind,note)
     values(p.user_id,-health_due,'audio_call','Audio consultation · connected-time billing');
   end if;
 else new_bal:=bal;
 end if;
 if quota_due>0 and sub_id is not null then
   update public.subscriptions set quota_remaining=quota_remaining-quota_due
   where id=sub_id and quota_remaining>=quota_due;
   if not found then quota_due:=0; end if;
 end if;
 select low_balance_warning_health into warning from public.call_system_settings where id=1;
 update public.audio_call_participants set
   billable_seconds=billable_seconds+charge_seconds,
   health_charged=health_charged+health_due,
   quota_charged=quota_charged+quota_due,
   last_metered_at=now(),
   status=case when charge_seconds+0.001<elapsed then 'removed' else status end,
   left_at=case when charge_seconds+0.001<elapsed then now() else left_at end,
   low_balance_notified_at=case when coalesce(new_bal,0)<=coalesce(warning,0) and low_balance_notified_at is null then now() else low_balance_notified_at end
 where id=p.id;
 if coalesce(new_bal,0)<=coalesce(warning,0) and p.low_balance_notified_at is null then
   perform public.sh_emit_notification(p.user_id,'audio_call.low_balance',p.call_id::text,
     'Low Health balance during call','Your Health balance is low. You may be disconnected if it runs out during this call.');
 end if;
 return json_build_object('settled_seconds',charge_seconds,'health',health_due,'quota',quota_due,
   'remaining_health',new_bal,'disconnect',charge_seconds+0.001<elapsed);
end $$;

create or replace function public.sh_call_apply_daily_event(
 p_event_id text,p_event_type text,p_room_name text,p_user_id uuid,p_session_id text,p_duration_seconds numeric
) returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare c public.audio_calls%rowtype; p public.audio_call_participants%rowtype; s public.call_system_settings%rowtype;
begin
 if p_event_type not in ('participant.joined','participant.left') then return json_build_object('ignored',true); end if;
 if p_session_id is null or p_room_name is null or p_user_id is null then return json_build_object('ignored',true); end if;
 insert into public.audio_call_webhook_events(event_id,event_type)
 values(p_event_id,p_event_type) on conflict do nothing;
 if not found then return json_build_object('duplicate',true); end if;
 select * into c from public.audio_calls where daily_room_name=p_room_name for update;
 if not found then return json_build_object('ignored',true); end if;
 select * into p from public.audio_call_participants where call_id=c.id and user_id=p_user_id for update;
 if not found then return json_build_object('ignored',true); end if;
 if p_event_type='participant.joined' then
   if p.status='removed' or exists(select 1 from public.audio_call_webhook_events
     where event_type='participant.left' and event_id='participant.left:'||p_session_id) then
     return json_build_object('ignored',true,'reason','participant was removed or leave event was received first');
   end if;
   select * into s from public.call_system_settings where id=1;
   if p.participant_role='member' then
     select tier into p.tier_snapshot from public.subscriptions
       where user_id=p_user_id and active and expires_at>now() order by expires_at desc limit 1;
     p.health_rate_per_minute:=case p.tier_snapshot
       when 'prime' then s.prime_health_per_minute
       when 'plus' then s.plus_health_per_minute
       when 'base' then s.base_health_per_minute
       else s.unsubscribed_health_per_minute end;
     p.quota_rate_per_minute:=case p.tier_snapshot
       when 'prime' then s.prime_quota_per_minute
       when 'plus' then s.plus_quota_per_minute
       when 'base' then s.base_quota_per_minute
       else 0 end;
   end if;
   update public.audio_call_participants set status='joined',joined_at=coalesce(joined_at,now()),
     left_at=null,last_metered_at=now(),daily_session_id=p_session_id,
     tier_snapshot=p.tier_snapshot,health_rate_per_minute=p.health_rate_per_minute,
     quota_rate_per_minute=p.quota_rate_per_minute
   where id=p.id;
 else
   if p.status='joined' and p.participant_role='member' then
     perform public.sh_call_settle_participant(p.id,null);
     update public.audio_call_participants set status='left',left_at=coalesce(left_at,now())
       where id=p.id and status='joined';
   elsif p.status in ('invited','left') then
     update public.audio_call_participants set status='left',left_at=coalesce(left_at,now()),
       daily_session_id=p_session_id where id=p.id;
   end if;
 end if;
 return json_build_object('processed',true);
end $$;

create or replace function public.sh_call_confirm_join(p_call_id uuid,p_room_name text,p_session_id text)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare access json; p public.audio_call_participants%rowtype;
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 select * into p from public.audio_call_participants where call_id=p_call_id and user_id=auth.uid();
 if found and p.status='joined' and p.daily_session_id=p_session_id then
   return json_build_object('duplicate',true,'processed',true);
 end if;
 if found and p.status='joined' and p.daily_session_id is distinct from p_session_id then
   raise exception 'You are already connected to this call from another session';
 end if;
 access:=public.sh_call_join_authorize(p_call_id);
 if access->>'room_name' is distinct from p_room_name then raise exception 'Call room does not match this booking'; end if;
 return public.sh_call_apply_daily_event('participant.joined:'||p_session_id,
   'participant.joined',p_room_name,auth.uid(),p_session_id,null);
end $$;

create or replace function public.sh_call_leave_and_settle(p_call_id uuid)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare p public.audio_call_participants%rowtype; result json;
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 select * into p from public.audio_call_participants
 where call_id=p_call_id and user_id=auth.uid() and status='joined' for update;
 if not found then return json_build_object('left',true,'settled',0); end if;
 if p.participant_role='member' then result:=public.sh_call_settle_participant(p.id,null);
 else result:=json_build_object('staff_exempt',true); end if;
 update public.audio_call_participants set status='left',left_at=coalesce(left_at,now()) where id=p.id;
 return json_build_object('left',true,'billing',result);
end $$;

create or replace function public.sh_call_staff_manage_invite(p_invite_id uuid,p_approve boolean)
returns void language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare i public.audio_call_invites%rowtype; c public.audio_calls%rowtype;
begin
 perform public.sh_admin_require('visits.manage');
 select * into strict i from public.audio_call_invites where id=p_invite_id for update;
 select * into strict c from public.audio_calls where id=i.call_id and status in ('ready','active');
 if i.status not in ('pending','accepted') or i.expires_at<=now() then raise exception 'Invitation is no longer active'; end if;
 if p_approve then
   update public.audio_call_invites set admin_approved=true,approved_by=auth.uid(),approved_at=now() where id=i.id;
   if i.status='accepted' then
     if (select count(*) from public.audio_call_participants where call_id=c.id and status in ('joined','invited'))>=c.participant_limit then
       raise exception 'This call has reached its participant limit';
     end if;
     insert into public.audio_call_participants(call_id,user_id,participant_role,status)
     values(c.id,i.invitee_id,'member','invited') on conflict(call_id,user_id) do update set status='invited';
     perform public.sh_emit_notification(i.invitee_id,'audio_call.invite_approved',c.id::text,
       'Your audio call invitation is approved','Hospital staff approved your invitation. Open your dashboard to join the call.');
   end if;
 else
   if i.status<>'pending' then raise exception 'Accepted members must be removed from the participant list'; end if;
   update public.audio_call_invites set status='cancelled',responded_at=now() where id=i.id;
 end if;
 perform public.sh_admin_audit('audio_call_invite_review',i.invitee_id::text||' invite '||case when p_approve then 'approved' else 'rejected' end);
end $$;

create or replace function public.sh_call_staff_list(p_call_id uuid)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
begin
 perform public.sh_admin_require('visits.manage');
 if not exists(select 1 from public.audio_calls where id=p_call_id) then raise exception 'Call not found'; end if;
 return json_build_object(
  'participants',coalesce((select json_agg(json_build_object(
    'user_id',p.user_id,'name',coalesce(pr.full_name,pr.username,'Member'),
    'username',pr.username,'status',p.status,'role',p.participant_role,
    'health_charged',p.health_charged,'quota_charged',p.quota_charged,
    'daily_session_id',p.daily_session_id
  ) order by p.created_at) from public.audio_call_participants p
    join public.profiles pr on pr.id=p.user_id where p.call_id=p_call_id),'[]'::json),
  'invites',coalesce((select json_agg(json_build_object(
    'id',i.id,'name',coalesce(pr.full_name,pr.username,'Member'),
    'username',pr.username,'status',i.status,'admin_approved',i.admin_approved,
    'expires_at',i.expires_at
  ) order by i.created_at desc) from public.audio_call_invites i
    join public.profiles pr on pr.id=i.invitee_id
    where i.call_id=p_call_id and i.status in ('pending','accepted') and not i.admin_approved),'[]'::json)
 );
end $$;

create or replace function public.sh_call_staff_remove_and_get_session(p_call_id uuid,p_user_id uuid)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare room text; session text; pid uuid;
begin
 perform public.sh_admin_require('visits.manage');
 select c.daily_room_name,p.daily_session_id,p.id into room,session,pid
 from public.audio_calls c join public.audio_call_participants p on p.call_id=c.id
 where c.id=p_call_id and p.user_id=p_user_id and p.status in ('joined','invited') for update of p;
 if pid is null then raise exception 'Participant not found'; end if;
 if exists(select 1 from public.audio_call_participants where id=pid and status='joined' and participant_role='member') then
   perform public.sh_call_settle_participant(pid,null);
 end if;
 update public.audio_call_participants set status='removed',left_at=now() where id=pid;
 update public.audio_call_invites set status='cancelled',responded_at=now()
  where call_id=p_call_id and invitee_id=p_user_id and status in ('pending','accepted');
 perform public.sh_emit_notification(p_user_id,'audio_call.removed',p_call_id::text,
   'Removed from audio consultation','Hospital staff removed you from the audio consultation.');
 perform public.sh_admin_audit('audio_call_remove',p_user_id::text||' removed from call '||p_call_id::text);
 return json_build_object('room_name',room,'session_id',session);
end $$;

create or replace function public.sh_call_end_and_get_room(p_call_id uuid,p_reason text default 'staff ended')
returns text language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare room text; member record;
begin
 perform public.sh_admin_require('visits.manage');
 select daily_room_name into room from public.audio_calls where id=p_call_id for update;
 if not found then raise exception 'Call not found'; end if;
 if not exists(select 1 from public.audio_calls where id=p_call_id and status in ('ready','active')) then raise exception 'Call is already ended'; end if;
 for member in select id from public.audio_call_participants
   where call_id=p_call_id and participant_role='member' and status='joined'
 loop perform public.sh_call_settle_participant(member.id,null); end loop;
 update public.audio_calls set status='ended',ended_at=now(),ended_by=auth.uid(),
   end_reason=left(coalesce(p_reason,'staff ended'),160)
 where id=p_call_id and status in ('ready','active');
 for member in select user_id from public.audio_call_participants
   where call_id=p_call_id and participant_role='member' and status in ('joined','invited')
 loop
   perform public.sh_emit_notification(member.user_id,'audio_call.ended',p_call_id::text,
     'Audio consultation ended','Hospital staff ended the audio consultation.');
 end loop;
 update public.audio_call_participants set status='left',left_at=coalesce(left_at,now())
 where call_id=p_call_id and status in ('joined','invited');
 perform public.sh_admin_audit('audio_call_ended','Call '||p_call_id::text||' ended by staff');
 return room;
end $$;

create or replace function public.sh_call_cron_end(p_call_id uuid)
returns text language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare room text; r record; member record;
begin
 select daily_room_name into room from public.audio_calls where id=p_call_id and status in ('ready','active') for update;
 if not found then return null; end if;
 for r in select id from public.audio_call_participants where call_id=p_call_id and status='joined' and participant_role='member'
 loop perform public.sh_call_settle_participant(r.id,null); end loop;
 for member in select user_id from public.audio_call_participants
   where call_id=p_call_id and participant_role='member' and status in ('joined','invited')
 loop
   perform public.sh_emit_notification(member.user_id,'audio_call.ended',p_call_id::text,
     'Audio consultation ended','The maximum call duration was reached and the audio consultation has ended.');
 end loop;
 update public.audio_calls set status='ended',ended_at=now(),end_reason='Maximum call duration reached' where id=p_call_id;
 update public.audio_call_participants set status='left',left_at=coalesce(left_at,now())
 where call_id=p_call_id and status in ('joined','invited');
 insert into public.audit_log(actor_id,actor_username,action,details)
 values(null,'system','audio_call_timeout','Call '||p_call_id::text||' reached maximum duration');
 return room;
end $$;

create or replace function public.sh_admin_save_call_webhook(p_secret text,p_webhook_id text)
returns void language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
begin
 perform public.sh_admin_require('calls.manage');
 if p_secret is null or length(p_secret)<32 or p_webhook_id is null or length(p_webhook_id)<8 then raise exception 'Daily webhook credentials are invalid'; end if;
 insert into public.call_system_secrets(id,daily_webhook_secret,daily_webhook_id)
 values(1,decode(p_secret,'base64'),p_webhook_id)
 on conflict(id) do update set daily_webhook_secret=excluded.daily_webhook_secret,daily_webhook_id=excluded.daily_webhook_id,updated_at=now();
 perform public.sh_admin_audit('daily_webhook_configured','Daily participant webhooks connected');
end $$;

create or replace function public.sh_admin_save_call_cron_secret(p_secret text)
returns void language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
begin
 perform public.sh_admin_require('calls.manage');
 if p_secret is null or length(p_secret)<32 then raise exception 'Cron secret is invalid'; end if;
 update public.call_system_secrets set cron_secret=p_secret,updated_at=now()
 where id=1 and cron_secret_hash=extensions.digest(convert_to(p_secret,'UTF8'),'sha256');
 if not found then raise exception 'Cron secret does not match this deployment'; end if;
 perform public.sh_admin_audit('call_cron_configured','Connected private call settlement scheduler');
end $$;

create or replace function public.sh_call_receive_daily_webhook(p_raw text,p_timestamp text,p_signature text)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare secret bytea; expected text; event jsonb; payload jsonb; event_type text;
begin
 select daily_webhook_secret into secret from public.call_system_secrets where id=1;
 if secret is null then raise exception 'Daily webhook has not been connected'; end if;
 expected:=encode(extensions.hmac(convert_to(p_timestamp||'.'||p_raw,'UTF8'),secret,'sha256'),'base64');
 if expected is distinct from p_signature then raise exception 'Invalid Daily webhook signature'; end if;
 event:=p_raw::jsonb;
 if event->>'test'='test' then return json_build_object('received',true,'test',true); end if;
 event_type:=event->>'type';
 if event_type not in ('participant.joined','participant.left') then return json_build_object('received',true,'ignored',true); end if;
 payload:=event->'payload';
 if payload->>'room' is null or payload->>'user_id' is null or payload->>'session_id' is null then return json_build_object('received',true,'ignored',true); end if;
 if (payload->>'user_id') !~* '^[0-9a-f-]{36}$' then return json_build_object('received',true,'ignored',true); end if;
 return public.sh_call_apply_daily_event(event_type||':'||(payload->>'session_id'),event_type,
   payload->>'room',(payload->>'user_id')::uuid,payload->>'session_id',nullif(payload->>'duration','')::numeric);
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
 select max_call_minutes,billing_interval_seconds into max_minutes,billing_seconds from public.call_system_settings where id=1;
 for c in select * from public.audio_calls where status in ('ready','active') and daily_room_name is not null
 loop
   if c.started_at is not null and now()>=c.started_at+make_interval(mins=>max_minutes) then
     room_to_delete:=public.sh_call_cron_end(c.id);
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
         ejections:=ejections||jsonb_build_array(jsonb_build_object('room_name',c.daily_room_name,'session_id',p.daily_session_id));
         disconnected:=disconnected+1;
       end if;
     end if;
   end loop;
 end loop;
 return json_build_object('success',true,'settled',settled,'disconnected',disconnected,'eject',ejections,'delete_rooms',deletions);
end $$;

create or replace function public.sh_call_cron_ping()
returns void language plpgsql security definer
set search_path=pg_catalog,public,extensions,net,pg_temp
as $$
declare secret text;
begin
 select cron_secret into secret from public.call_system_secrets where id=1;
 if secret is null or secret='' then return; end if;
 perform net.http_get(url:='https://health-trust-phi.vercel.app/api/calls/settle',
   headers:=jsonb_build_object('Authorization','Bearer '||secret));
end $$;

create or replace function public.sh_call_clear_left_at()
returns trigger language plpgsql
as $$
begin
 if new.status='joined' and old.status is distinct from 'joined' then new.left_at:=null; end if;
 return new;
end $$;
drop trigger if exists audio_call_participant_clear_left_at on public.audio_call_participants;
create trigger audio_call_participant_clear_left_at before update of status on public.audio_call_participants
for each row execute function public.sh_call_clear_left_at();

-- Staff review, participant visibility and removal.
create or replace function public.sh_call_staff_manage_invite(p_invite_id uuid,p_approve boolean)
returns void language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare i public.audio_call_invites%rowtype; c public.audio_calls%rowtype;
begin
 perform public.sh_admin_require('visits.manage');
 select * into strict i from public.audio_call_invites where id=p_invite_id for update;
 select * into strict c from public.audio_calls where id=i.call_id and status in ('ready','active');
 if i.status not in ('pending','accepted') or i.expires_at<=now() then raise exception 'Invitation is no longer active'; end if;
 if p_approve then
   update public.audio_call_invites set admin_approved=true,approved_by=auth.uid(),approved_at=now() where id=i.id;
   if i.status='accepted' then
     if (select count(*) from public.audio_call_participants where call_id=c.id and status in ('joined','invited'))>=c.participant_limit then raise exception 'This call has reached its participant limit'; end if;
     insert into public.audio_call_participants(call_id,user_id,participant_role,status)
     values(c.id,i.invitee_id,'member','invited') on conflict(call_id,user_id) do update set status='invited';
     perform public.sh_emit_notification(i.invitee_id,'audio_call.invite_approved',c.id::text,
       'Your audio call invitation is approved','Hospital staff approved your invitation. Open your dashboard to join the call.');
   end if;
 else
   update public.audio_call_invites set status='cancelled',responded_at=now() where id=i.id;
   update public.audio_call_participants set status='removed',left_at=now()
    where call_id=i.call_id and user_id=i.invitee_id and status in ('joined','invited');
 end if;
 perform public.sh_admin_audit('audio_call_invite_review',i.invitee_id::text||' invite '||case when p_approve then 'approved' else 'rejected' end);
end $$;

create or replace function public.sh_call_staff_list(p_call_id uuid)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
begin
 perform public.sh_admin_require('visits.manage');
 if not exists(select 1 from public.audio_calls where id=p_call_id) then raise exception 'Call not found'; end if;
 return json_build_object(
  'participants',coalesce((select json_agg(json_build_object('user_id',p.user_id,'name',coalesce(pr.full_name,pr.username,'Member'),
    'username',pr.username,'status',p.status,'role',p.participant_role,'health_charged',p.health_charged,
    'quota_charged',p.quota_charged,'daily_session_id',p.daily_session_id)
   order by p.created_at) from public.audio_call_participants p join public.profiles pr on pr.id=p.user_id where p.call_id=p_call_id),'[]'::json),
  'invites',coalesce((select json_agg(json_build_object('id',i.id,'name',coalesce(pr.full_name,pr.username,'Member'),
    'username',pr.username,'status',i.status,'admin_approved',i.admin_approved,'expires_at',i.expires_at)
   order by i.created_at desc) from public.audio_call_invites i join public.profiles pr on pr.id=i.invitee_id
   where i.call_id=p_call_id and i.status in ('pending','accepted')),'[]'::json)
 );
end $$;

create or replace function public.sh_call_staff_remove_and_get_session(p_call_id uuid,p_user_id uuid)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare room text; session text; pid uuid;
begin
 perform public.sh_admin_require('visits.manage');
 select c.daily_room_name,p.daily_session_id,p.id into room,session,pid
 from public.audio_calls c join public.audio_call_participants p on p.call_id=c.id
 where c.id=p_call_id and p.user_id=p_user_id and p.status in ('joined','invited') for update of p;
 if pid is null then raise exception 'Participant not found'; end if;
 if exists(select 1 from public.audio_call_participants where id=pid and status='joined' and participant_role='member') then
   perform public.sh_call_settle_participant(pid,null);
 end if;
 update public.audio_call_participants set status='removed',left_at=now() where id=pid;
 update public.audio_call_invites set status='cancelled',responded_at=now()
  where call_id=p_call_id and invitee_id=p_user_id and status in ('pending','accepted');
 perform public.sh_emit_notification(p_user_id,'audio_call.removed',p_call_id::text,
   'Removed from audio consultation','Hospital staff removed you from the audio consultation.');
 perform public.sh_admin_audit('audio_call_remove',p_user_id::text||' removed from call '||p_call_id::text);
 return json_build_object('room_name',room,'session_id',session);
end $$;

-- Reuse the existing member notification system for audio-call events.
insert into public.notification_event_settings(event_key,category,label,description,in_app_enabled,email_enabled,browser_enabled,sort_order)
values
 ('audio_call.invite','Audio calls','Audio call invitation','A member has invited you to join an audio consultation.',true,false,false,226),
 ('audio_call.ready','Audio calls','Audio consultation ready','Reception has started your scheduled audio consultation.',true,false,false,227),
 ('audio_call.invite_approved','Audio calls','Audio invitation approved','Hospital staff approved your invitation to join an audio consultation.',true,false,false,228),
 ('audio_call.low_balance','Audio calls','Low Health balance during call','Your Health balance is low while connected to an audio consultation.',true,false,false,229),
 ('audio_call.removed','Audio calls','Removed from audio consultation','Hospital staff removed you from an audio consultation.',true,false,false,230),
 ('audio_call.ended','Audio calls','Audio consultation ended','An audio consultation you joined has ended.',true,false,false,231)
on conflict(event_key) do update set category=excluded.category,label=excluded.label,
 description=excluded.description,sort_order=excluded.sort_order,updated_at=now();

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
   target_url:=case when p_event_key like 'audio_call.%' then '/dashboard/appointments'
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

-- Webhook registration is initiated from Call Settings. Save the secret before
-- Daily sends its signed verification request to the endpoint.
create or replace function public.sh_admin_save_call_webhook(p_secret text,p_webhook_id text)
returns void language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
begin
 perform public.sh_admin_require('calls.manage');
 if p_secret is null or length(p_secret)<32 or p_webhook_id is null or length(p_webhook_id)<8 then raise exception 'Daily webhook credentials are invalid'; end if;
 insert into public.call_system_secrets(id,daily_webhook_secret,daily_webhook_id)
 values(1,decode(p_secret,'base64'),p_webhook_id)
 on conflict(id) do update set daily_webhook_secret=excluded.daily_webhook_secret,daily_webhook_id=excluded.daily_webhook_id,updated_at=now();
 perform public.sh_admin_audit('daily_webhook_configured','Daily participant webhooks connected');
end $$;

create or replace function public.sh_admin_save_call_cron_secret(p_secret text)
returns void language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
begin
 perform public.sh_admin_require('calls.manage');
 if p_secret is null or length(p_secret)<32 then raise exception 'Cron secret is invalid'; end if;
 update public.call_system_secrets set cron_secret=p_secret,updated_at=now()
 where id=1 and cron_secret_hash=extensions.digest(convert_to(p_secret,'UTF8'),'sha256');
 if not found then raise exception 'Cron secret does not match this deployment'; end if;
 perform public.sh_admin_audit('call_cron_configured','Connected private call settlement scheduler');
end $$;

create or replace function public.sh_call_receive_daily_webhook(p_raw text,p_timestamp text,p_signature text)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare secret bytea; expected text; event jsonb; payload jsonb; event_type text;
begin
 select daily_webhook_secret into secret from public.call_system_secrets where id=1;
 if secret is null then raise exception 'Daily webhook has not been connected'; end if;
 expected:=encode(extensions.hmac(convert_to(p_timestamp||'.'||p_raw,'UTF8'),secret,'sha256'),'base64');
 if expected is distinct from p_signature then raise exception 'Invalid Daily webhook signature'; end if;
 event:=p_raw::jsonb;
 if event->>'test'='test' then return json_build_object('received',true,'test',true); end if;
 event_type:=event->>'type';
 if event_type not in ('participant.joined','participant.left') then return json_build_object('received',true,'ignored',true); end if;
 payload:=event->'payload';
 if payload->>'room' is null or payload->>'user_id' is null or payload->>'session_id' is null then return json_build_object('received',true,'ignored',true); end if;
 if (payload->>'user_id') !~* '^[0-9a-f-]{36}$' then return json_build_object('received',true,'ignored',true); end if;
 return public.sh_call_apply_daily_event(event_type||':'||(payload->>'session_id'),event_type,
   payload->>'room',(payload->>'user_id')::uuid,payload->>'session_id',nullif(payload->>'duration','')::numeric);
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
 select max_call_minutes,billing_interval_seconds into max_minutes,billing_seconds from public.call_system_settings where id=1;
 for c in select * from public.audio_calls where status in ('ready','active') and daily_room_name is not null
 loop
   if c.started_at is not null and now()>=c.started_at+make_interval(mins=>max_minutes) then
     room_to_delete:=public.sh_call_cron_end(c.id);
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
         ejections:=ejections||jsonb_build_array(jsonb_build_object('room_name',c.daily_room_name,'session_id',p.daily_session_id));
         disconnected:=disconnected+1;
       end if;
     end if;
   end loop;
 end loop;
 return json_build_object('success',true,'settled',settled,'disconnected',disconnected,'eject',ejections,'delete_rooms',deletions);
end $$;

create or replace function public.sh_call_cron_ping()
returns void language plpgsql security definer
set search_path=pg_catalog,public,extensions,net,pg_temp
as $$
declare secret text;
begin
 select cron_secret into secret from public.call_system_secrets where id=1;
 if secret is null or secret='' then return; end if;
 perform net.http_get(url:='https://health-trust-phi.vercel.app/api/calls/settle',
   headers:=jsonb_build_object('Authorization','Bearer '||secret));
end $$;

create or replace function public.sh_call_clear_left_at()
returns trigger language plpgsql
as $$
begin
 if new.status='joined' and old.status is distinct from 'joined' then new.left_at:=null; end if;
 return new;
end $$;
drop trigger if exists audio_call_participant_clear_left_at on public.audio_call_participants;
create trigger audio_call_participant_clear_left_at before update of status on public.audio_call_participants
for each row execute function public.sh_call_clear_left_at();

create or replace function public.sh_call_end_and_get_room(p_call_id uuid,p_reason text default 'staff ended')
returns text language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare room text; member record;
begin
 perform public.sh_admin_require('visits.manage');
 select daily_room_name into room from public.audio_calls where id=p_call_id for update;
 if not found then raise exception 'Call not found'; end if;
 if not exists(select 1 from public.audio_calls where id=p_call_id and status in ('ready','active')) then raise exception 'Call is already ended'; end if;
 for member in select id from public.audio_call_participants
   where call_id=p_call_id and participant_role='member' and status='joined'
 loop perform public.sh_call_settle_participant(member.id,null); end loop;
 update public.audio_calls set status='ended',ended_at=now(),ended_by=auth.uid(),
   end_reason=left(coalesce(p_reason,'staff ended'),160)
 where id=p_call_id and status in ('ready','active');
 for member in select user_id from public.audio_call_participants
   where call_id=p_call_id and participant_role='member' and status in ('joined','invited')
 loop
   perform public.sh_emit_notification(member.user_id,'audio_call.ended',p_call_id::text,
     'Audio consultation ended','Hospital staff ended the audio consultation.');
 end loop;
 update public.audio_call_participants set status='left',left_at=coalesce(left_at,now())
 where call_id=p_call_id and status in ('joined','invited');
 perform public.sh_admin_audit('audio_call_ended','Call '||p_call_id::text||' ended by staff');
 return room;
end $$;

create or replace function public.sh_call_cron_end(p_call_id uuid)
returns text language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare room text; r record; member record;
begin
 select daily_room_name into room from public.audio_calls where id=p_call_id and status in ('ready','active') for update;
 if not found then return null; end if;
 for r in select id from public.audio_call_participants where call_id=p_call_id and status='joined' and participant_role='member'
 loop perform public.sh_call_settle_participant(r.id,null); end loop;
 for member in select user_id from public.audio_call_participants
   where call_id=p_call_id and participant_role='member' and status in ('joined','invited')
 loop
   perform public.sh_emit_notification(member.user_id,'audio_call.ended',p_call_id::text,
     'Audio consultation ended','The maximum call duration was reached and the audio consultation has ended.');
 end loop;
 update public.audio_calls set status='ended',ended_at=now(),end_reason='Maximum call duration reached' where id=p_call_id;
 update public.audio_call_participants set status='left',left_at=coalesce(left_at,now())
 where call_id=p_call_id and status in ('joined','invited');
 insert into public.audit_log(actor_id,actor_username,action,details)
 values(null,'system','audio_call_timeout','Call '||p_call_id::text||' reached maximum duration');
 return room;
end $$;

-- Grant only the browser-facing member/staff actions; billing internals stay server-side.
revoke all on function public.sh_call_staff_can_start(bigint) from public,anon;
revoke all on function public.sh_call_set_daily_room(uuid,text,text) from public,anon;
revoke all on function public.sh_call_join_authorize(uuid) from public,anon;
revoke all on function public.sh_call_invite_member(uuid,text) from public,anon;
revoke all on function public.sh_call_respond_invite(uuid,boolean) from public,anon;
revoke all on function public.sh_call_pending_invites() from public,anon;
revoke all on function public.sh_call_member_active() from public,anon;
revoke all on function public.sh_call_confirm_join(uuid,text,text) from public,anon;
revoke all on function public.sh_call_leave_and_settle(uuid) from public,anon;
revoke all on function public.sh_call_staff_manage_invite(uuid,boolean) from public,anon;
revoke all on function public.sh_call_staff_list(uuid) from public,anon;
revoke all on function public.sh_call_staff_remove_and_get_session(uuid,uuid) from public,anon;
revoke all on function public.sh_call_end_and_get_room(uuid,text) from public,anon;
revoke all on function public.sh_admin_save_call_webhook(text,text) from public,anon;
revoke all on function public.sh_admin_save_call_cron_secret(text) from public,anon;
revoke all on function public.sh_call_apply_daily_event(text,text,text,uuid,text,numeric) from public,anon,authenticated;
revoke all on function public.sh_call_settle_participant(uuid,numeric) from public,anon,authenticated;
revoke all on function public.sh_call_cron_process(text,jsonb) from public;
revoke all on function public.sh_call_receive_daily_webhook(text,text,text) from public;
revoke all on function public.sh_call_cron_ping() from public,anon,authenticated;
grant execute on function public.sh_call_staff_can_start(bigint) to authenticated;
grant execute on function public.sh_call_set_daily_room(uuid,text,text) to authenticated;
grant execute on function public.sh_call_join_authorize(uuid) to authenticated;
grant execute on function public.sh_call_invite_member(uuid,text) to authenticated;
grant execute on function public.sh_call_respond_invite(uuid,boolean) to authenticated;
grant execute on function public.sh_call_pending_invites() to authenticated;
grant execute on function public.sh_call_member_active() to authenticated;
grant execute on function public.sh_call_confirm_join(uuid,text,text) to authenticated;
grant execute on function public.sh_call_leave_and_settle(uuid) to authenticated;
grant execute on function public.sh_call_staff_manage_invite(uuid,boolean) to authenticated;
grant execute on function public.sh_call_staff_list(uuid) to authenticated;
grant execute on function public.sh_call_staff_remove_and_get_session(uuid,uuid) to authenticated;
grant execute on function public.sh_call_end_and_get_room(uuid,text) to authenticated;
grant execute on function public.sh_admin_save_call_webhook(text,text) to authenticated;
grant execute on function public.sh_admin_save_call_cron_secret(text) to authenticated;
grant execute on function public.sh_call_receive_daily_webhook(text,text,text) to anon,authenticated;
grant execute on function public.sh_call_cron_process(text,jsonb) to anon,authenticated;

-- Supabase runs the minute-level settlement trigger, so Vercel Hobby cron limits do not apply.
do $$
begin
 if exists(select 1 from cron.job where jobname='sure-health-call-settlement') then
   perform cron.unschedule(jobid) from cron.job where jobname='sure-health-call-settlement';
 end if;
 perform cron.schedule('sure-health-call-settlement','* * * * *','select public.sh_call_cron_ping();');
end $$;
