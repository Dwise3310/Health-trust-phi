-- Sure Health · 26 · browser push subscriptions and 30-minute call reminders
-- Browser permission is opt-in per member/device. VAPID credentials and the
-- scheduler token are inserted separately and never committed to Git.

create extension if not exists pg_net with schema extensions;

alter table public.notification_event_settings
  add column if not exists browser_enabled boolean not null default false;

insert into public.notification_event_settings(
  event_key,category,label,description,in_app_enabled,email_enabled,browser_enabled,sort_order
)
values (
  'visit.call_reminder',
  'Visits and cards',
  'Audio call reminder',
  'Send a browser notification 30 minutes before a scheduled audio call.',
  false,
  false,
  true,
  225
)
on conflict (event_key) do update
set category=excluded.category,
    label=excluded.label,
    description=excluded.description,
    browser_enabled=true,
    updated_at=now();

create table if not exists public.push_subscriptions (
  id bigserial primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  subscription jsonb not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions(user_id,updated_at desc);

alter table public.push_subscriptions enable row level security;

drop policy if exists "members read own push subscriptions" on public.push_subscriptions;
create policy "members read own push subscriptions"
on public.push_subscriptions for select
to authenticated
using ((select auth.uid())=user_id);

drop policy if exists "members register own push subscriptions" on public.push_subscriptions;
create policy "members register own push subscriptions"
on public.push_subscriptions for insert
to authenticated
with check ((select auth.uid())=user_id);

drop policy if exists "members update own push subscriptions" on public.push_subscriptions;
create policy "members update own push subscriptions"
on public.push_subscriptions for update
to authenticated
using ((select auth.uid())=user_id)
with check ((select auth.uid())=user_id);

drop policy if exists "members delete own push subscriptions" on public.push_subscriptions;
create policy "members delete own push subscriptions"
on public.push_subscriptions for delete
to authenticated
using ((select auth.uid())=user_id);

revoke all on table public.push_subscriptions from public,anon;
grant select,insert,update,delete on table public.push_subscriptions to authenticated;
grant usage,select on sequence public.push_subscriptions_id_seq to authenticated;
grant all on table public.push_subscriptions to service_role;

create table if not exists public.push_outbox (
  id bigserial primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_key text not null,
  related_id text,
  title text not null,
  body text not null,
  data jsonb not null default '{}'::jsonb,
  scheduled_for timestamptz not null default now(),
  status text not null default 'queued'
    check (status in ('queued','sent','skipped','failed')),
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create index if not exists push_outbox_due_idx
  on public.push_outbox(status,scheduled_for,id)
  where status='queued';

create unique index if not exists push_outbox_user_event_related_unique
  on public.push_outbox(user_id,event_key,related_id)
  where related_id is not null;

alter table public.push_outbox enable row level security;
revoke all on table public.push_outbox from public,anon,authenticated;
grant all on table public.push_outbox to service_role;

-- Server-only configuration. The VAPID private key and cron hash are not
-- exposed through the Data API to members or staff.
create table if not exists public.push_server_config (
  id integer primary key check (id=1),
  vapid_public_key text not null,
  vapid_private_key text not null,
  cron_secret_hash text not null,
  updated_at timestamptz not null default now()
);

alter table public.push_server_config enable row level security;
revoke all on table public.push_server_config from public,anon,authenticated;
grant select on table public.push_server_config to service_role;

-- Members can retrieve only the public half of the VAPID key pair.
create or replace function public.sh_get_push_public_key()
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  public_key text;
begin
  if auth.uid() is null then
    raise exception 'Sign in to enable browser notifications';
  end if;
  select c.vapid_public_key into public_key
  from public.push_server_config c where c.id=1;
  return public_key;
end;
$function$;

revoke all on function public.sh_get_push_public_key() from public,anon,authenticated;
grant execute on function public.sh_get_push_public_key() to authenticated;

-- Append browser channel support to the admin event catalogue response.
drop function if exists public.sh_admin_notification_settings();

create or replace function public.sh_admin_notification_settings()
returns table (
  event_key text,
  category text,
  label text,
  description text,
  in_app_enabled boolean,
  email_enabled boolean,
  browser_enabled boolean,
  sort_order integer
)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  perform public.sh_admin_require('notifications.manage');
  return query
    select s.event_key,s.category,s.label,s.description,
           s.in_app_enabled,s.email_enabled,s.browser_enabled,s.sort_order
    from public.notification_event_settings s
    order by s.sort_order,s.label;
end;
$function$;

drop function if exists public.sh_admin_set_notification_event(text,boolean,boolean);

create or replace function public.sh_admin_set_notification_event(
  p_event_key text,
  p_in_app_enabled boolean,
  p_email_enabled boolean,
  p_browser_enabled boolean
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  changed integer;
begin
  perform public.sh_admin_require('notifications.manage');

  update public.notification_event_settings
  set in_app_enabled=coalesce(p_in_app_enabled,false),
      email_enabled=coalesce(p_email_enabled,false),
      browser_enabled=coalesce(p_browser_enabled,false),
      updated_at=now()
  where event_key=p_event_key;

  get diagnostics changed=row_count;
  if changed<>1 then
    raise exception 'Unknown notification event';
  end if;

  perform public.sh_admin_audit(
    'notification_setting',
    p_event_key || ' · in-app ' || coalesce(p_in_app_enabled,false)
      || ' · email ' || coalesce(p_email_enabled,false)
      || ' · browser ' || coalesce(p_browser_enabled,false)
  );
end;
$function$;

revoke all on function public.sh_admin_notification_settings() from public,anon,authenticated;
revoke all on function public.sh_admin_set_notification_event(text,boolean,boolean,boolean)
from public,anon,authenticated;
grant execute on function public.sh_admin_notification_settings() to authenticated;
grant execute on function public.sh_admin_set_notification_event(text,boolean,boolean,boolean)
to authenticated;

-- Existing notification producers now enqueue browser deliveries when that
-- event is enabled by staff. In-app and email behaviour remains unchanged.
create or replace function public.sh_emit_notification(
  p_user uuid,
  p_event_key text,
  p_related_id text,
  p_title text,
  p_body text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  config public.notification_event_settings%rowtype;
  destination_email text;
  email_enabled_for_member boolean := false;
  target_url text;
begin
  if p_user is null or p_event_key is null then
    return;
  end if;

  select * into config
  from public.notification_event_settings
  where event_key=p_event_key;

  if not found then
    return;
  end if;

  if config.in_app_enabled then
    insert into public.notifications(user_id,title,body,event_key,related_id)
    values (
      p_user,
      left(coalesce(p_title,'Sure Health update'),140),
      left(coalesce(p_body,''),800),
      p_event_key,
      p_related_id
    )
    on conflict (user_id,event_key,related_id)
      where related_id is not null and event_key is not null
      do nothing;
  end if;

  if config.email_enabled then
    select u.email,coalesce(p.notify_email,true)
    into destination_email,email_enabled_for_member
    from auth.users u
    left join public.profiles p on p.id=u.id
    where u.id=p_user;

    if coalesce(email_enabled_for_member,false)
       and nullif(btrim(destination_email),'') is not null then
      insert into public.outbound_emails(
        user_id,to_email,subject,body,status,event_key,related_id
      )
      values (
        p_user,destination_email,
        left(coalesce(p_title,'Sure Health update'),140),
        left(coalesce(p_body,''),800),
        'queued',p_event_key,p_related_id
      )
      on conflict (user_id,event_key,related_id)
        where user_id is not null and related_id is not null and event_key is not null
        do nothing;
    end if;
  end if;

  if config.browser_enabled then
    target_url := case
      when p_event_key like 'pharmacy.%' then '/dashboard/products'
      when p_event_key like 'visit.%' then '/dashboard/appointments'
      when p_event_key like 'membership.%' or p_event_key like 'care_code.%' then '/dashboard/membership'
      when p_event_key like 'withdrawal.%' or p_event_key like 'wallet.%' then '/dashboard/wallet'
      else '/dashboard/notifications'
    end;

    insert into public.push_outbox(
      user_id,event_key,related_id,title,body,data,scheduled_for
    )
    values (
      p_user,p_event_key,p_related_id,
      left(coalesce(p_title,'Sure Health update'),140),
      left(coalesce(p_body,''),800),
      jsonb_build_object('url',target_url),
      now()
    )
    on conflict (user_id,event_key,related_id)
      where related_id is not null
      do nothing;
  end if;
end;
$function$;

revoke all on function public.sh_emit_notification(uuid,text,text,text,text)
from public,anon,authenticated;

-- Schedule the audio-call reminder at the server, not in the browser tab.
create or replace function public.sh_schedule_audio_call_reminder()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  if new.kind='audio'
     and new.status not in ('cancelled','done')
     and new.scheduled_at > now()+interval '30 minutes' then
    insert into public.push_outbox(
      user_id,event_key,related_id,title,body,data,scheduled_for
    )
    values (
      new.user_id,
      'visit.call_reminder',
      new.id::text,
      'Your audio call starts in 30 minutes',
      'Your Sure Health audio call is scheduled for ' ||
        to_char(new.scheduled_at at time zone 'Africa/Lagos','DD Mon YYYY, HH12:MI AM') ||
        '. Open Sure Health to join.',
      jsonb_build_object('url','/dashboard/appointments'),
      new.scheduled_at-interval '30 minutes'
    )
    on conflict (user_id,event_key,related_id)
      where related_id is not null
      do nothing;
  end if;
  return new;
end;
$function$;

drop trigger if exists audio_call_reminder_after_insert on public.appointments;
create trigger audio_call_reminder_after_insert
after insert on public.appointments
for each row execute function public.sh_schedule_audio_call_reminder();

revoke all on function public.sh_schedule_audio_call_reminder()
from public,anon,authenticated;
