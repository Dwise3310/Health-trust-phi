-- Only notify the booked member that the call is ready after an authorized staff
-- member has actually joined the Daily room. Hide the join prompt once that
-- member is connected or has left/been removed.
create or replace function public.sh_call_member_active()
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 return coalesce((
  select json_agg(json_build_object(
   'call_id',c.id,'room_url',c.daily_room_url,'room_name',c.daily_room_name,
   'status',c.status,'scheduled_at',a.scheduled_at,'duration_min',a.duration_min,
   'unlimited',coalesce(a.audio_unlimited,false),
   'participant_status',p.status,
   'health_charged',coalesce(p.health_charged,0),
   'quota_charged',coalesce(p.quota_charged,0),
   'health_balance',coalesce(w.health_balance,0)
  ) order by a.scheduled_at desc)
  from public.audio_calls c
  join public.appointments a on a.id=c.appointment_id
  join public.audio_call_participants staff
    on staff.call_id=c.id
   and staff.participant_role='staff'
   and staff.status='joined'
  left join public.audio_call_participants p
    on p.call_id=c.id and p.user_id=auth.uid()
  left join public.wallets w on w.user_id=auth.uid()
  where a.user_id=auth.uid()
    and a.kind='audio'
    and c.status in ('ready','active')
    and coalesce(p.status,'invited') not in ('joined','left','removed')
 ), '[]'::json);
end $$;
