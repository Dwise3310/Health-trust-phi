-- Sure Health · 21 · Care Quota resets on purchase or upgrade only
-- The previously scheduled three-month refresh is not part of the agreed
-- membership behaviour. Preserve existing balances and family codes.

do $unschedule$
declare
  scheduled_job record;
begin
  for scheduled_job in
    select jobid
    from cron.job
    where jobname = 'sure-health-care-quota-refresh'
  loop
    perform cron.unschedule(scheduled_job.jobid);
  end loop;
end;
$unschedule$;

drop function if exists public.sh_refresh_due_quotas();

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
    -- Legacy column retained for compatibility. Expiry is a sentinel:
    -- there is no calendar-based quota reset.
    new.next_refresh_at := new.expires_at;
  end if;
  return new;
end;
$function$;

revoke all on function public.sh_initialize_subscription_quota_schedule()
from public, anon, authenticated;

-- Existing live memberships keep their current quota balances. Only disable
-- their future scheduled refresh date.
update public.subscriptions
set next_refresh_at = expires_at
where active = true;
