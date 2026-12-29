-- Move the "consultation ready" notification from room creation to the
-- moment an authorized staff member is actually connected to the Daily room.
-- Keep all configured delivery channels enabled for this event.
create or replace function public.sh_call_set_daily_room(p_call_id uuid,p_room_name text,p_room_url text)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare c public.audio_calls%rowtype;
begin
 perform public.sh_admin_require('visits.manage');
 update public.audio_calls
 set daily_room_name=p_room_name,daily_room_url=p_room_url,
     status='ready',started_at=coalesce(started_at,now())
 where id=p_call_id and status in ('scheduled','ready')
 returning * into c;
 if not found then raise exception 'Call cannot be started'; end if;
 insert into public.audio_call_participants(call_id,user_id,participant_role,status)
 values(c.id,c.created_by,'staff','invited')
 on conflict(call_id,user_id) do nothing;
 perform public.sh_admin_audit('audio_call_ready','Daily room created for appointment '||c.appointment_id);
 return json_build_object('call_id',c.id,'room_name',c.daily_room_name,
                          'room_url',c.daily_room_url,'status',c.status);
end $$;

create or replace function public.sh_call_confirm_join(p_call_id uuid,p_room_name text,p_session_id text)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare access json; p public.audio_call_participants%rowtype;
        result json; booked_member uuid; is_staff boolean;
begin
 if auth.uid() is null then raise exception 'Not signed in'; end if;
 select * into p from public.audio_call_participants
 where call_id=p_call_id and user_id=auth.uid();
 if found and p.status='joined' and p.daily_session_id=p_session_id then
   return json_build_object('duplicate',true,'processed',true);
 end if;
 if found and p.status='joined' and p.daily_session_id is distinct from p_session_id then
   raise exception 'You are already connected to this call from another session';
 end if;
 access:=public.sh_call_join_authorize(p_call_id);
 if access->>'room_name' is distinct from p_room_name then
   raise exception 'Call room does not match this booking';
 end if;
 is_staff:=coalesce(p.participant_role='staff',false);
 result:=public.sh_call_apply_daily_event('participant.joined:'||p_session_id,
   'participant.joined',p_room_name,auth.uid(),p_session_id,null);
 if is_staff then
   select a.user_id into booked_member
   from public.audio_calls c
   join public.appointments a on a.id=c.appointment_id
   where c.id=p_call_id and c.status in ('ready','active');
   if booked_member is not null then
     perform public.sh_emit_notification(
       booked_member,'audio_call.ready',p_call_id::text,
       'Your audio consultation is ready',
       'Your clinician has entered the private audio room. Open your dashboard to join now.'
     );
   end if;
 end if;
 return result;
end $$;

update public.notification_event_settings
set in_app_enabled=true,email_enabled=true,browser_enabled=true
where event_key='audio_call.ready';
