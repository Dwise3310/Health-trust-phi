-- Sure Health · 18 · keep public brand RPC column-scoped
-- The public logo function reads only the granted logo_url column.
-- The hospital_brand id constraint already restricts the table to its singleton row.

drop policy if exists "public reads hospital logo" on public.hospital_brand;

create policy "public reads hospital logo"
on public.hospital_brand
for select
to anon, authenticated
using (true);

create or replace function public.sh_public_brand()
returns json
language sql
stable
security invoker
set search_path = pg_catalog, public, pg_temp
as $function$
  select json_build_object('logo_url', logo_url)
  from public.hospital_brand;
$function$;

revoke all on function public.sh_public_brand() from public, anon, authenticated;
grant execute on function public.sh_public_brand() to anon, authenticated;
