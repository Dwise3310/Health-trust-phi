-- Sure Health · 29 · backfill member enquiry replies into Notifications
-- New replies are already emitted by the desk_request update trigger.
-- This migration restores the same notification for replies sent before that
-- trigger was part of the member workflow. It does not queue historical email.

insert into public.notifications(
  user_id,
  title,
  body,
  event_key,
  related_id,
  created_at
)
select
  d.user_id,
  'The hospital replied to your enquiry',
  left(coalesce(nullif(btrim(d.reply),''),'A hospital team member replied to your enquiry.'),800),
  'enquiry.replied',
  d.id::text,
  coalesce(d.handled_at,d.created_at)
from public.desk_requests d
join public.notification_event_settings s
  on s.event_key='enquiry.replied'
 and s.in_app_enabled=true
where d.kind='enquiry'
  and d.user_id is not null
  and d.status='replied'
  and nullif(btrim(d.reply),'') is not null
on conflict (user_id,event_key,related_id)
  where related_id is not null and event_key is not null
  do nothing;
