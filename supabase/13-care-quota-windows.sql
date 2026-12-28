-- Sure Health · 13 · scheduled Care Quota windows
-- Each membership starts at 100%, then receives one additional 100% reset
-- every three months while active. Base = 2 windows, Plus = 3, Prime = 4.
-- Existing family codes are deliberately untouched and retain their own balances.

create extension if not exists pg_cron with schema pg_catalog;

grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

alter table public.subscriptions
  add column if not exists quota_refreshes_used integer not null default 0
  check (quota_refreshes_used >= 0);

-- Existing live memberships were previously scheduled at expiry. Anchor their
-- first timed reset to the original purchase/upgrade date.
update public.subscriptions
set quota_refreshes_used = 0,
    next_refresh_at = started_at + interval '3 months'
where active = true
  and expires_at > now();

create or replace function public.sh_initialize_subscription_quota_schedule()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  if new.active then
    new.quota_percent := 100;
    new.quota_remaining := 100;
    new.quota_refreshes_used := 0;
    new.next_refresh_at := new.started_at + interval '3 months';
  end if;
  return new;
end;
$function$;

revoke all on function public.sh_initialize_subscription_quota_schedule() from public, anon, authenticated;

drop trigger if exists subscriptions_initialize_quota_schedule on public.subscriptions;
create trigger subscriptions_initialize_quota_schedule
before insert on public.subscriptions
for each row
execute function public.sh_initialize_subscription_quota_schedule();

create index if not exists subscriptions_due_quota_refresh_idx
  on public.subscriptions (next_refresh_at)
  where active = true;

create or replace function public.sh_refresh_due_quotas()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  candidate record;
  membership public.subscriptions%rowtype;
  total_windows integer;
  completed_refreshes integer;
  following_refresh timestamptz;
  refreshed_count integer := 0;
begin
  -- Follow the same lock order as purchase and code issuance: profile, then plan.
  for candidate in
    select s.id, s.user_id
    from public.subscriptions s
    where s.active = true
      and s.expires_at > now()
      and s.next_refresh_at <= now()
      and s.next_refresh_at < s.expires_at
    order by s.user_id, s.id
  loop
    perform 1
    from public.profiles p
    where p.id = candidate.user_id
    for update;

    if not found then
      continue;
    end if;

    -- Catch up every missed three-month window in order, but never refresh at expiry.
    loop
      select s.*
      into membership
      from public.subscriptions s
      where s.id = candidate.id
        and s.user_id = candidate.user_id
      for update;

      exit when not found;
      exit when membership.active = false
        or membership.expires_at <= now()
        or membership.next_refresh_at >= membership.expires_at
        or membership.next_refresh_at > now();

      total_windows := case membership.tier
        when 'base' then 2
        when 'plus' then 3
        when 'prime' then 4
        else 1
      end;

      exit when membership.quota_refreshes_used >= total_windows - 1;

      completed_refreshes := membership.quota_refreshes_used + 1;

      if completed_refreshes < total_windows - 1 then
        following_refresh := membership.started_at
          + make_interval(months => (completed_refreshes + 1) * 3);
      else
        -- Expiry is a sentinel: no further timed reset is available.
        following_refresh := membership.expires_at;
      end if;

      update public.subscriptions
      set quota_percent = 100,
          quota_remaining = 100,
          quota_refreshes_used = completed_refreshes,
          next_refresh_at = following_refresh
      where id = membership.id;

      insert into public.wallet_tx (user_id, amount, kind, note)
      values (
        membership.user_id,
        0,
        'quota_refresh',
        'Care Quota reset to 100% · Sure Health ' || initcap(membership.tier)
          || ' · quota window ' || (completed_refreshes + 1) || ' of ' || total_windows
          || ' · existing family codes remain active'
      );

      refreshed_count := refreshed_count + 1;
    end loop;
  end loop;

  return refreshed_count;
end;
$function$;

revoke all on function public.sh_refresh_due_quotas() from public, anon, authenticated;
grant execute on function public.sh_refresh_due_quotas() to postgres;

-- Supabase Cron runs on UTC. Daily execution processes any due window and
-- catches up missed windows without issuing duplicate resets.
select cron.schedule(
  'sure-health-care-quota-refresh',
  '5 0 * * *',
  'select public.sh_refresh_due_quotas();'
);

-- Apply any refreshes already due on existing active memberships immediately.
select public.sh_refresh_due_quotas();
