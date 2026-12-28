-- Sure Health · 15 · narrow referral directory output
-- Referrers may see only referred member name, join date and active tier.
-- Clinical profile fields, contact details, account data and quota fields
-- are deliberately excluded from this directory response.

create or replace function public.sh_referral_members()
returns table (
  referred_id uuid,
  created_at timestamptz,
  name text,
  plan text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    r.referred_id,
    r.created_at,
    coalesce(
      nullif(btrim(p.full_name), ''),
      nullif(btrim(p.username), ''),
      'Member'
    ) as name,
    case
      when s.tier is null then 'No plan yet'
      else 'Sure Health ' || pg_catalog.initcap(s.tier)
    end as plan
  from public.referrals r
  left join public.profiles p on p.id = r.referred_id
  left join lateral (
    select sub.tier
    from public.subscriptions sub
    where sub.user_id = r.referred_id
      and sub.active = true
      and sub.expires_at > pg_catalog.now()
    order by sub.started_at desc
    limit 1
  ) s on true
  where r.referrer_id = (select auth.uid())
  order by r.created_at desc;
$function$;

revoke all on function public.sh_referral_members() from public, anon, authenticated;
grant execute on function public.sh_referral_members() to authenticated;
