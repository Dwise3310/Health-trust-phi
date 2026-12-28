-- Sure Health · 23 · include the earned amount in mission alerts
-- Mission rows are inserted before the wallet_tx reward row, so derive the
-- reward from the same mission catalogue used by the member dashboard.

create or replace function public.sh_notify_mission_insert()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  reward numeric;
  body_value text;
begin
  reward := case new.mission_id
    when 'profile' then 10
    when 'username' then 5
    when 'deposit' then 15
    when 'product' then 12
    when 'card' then 8
    when 'booking' then 10
    when 'share' then 8
    when 'refer' then 5
    else null
  end;

  body_value := 'You completed "' || new.mission_id || '"' ||
    case
      when reward is null then '.'
      else ' and earned ' || reward || ' Health.'
    end;

  perform public.sh_emit_notification(
    new.user_id,
    'mission.completed',
    new.mission_id,
    'Mission completed',
    body_value
  );
  return new;
end;
$function$;
