-- Sure Health · 39 · Daily audio call rooms and participant authorization
-- Apply manually after 38-audio-call-settings.sql. This does not run against production.
create table if not exists public.audio_calls (
  id uuid primary key default gen_random_uuid(),
  appointment_id bigint not null unique references public.appointments(id) on delete cascade,
  created_by uuid not null references public.profiles(id),
  daily_room_name text unique,
  daily_room_url text,
  status text not null default 'scheduled' check (status in ('scheduled','ready','active','ended','cancelled')),
  participant_limit integer not null default 10 check (participant_limit between 2 and 50),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz,
  ended_by uuid references public.profiles(id),
  end_reason text
);
create table if not exists public.audio_call_participants (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null references public.audio_calls(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  participant_role text not null default 'member' check (participant_role in ('member','staff')),
  status text not null default 'invited' check (status in ('invited','joined','left','removed','declined')),
  daily_user_id text,
  joined_at timestamptz,
  left_at timestamptz,
  created_at timestamptz not null default now(),
  unique(call_id,user_id)
);
create table if not exists public.audio_call_invites (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null references public.audio_calls(id) on delete cascade,
  inviter_id uuid not null references public.profiles(id),
  invitee_id uuid not null references public.profiles(id),
  status text not null default 'pending' check (status in ('pending','accepted','declined','cancelled','expired')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  unique(call_id,invitee_id)
);
create table if not exists public.audio_call_webhook_events (
  id bigserial primary key,
  event_id text not null unique,
  event_type text not null,
  received_at timestamptz not null default now()
);

alter table public.audio_calls enable row level security;
alter table public.audio_call_participants enable row level security;
alter table public.audio_call_invites enable row level security;
alter table public.audio_call_webhook_events enable row level security;
revoke all on public.audio_calls, public.audio_call_participants, public.audio_call_invites, public.audio_call_webhook_events from public, anon, authenticated;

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
  return json_build_object('call_id',c.id,'participant_limit',c.participant_limit,'status',c.status);
end $$;

create or replace function public.sh_call_set_daily_room(p_call_id uuid,p_room_name text,p_room_url text)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare c public.audio_calls%rowtype;
begin
  perform public.sh_admin_require('visits.manage');
  update public.audio_calls set daily_room_name=p_room_name,daily_room_url=p_room_url,
    status='ready',started_at=coalesce(started_at,now())
  where id=p_call_id and status in ('scheduled','ready')
  returning * into c;
  if not found then raise exception 'Call cannot be started'; end if;
  insert into public.audio_call_participants(call_id,user_id,participant_role,status)
  select c.id,c.created_by,'staff','invited'
  on conflict(call_id,user_id) do nothing;
  perform public.sh_admin_audit('audio_call_ready','Daily room created for appointment '||c.appointment_id);
  return json_build_object('call_id',c.id,'room_name',c.daily_room_name,'room_url',c.daily_room_url,'status',c.status);
end $$;

create or replace function public.sh_call_join_authorize(p_call_id uuid)
returns json language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
declare c public.audio_calls%rowtype; a public.appointments%rowtype; is_staff boolean;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into strict c from public.audio_calls where id=p_call_id;
  if c.status not in ('ready','active') or c.daily_room_name is null then raise exception 'This call is not available'; end if;
  select * into strict a from public.appointments where id=c.appointment_id;
  is_staff := public.sh_admin_can('visits.manage');
  if not is_staff and a.user_id <> auth.uid() and not exists(
    select 1 from public.audio_call_invites i
    where i.call_id=c.id and i.invitee_id=auth.uid() and i.status='accepted' and i.expires_at>now()
  ) then raise exception 'You are not invited to this call'; end if;
  if not exists(select 1 from public.audio_call_participants p where p.call_id=c.id and p.user_id=auth.uid()) then
    if (select count(*) from public.audio_call_participants p where p.call_id=c.id and p.status in ('joined','invited')) >= c.participant_limit then
      raise exception 'This call has reached its participant limit';
    end if;
    insert into public.audio_call_participants(call_id,user_id,participant_role,status)
    values(c.id,auth.uid(),case when is_staff then 'staff' else 'member' end,'invited');
  end if;
  return json_build_object('call_id',c.id,'room_name',c.daily_room_name,'room_url',c.daily_room_url,
    'is_owner',is_staff,'user_id',auth.uid());
end $$;

create or replace function public.sh_call_participant_joined(p_call_id uuid,p_daily_user_id text)
returns void language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  update public.audio_call_participants set status='joined',joined_at=coalesce(joined_at,now()),
    left_at=null,daily_user_id=p_daily_user_id
  where call_id=p_call_id and user_id=auth.uid() and status in ('invited','left');
  if not found then raise exception 'Participant is not authorized'; end if;
  update public.audio_calls set status='active',started_at=coalesce(started_at,now()) where id=p_call_id and status='ready';
end $$;

create or replace function public.sh_call_participant_left(p_call_id uuid)
returns void language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
begin
  update public.audio_call_participants set status='left',left_at=now()
  where call_id=p_call_id and user_id=auth.uid() and status='joined';
end $$;

create or replace function public.sh_call_end(p_call_id uuid,p_reason text default 'staff ended')
returns void language plpgsql security definer
set search_path=pg_catalog,public,extensions,pg_temp
as $$
begin
  perform public.sh_admin_require('visits.manage');
  update public.audio_calls set status='ended',ended_at=now(),ended_by=auth.uid(),end_reason=left(coalesce(p_reason,'staff ended'),160)
  where id=p_call_id and status in ('ready','active');
  if not found then raise exception 'Call is already ended'; end if;
  update public.audio_call_participants set status='left',left_at=coalesce(left_at,now())
  where call_id=p_call_id and status in ('joined','invited');
  perform public.sh_admin_audit('audio_call_ended','Call '||p_call_id||' ended by staff');
end $$;

revoke all on function public.sh_call_staff_can_start(bigint) from public,anon;
revoke all on function public.sh_call_set_daily_room(uuid,text,text) from public,anon;
revoke all on function public.sh_call_join_authorize(uuid) from public,anon;
revoke all on function public.sh_call_participant_joined(uuid,text) from public,anon;
revoke all on function public.sh_call_participant_left(uuid) from public,anon;
revoke all on function public.sh_call_end(uuid,text) from public,anon;
grant execute on function public.sh_call_staff_can_start(bigint) to authenticated;
grant execute on function public.sh_call_set_daily_room(uuid,text,text) to authenticated;
grant execute on function public.sh_call_join_authorize(uuid) to authenticated;
grant execute on function public.sh_call_participant_joined(uuid,text) to authenticated;
grant execute on function public.sh_call_participant_left(uuid) to authenticated;
grant execute on function public.sh_call_end(uuid,text) to authenticated;
