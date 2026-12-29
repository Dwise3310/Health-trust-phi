-- Sure Health · 45 · fix member cancellation for scheduled visit records
-- Apply after 44-dashboard-call-funding-and-visit-cancellation.sql.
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
 update public.appointments set status='cancelled'
 where id=a.id and status in ('scheduled','open');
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
