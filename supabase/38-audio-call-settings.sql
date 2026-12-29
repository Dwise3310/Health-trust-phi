-- Sure Health · 38 · configurable audio-call pricing and staff controls
-- Run manually in Supabase SQL Editor after reviewing. Never run 01-reset.sql.

-- Care Quota is consumed in fractional percentage points (e.g. 0.015 per minute).
alter table public.subscriptions
  alter column quota_percent type numeric(7,3),
  alter column quota_remaining type numeric(7,3);
alter table public.care_codes
  alter column allocated_percent type numeric(7,3),
  alter column remaining_percent type numeric(7,3);

create table if not exists public.call_system_settings (
  id smallint primary key check (id = 1),
  prime_health_per_minute numeric(8,3) not null default 0.250 check (prime_health_per_minute >= 0),
  plus_health_per_minute numeric(8,3) not null default 0.350 check (plus_health_per_minute >= 0),
  base_health_per_minute numeric(8,3) not null default 0.500 check (base_health_per_minute >= 0),
  unsubscribed_health_per_minute numeric(8,3) not null default 0.750 check (unsubscribed_health_per_minute >= 0),
  prime_quota_per_minute numeric(8,3) not null default 0.015 check (prime_quota_per_minute >= 0),
  plus_quota_per_minute numeric(8,3) not null default 0.025 check (plus_quota_per_minute >= 0),
  base_quota_per_minute numeric(8,3) not null default 0.030 check (base_quota_per_minute >= 0),
  duration_presets integer[] not null default array[25,30,45,60],
  custom_duration_min integer not null default 5 check (custom_duration_min between 1 and 1440),
  custom_duration_max integer not null default 240 check (custom_duration_max between 1 and 1440),
  participant_limit integer not null default 10 check (participant_limit between 2 and 50),
  invite_expiry_minutes integer not null default 5 check (invite_expiry_minutes between 1 and 60),
  low_balance_warning_health numeric(8,3) not null default 2 check (low_balance_warning_health >= 0),
  minimum_join_balance_health numeric(8,3) not null default 0.25 check (minimum_join_balance_health >= 0),
  billing_interval_seconds integer not null default 60 check (billing_interval_seconds between 5 and 300),
  billing_grace_seconds integer not null default 30 check (billing_grace_seconds between 0 and 120),
  max_call_minutes integer not null default 480 check (max_call_minutes between 1 and 1440),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.call_system_settings(id)
values (1)
on conflict (id) do nothing;

alter table public.call_system_settings enable row level security;
revoke all on public.call_system_settings from public, anon, authenticated;

create or replace function public.sh_admin_call_settings()
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare s public.call_system_settings%rowtype;
begin
  perform public.sh_admin_require('calls.manage');
  select * into strict s from public.call_system_settings where id=1;
  return json_build_object(
    'prime_health_per_minute',s.prime_health_per_minute,
    'plus_health_per_minute',s.plus_health_per_minute,
    'base_health_per_minute',s.base_health_per_minute,
    'unsubscribed_health_per_minute',s.unsubscribed_health_per_minute,
    'prime_quota_per_minute',s.prime_quota_per_minute,
    'plus_quota_per_minute',s.plus_quota_per_minute,
    'base_quota_per_minute',s.base_quota_per_minute,
    'duration_presets',s.duration_presets,
    'custom_duration_min',s.custom_duration_min,
    'custom_duration_max',s.custom_duration_max,
    'participant_limit',s.participant_limit,
    'invite_expiry_minutes',s.invite_expiry_minutes,
    'low_balance_warning_health',s.low_balance_warning_health,
    'minimum_join_balance_health',s.minimum_join_balance_health,
    'billing_interval_seconds',s.billing_interval_seconds,
    'billing_grace_seconds',s.billing_grace_seconds,
    'max_call_minutes',s.max_call_minutes,
    'updated_at',s.updated_at
  );
end;
$function$;

create or replace function public.sh_admin_save_call_settings(
  p_prime_health numeric,
  p_plus_health numeric,
  p_base_health numeric,
  p_unsubscribed_health numeric,
  p_prime_quota numeric,
  p_plus_quota numeric,
  p_base_quota numeric,
  p_duration_presets integer[],
  p_custom_min integer,
  p_custom_max integer,
  p_participant_limit integer,
  p_invite_expiry integer,
  p_low_balance numeric,
  p_minimum_join_balance numeric,
  p_billing_interval integer,
  p_billing_grace integer,
  p_max_call_minutes integer
)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  perform public.sh_admin_require('calls.manage');

  if least(p_prime_health,p_plus_health,p_base_health,p_unsubscribed_health,
           p_prime_quota,p_plus_quota,p_base_quota,p_low_balance,p_minimum_join_balance) < 0 then
    raise exception 'Rates and balances cannot be negative';
  end if;
  if p_prime_health > p_plus_health or p_plus_health > p_base_health
     or p_base_health > p_unsubscribed_health then
    raise exception 'Health rates must increase from Prime to Plus to Base to unsubscribed';
  end if;
  if p_custom_min < 1 or p_custom_max < p_custom_min or p_custom_max > 1440 then
    raise exception 'Custom duration range is invalid';
  end if;
  if coalesce(cardinality(p_duration_presets),0)=0
     or cardinality(p_duration_presets)>12
     or exists(select 1 from unnest(p_duration_presets) v where v < 1 or v > 1440) then
    raise exception 'Add between 1 and 12 valid duration presets';
  end if;
  if p_participant_limit not between 2 and 50
     or p_invite_expiry not between 1 and 60
     or p_billing_interval not between 5 and 300
     or p_billing_grace not between 0 and 120
     or p_max_call_minutes not between 1 and 1440 then
    raise exception 'One or more call limits are outside the allowed range';
  end if;

  update public.call_system_settings set
    prime_health_per_minute=p_prime_health,
    plus_health_per_minute=p_plus_health,
    base_health_per_minute=p_base_health,
    unsubscribed_health_per_minute=p_unsubscribed_health,
    prime_quota_per_minute=p_prime_quota,
    plus_quota_per_minute=p_plus_quota,
    base_quota_per_minute=p_base_quota,
    duration_presets=p_duration_presets,
    custom_duration_min=p_custom_min,
    custom_duration_max=p_custom_max,
    participant_limit=p_participant_limit,
    invite_expiry_minutes=p_invite_expiry,
    low_balance_warning_health=p_low_balance,
    minimum_join_balance_health=p_minimum_join_balance,
    billing_interval_seconds=p_billing_interval,
    billing_grace_seconds=p_billing_grace,
    max_call_minutes=p_max_call_minutes,
    updated_by=auth.uid(),
    updated_at=now()
  where id=1;

  perform public.sh_admin_audit('call_settings_updated','Updated audio call pricing, quota rates and operational limits');
  return public.sh_admin_call_settings();
end;
$function$;

revoke all on function public.sh_admin_call_settings() from public, anon;
revoke all on function public.sh_admin_save_call_settings(numeric,numeric,numeric,numeric,numeric,numeric,numeric,integer[],integer,integer,integer,integer,numeric,numeric,integer,integer,integer) from public, anon;
grant execute on function public.sh_admin_call_settings() to authenticated;
grant execute on function public.sh_admin_save_call_settings(numeric,numeric,numeric,numeric,numeric,numeric,numeric,integer[],integer,integer,integer,integer,numeric,numeric,integer,integer,integer) to authenticated;
