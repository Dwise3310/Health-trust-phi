-- Sure Health · 17 · remove unnecessary public definer exposure
-- Public logo reads are authorized through a one-column SELECT policy.
-- Account-number generation receives a fixed trusted search_path.

create policy "public reads hospital logo"
on public.hospital_brand
for select
to anon, authenticated
using (id = 1);

grant select (logo_url)
on table public.hospital_brand
to anon, authenticated;

alter function public.sh_public_brand()
  security invoker;

alter function public.sh_public_brand()
  set search_path = pg_catalog, public, pg_temp;

alter function public.sh_account_number()
  set search_path = pg_catalog, public, extensions, pg_temp;
