-- Sure Health · 44 · dashboard call funding preference and scheduled visit cancellation
alter table public.profiles
  add column if not exists audio_call_funding_source text not null default 'health'
  check (audio_call_funding_source in ('health','care_quota'));

create or replace function public.sh_set_call_funding_preference(p_source text)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 if p_source not in ('health','care_quota') then raise exception 'Choose Health wallet or Care Quota'; end if;
 if p_source='care_quota' and not exists(
   select 1 from public.subscriptions
   where user_id=auth.uid() and active and expires_at>now() and quota_remaining>0
 ) then raise exception 'No available Care Quota. Choose Health wallet instead.'; end if;
 update public.profiles set audio_call_funding_source=p_source where id=auth.uid();
 return json_build_object('funding_source',p_source);
end $$;
revoke all on function public.sh_set_call_funding_preference(text) from public,anon;
grant execute on function public.sh_set_call_funding_preference(text) to authenticated;

create or replace function public.sh_cancel_visit(p_appointment_id bigint)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare a public.appointments%rowtype; request_id bigint;
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 select * into a from public.appointments
 where id=p_appointment_id and user_id=auth.uid() for update;
 if not found then raise exception 'Visit not found'; end if;
 -- New bookings are stored as appointments.status='scheduled'; reception confirmation
 -- changes that status to 'confirmed' through sh_admin_act.
 if a.status not in ('scheduled','open') then
   raise exception 'Only scheduled visits awaiting reception confirmation can be cancelled. Confirmed visits cannot be cancelled.';
 end if;
 select id into request_id from public.desk_requests
 where kind='visit' and ref_id='visit-'||a.id::text and user_id=auth.uid()
 order by created_at desc limit 1 for update;
 if request_id is null then raise exception 'Visit request not found. Contact reception.'; end if;
 if not exists(select 1 from public.desk_requests where id=request_id and status='open') then
   raise exception 'Reception has already confirmed or processed this visit. It cannot be cancelled here.';
 end if;
 if exists(select 1 from public.audio_calls c where c.appointment_id=a.id and c.status<>'scheduled') then
   raise exception 'This call has already been started and cannot be cancelled.';
 end if;
 update public.appointments set status='cancelled' where id=a.id and status in ('scheduled','open');
 if not found then raise exception 'Visit status changed. Refresh and try again.'; end if;
 update public.desk_requests set status='rejected',member_status='rejected',
   reply='Cancelled by member before reception confirmation',handled_at=now()
 where id=request_id and status='open';
 update public.audio_calls set status='cancelled',ended_at=now(),end_reason='Member cancelled before confirmation'
 where appointment_id=a.id and status='scheduled';
 return json_build_object('success',true,'appointment_id',a.id,'status','cancelled');
end $$;
revoke all on function public.sh_cancel_visit(bigint) from public,anon;
grant execute on function public.sh_cancel_visit(bigint) to authenticated;

create or replace function public.sh_call_member_status(p_call_id uuid)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare c public.audio_calls%rowtype; a public.appointments%rowtype; p public.audio_call_participants%rowtype;
        staff boolean; balance numeric; quota numeric; preferred text;
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 select * into strict c from public.audio_calls where id=p_call_id;
 select * into strict a from public.appointments where id=c.appointment_id;
 staff:=public.sh_admin_can('visits.manage');
 select * into p from public.audio_call_participants where call_id=c.id and user_id=auth.uid();
 if a.user_id<>auth.uid() and not staff and not exists(select 1 from public.audio_call_invites where call_id=c.id and invitee_id=auth.uid() and status='accepted' and admin_approved) then
   raise exception 'Not authorized to view this call'; end if;
 select health_balance into balance from public.wallets where user_id=auth.uid();
 select quota_remaining into quota from public.subscriptions where user_id=auth.uid() and active and expires_at>now() order by started_at desc limit 1;
 select audio_call_funding_source into preferred from public.profiles where id=auth.uid();
 return json_build_object('call_id',c.id,'status',c.status,'duration_min',a.duration_min,
   'unlimited',coalesce(a.audio_unlimited,false),'started_at',c.started_at,'ended_at',c.ended_at,
   'end_reason',c.end_reason,'is_staff',staff,
   'counterpart_name',(select coalesce(pr.full_name,pr.username,case when other.participant_role='staff' then 'Hospital clinician' else 'Member' end)
     from public.audio_call_participants other join public.profiles pr on pr.id=other.user_id
     where other.call_id=c.id and other.user_id<>auth.uid() and other.status='joined' order by other.joined_at limit 1),
   'participant_status',p.status,'funding_source',coalesce(p.funding_source,preferred,'health'),
   'preferred_funding_source',coalesce(preferred,'health'),
   'health_charged',coalesce(p.health_charged,0),'quota_charged',coalesce(p.quota_charged,0),
   'billable_seconds',coalesce(p.billable_seconds,0),'health_balance',coalesce(balance,0),
   'quota_remaining',coalesce(quota,0),'summary_url','/calls/'||c.id::text||'/summary');
end $$;
revoke all on function public.sh_call_member_status(uuid) from public,anon;
grant execute on function public.sh_call_member_status(uuid) to authenticated;
