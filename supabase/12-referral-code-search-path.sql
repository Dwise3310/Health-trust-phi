-- Sure Health · 12 · fix referral-code generation during signup
-- handle_new_user() runs with search_path limited to public. pgcrypto is installed
-- in extensions, so this function must include that schema explicitly.

create or replace function public.sh_referral_code()
returns text
language plpgsql
set search_path = public, extensions
as $function$
declare
  candidate text;
begin
  loop
    candidate := 'SH-' || upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 6));
    exit when not exists (
      select 1 from public.profiles where referral_code = candidate
    );
  end loop;
  return candidate;
end;
$function$;
