-- Sure Health · 14 · run quota refresh checks hourly
-- Keep timed quota resets close to their exact three-month anniversary.
-- Use cron.alter_job rather than modifying cron.job directly.

do $migration$
declare
  refresh_job_id bigint;
begin
  select jobid
    into refresh_job_id
  from cron.job
  where jobname = 'sure-health-care-quota-refresh'
  limit 1;

  if refresh_job_id is null then
    raise exception 'Sure Health quota refresh Cron job was not found';
  end if;

  perform cron.alter_job(
    job_id := refresh_job_id,
    schedule := '5 * * * *'
  );
end;
$migration$;
