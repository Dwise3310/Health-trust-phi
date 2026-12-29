-- Sure Health · 46 · 80% pre-call reminder and background push dispatch
-- Apply after the existing browser-push and audio-call migrations.
-- The reminder is scheduled from booking creation, not a fixed 30-minute offset.
create or replace function public.sh_schedule_audio_call_reminder()
returns trigger
language plpgsql
security definer
set search_path=pg_catalog,public,pg_temp
as $$
declare reminder_at timestamptz; gap interval;
begin
  if new.kind<>'audio' or new.status in ('cancelled','done') or new.scheduled_at<=new.created_at then
    delete from public.push_outbox
      where user_id=new.user_id and event_key='visit.call_reminder' and related_id=new.id::text and status='queued';
    return new;
  end if;

  -- A status-only change (for example reception confirming the booking)
  -- must not reset a reminder that was already delivered.
  if tg_op='UPDATE' and old.scheduled_at is not distinct from new.scheduled_at then
    return new;
  end if;

  gap:=new.scheduled_at-new.created_at;
  reminder_at:=new.created_at+(gap*0.8);

  if tg_op='UPDATE' then
    delete from public.push_outbox
      where user_id=new.user_id and event_key='visit.call_reminder' and related_id=new.id::text and status='queued';
  end if;

  insert into public.push_outbox(user_id,event_key,related_id,title,body,data,scheduled_for)
  values(
    new.user_id,'visit.call_reminder',new.id::text,
    'Your audio consultation is approaching',
    'Your Sure Health audio consultation is scheduled for '||
      to_char(new.scheduled_at at time zone 'Africa/Lagos','DD Mon YYYY, HH12:MI AM')||
      '. Open Sure Health and get ready to join.',
    jsonb_build_object('url','/dashboard/appointments'),reminder_at
  )
  on conflict(user_id,event_key,related_id) where related_id is not null
  do update set title=excluded.title,body=excluded.body,data=excluded.data,
    scheduled_for=excluded.scheduled_for,status='queued',attempts=0,last_error=null,sent_at=null;
  return new;
end $$;

drop trigger if exists audio_call_reminder_after_insert on public.appointments;
drop trigger if exists audio_call_reminder_after_change on public.appointments;
create trigger audio_call_reminder_after_change
after insert or update of scheduled_at,status on public.appointments
for each row execute function public.sh_schedule_audio_call_reminder();
revoke all on function public.sh_schedule_audio_call_reminder() from public,anon,authenticated;

-- Backfill upcoming audio bookings created before this migration.
insert into public.push_outbox(user_id,event_key,related_id,title,body,data,scheduled_for)
select a.user_id,'visit.call_reminder',a.id::text,
  'Your audio consultation is approaching',
  'Your Sure Health audio consultation is scheduled for '||
    to_char(a.scheduled_at at time zone 'Africa/Lagos','DD Mon YYYY, HH12:MI AM')||
    '. Open Sure Health and get ready to join.',
  jsonb_build_object('url','/dashboard/appointments'),
  a.created_at+((a.scheduled_at-a.created_at)*0.8)
from public.appointments a
where a.kind='audio' and a.status in ('scheduled','open','confirmed')
  and a.scheduled_at>now()
  and a.created_at+((a.scheduled_at-a.created_at)*0.8)>now()
on conflict(user_id,event_key,related_id) where related_id is not null do nothing;

-- Staff starting a call must wake the booking member immediately, including
-- when Chrome is backgrounded or closed (provided browser push is enabled).
insert into public.notification_event_settings(
  event_key,category,label,description,in_app_enabled,email_enabled,browser_enabled,sort_order
) values
 ('audio_call.ready','Visits and cards','Audio consultation started',
  'Notify the booked member when hospital staff starts their audio consultation.',true,false,true,224),
 ('visit.call_reminder','Visits and cards','Audio consultation reminder',
  'Notify the member after 80% of the booking-to-consultation wait has elapsed.',true,false,true,225)
on conflict(event_key) do update set
  in_app_enabled=true,browser_enabled=true,
  description=excluded.description,updated_at=now();

-- Reuse the already configured call CRON secret hash for the push dispatcher.
-- No plaintext secret is stored in this migration.
update public.push_server_config
set cron_secret_hash=(
  select encode(s.cron_secret_hash,'hex')
  from public.call_system_secrets s where s.id=1
),updated_at=now()
where id=1;
