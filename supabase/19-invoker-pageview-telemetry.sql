-- Sure Health · 19 · make public page-view telemetry invoker-safe
-- The RPC only records bounded site paths and the caller's own auth.uid().
-- No SELECT policy or SELECT grant is added to site_events.

drop policy if exists "public records path telemetry" on public.site_events;

create policy "public records path telemetry"
on public.site_events
for insert
to anon, authenticated
with check (
  char_length(path) between 1 and 180
  and left(path, 1) = '/'
  and position('?' in path) = 0
  and position('#' in path) = 0
  and user_id is not distinct from (select auth.uid())
);

grant insert (path, user_id)
on table public.site_events
to anon, authenticated;

grant usage on sequence public.site_events_id_seq
to anon, authenticated;

create or replace function public.sh_track_view(p_path text)
returns void
language plpgsql
security invoker
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  clean_path text := left(btrim(coalesce(p_path, '')), 180);
begin
  if clean_path = ''
     or left(clean_path, 1) <> '/'
     or position('?' in clean_path) > 0
     or position('#' in clean_path) > 0 then
    raise exception 'Invalid page path';
  end if;

  insert into public.site_events (path, user_id)
  values (clean_path, (select auth.uid()));
end;
$function$;

revoke all on function public.sh_track_view(text)
from public, anon, authenticated;
grant execute on function public.sh_track_view(text)
to anon, authenticated;
