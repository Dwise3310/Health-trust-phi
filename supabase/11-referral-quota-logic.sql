-- Sure Health · 11 · referral cashback and Care Quota lifecycle
-- Safe to run on the live project. Does not drop members, balances, plans, or codes.
-- Run once in the Supabase SQL Editor. Re-running is supported.
--
-- Quota cadence: the existing 2 / 3 / 4 tier values are treated as TOTAL quarterly
-- quota cycles, including the initial cycle at purchase. Later cycles occur at
-- 3-month intervals and never refresh at or after plan expiry.
-- Active Care Codes reserve their UNSPENT remaining_percent, not original allocation.

alter table public.subscriptions
  add column if not exists quota_refreshes_used integer not null default 0;

create table if not exists public.referral_payouts (
  id bigserial primary key,
  subscription_id bigint not null unique
    references public.subscriptions(id) on delete cascade,
  referral_id bigint not null
    references public.referrals(id) on delete cascade,
  referrer_id uuid not null
    references public.profiles(id) on delete cascade,
  referred_id uuid not null
    references public.profiles(id) on delete cascade,
  referrer_tier text not null check (referrer_tier in ('base', 'plus', 'prime')),
  referred_tier text not null check (referred_tier in ('base', 'plus', 'prime')),
  percent numeric(5, 2) not null check (percent > 0 and percent <= 15),
  amount numeric(14, 2) not null check (amount > 0),
  wallet_tx_id bigint references public.wallet_tx(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists referral_payouts_referrer_created_idx
  on public.referral_payouts (referrer_id, created_at desc);

alter table public.referral_payouts enable row level security;
revoke all on table public.referral_payouts from public, anon, authenticated;

-- Membership purchase, upgrade and referral cashback are one atomic transaction.
create or replace function public.sh_buy_tier(p_tier text)
returns json
language plpgsql
security definer
set search_path = public
as $fn$
declare
  price numeric;
  months int;
  bal numeric;
  next_bal numeric;
  cur text;
  cur_exp timestamptz;
  cur_rank int;
  new_rank int;
  new_subscription_id bigint;
  reserved_percent numeric := 0;
  v_referral_id bigint;
  v_referrer_id uuid;
  referrer_tier text;
  referral_percent numeric := 0;
  cashback numeric := 0;
  payout_id bigint;
  referrer_balance numeric;
  cashback_tx_id bigint;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;

  perform 1 from public.profiles where id = auth.uid() for update;
  if not found then
    raise exception 'Member profile not found';
  end if;

  if p_tier = 'base' then
    price := 250; months := 6; new_rank := 1;
  elsif p_tier = 'plus' then
    price := 500; months := 9; new_rank := 2;
  elsif p_tier = 'prime' then
    price := 1000; months := 12; new_rank := 3;
  else
    raise exception 'Unknown plan';
  end if;

  update public.subscriptions
    set active = false
    where user_id = auth.uid() and active = true and expires_at <= now();

  select tier, expires_at into cur, cur_exp
  from public.subscriptions
  where user_id = auth.uid() and active = true
  order by expires_at desc
  limit 1
  for update;

  if cur is not null and cur_exp > now() then
    cur_rank := case cur when 'prime' then 3 when 'plus' then 2 else 1 end;
    if new_rank < cur_rank then
      raise exception 'You can only move up while a plan is active. Wait until it ends to pick a lower plan.';
    end if;
    if new_rank = cur_rank then
      raise exception 'That plan is already active.';
    end if;
  end if;

  select health_balance into bal
  from public.wallets
  where user_id = auth.uid()
  for update;

  if bal is null then
    raise exception 'Wallet not found';
  end if;
  if bal < price then
    raise exception 'Not enough Health';
  end if;

  perform 1
  from public.care_codes
  where user_id = auth.uid() and status = 'active'
  for update;

  select coalesce(sum(remaining_percent), 0)
  into reserved_percent
  from public.care_codes
  where user_id = auth.uid() and status = 'active';

  update public.wallets
    set health_balance = health_balance - price
    where user_id = auth.uid()
    returning health_balance into next_bal;

  update public.subscriptions
    set active = false
    where user_id = auth.uid() and active = true;

  insert into public.subscriptions (
    user_id, tier, expires_at, quota_percent, quota_remaining,
    next_refresh_at, quota_refreshes_used, active
  ) values (
    auth.uid(),
    p_tier,
    now() + (months || ' months')::interval,
    100,
    greatest(0, 100 - reserved_percent),
    now() + interval '3 months',
    0,
    true
  )
  returning id into new_subscription_id;

  insert into public.wallet_tx (user_id, amount, kind, note)
  values (
    auth.uid(),
    -price,
    'membership',
    'Paid Sure Health ' || initcap(p_tier) || ' · ' || months || ' months · Care Quota started at '
      || greatest(0, 100 - reserved_percent) || '% after reserving active codes · '
      || to_char(now(), 'DD Mon YYYY HH24:MI')
  );

  select r.id, r.referrer_id
  into v_referral_id, v_referrer_id
  from public.referrals r
  where r.referred_id = auth.uid()
  for update;

  if v_referral_id is not null and v_referrer_id is not null and v_referrer_id <> auth.uid() then
    select tier into referrer_tier
    from public.subscriptions
    where user_id = v_referrer_id
      and active = true
      and expires_at > now()
    order by started_at desc
    limit 1
    for update;

    if referrer_tier is not null then
      referral_percent := case referrer_tier
        when 'base' then case p_tier when 'base' then 3 when 'plus' then 5 when 'prime' then 7 else 0 end
        when 'plus' then case p_tier when 'base' then 5 when 'plus' then 8 when 'prime' then 11 else 0 end
        when 'prime' then case p_tier when 'base' then 7 when 'plus' then 11 when 'prime' then 15 else 0 end
        else 0
      end;
      cashback := round(price * referral_percent / 100, 2);

      if cashback > 0 then
        insert into public.referral_payouts (
          subscription_id, referral_id, referrer_id, referred_id,
          referrer_tier, referred_tier, percent, amount
        ) values (
          new_subscription_id, v_referral_id, v_referrer_id, auth.uid(),
          referrer_tier, p_tier, referral_percent, cashback
        )
        on conflict (subscription_id) do nothing
        returning id into payout_id;

        if payout_id is not null then
          update public.wallets
            set health_balance = health_balance + cashback
            where user_id = v_referrer_id
            returning health_balance into referrer_balance;

          if referrer_balance is null then
            raise exception 'Referrer wallet not found; membership purchase was rolled back';
          end if;

          insert into public.wallet_tx (user_id, amount, kind, note)
          values (
            v_referrer_id,
            cashback,
            'referral_cashback',
            'Referral cashback · Sure Health ' || initcap(p_tier) || ' purchase · '
              || referral_percent || '% of ' || price || ' Health'
          )
          returning id into cashback_tx_id;

          update public.referral_payouts
            set wallet_tx_id = cashback_tx_id
            where id = payout_id;

          update public.referrals
            set percent = referral_percent
            where id = v_referral_id;
        end if;
      end if;
    end if;
  end if;

  return json_build_object(
    'tier', p_tier,
    'paid', price,
    'balance', next_bal,
    'quota', greatest(0, 100 - reserved_percent),
    'reserved_codes', reserved_percent,
    'referral_cashback', cashback
  );
end;
$fn$;

-- Issuance locks the member first, then the plan, so it cannot race a purchase/refresh.
create or replace function public.sh_issue_code(p_percent numeric)
returns text
language plpgsql
security definer
set search_path = public
as $fn$
declare
  left_q numeric;
  sub_id bigint;
  new_code text;
  n int := 0;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  perform 1 from public.profiles where id = auth.uid() for update;
  if not found then
    raise exception 'Member profile not found';
  end if;

  if p_percent is null or p_percent <= 0 or p_percent > 100 then
    raise exception 'Invalid percent';
  end if;

  select id, quota_remaining into sub_id, left_q
  from public.subscriptions
  where user_id = auth.uid() and active = true and expires_at > now()
  order by expires_at desc
  limit 1
  for update;

  if left_q is null then
    raise exception 'Buy a live plan first';
  end if;
  if p_percent > left_q then
    raise exception 'Not enough Care Quota remaining';
  end if;

  loop
    n := n + 1;
    new_code := 'SH-' || upper(substr(md5(random()::text || clock_timestamp()::text || auth.uid()::text || n::text), 1, 6));
    exit when not exists (select 1 from public.care_codes as c where c.code = new_code);
  end loop;

  insert into public.care_codes (user_id, code, allocated_percent, remaining_percent, status)
  values (auth.uid(), new_code, p_percent, p_percent, 'active');

  update public.subscriptions
    set quota_remaining = quota_remaining - p_percent
    where id = sub_id;

  insert into public.wallet_tx (user_id, amount, kind, note)
  values (
    auth.uid(),
    0,
    'care_code',
    'Issued Care Quota code ' || new_code || ' · allocated ' || p_percent || '% · issued '
      || to_char(now(), 'DD Mon YYYY HH24:MI')
  );

  return new_code;
end;
$fn$;

create or replace function public.sh_cancel_code(p_code text)
returns void
language plpgsql
security definer
set search_path = public
as $fn$
declare
  slice numeric;
  needle text := upper(trim(coalesce(p_code, '')));
  sub_id bigint;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  perform 1 from public.profiles where id = auth.uid() for update;
  if not found then
    raise exception 'Member profile not found';
  end if;

  select remaining_percent into slice
  from public.care_codes
  where user_id = auth.uid()
    and upper(code) = needle
    and status = 'active'
  for update;

  if not found or slice is null then
    raise exception 'Code not found or already cancelled';
  end if;

  update public.care_codes
    set status = 'cancelled'
    where user_id = auth.uid() and upper(code) = needle;

  update public.subscriptions
    set quota_remaining = least(100, quota_remaining + slice)
    where id = (
      select id
      from public.subscriptions
      where user_id = auth.uid() and active = true and expires_at > now()
      order by started_at desc
      limit 1
    )
    returning id into sub_id;

  insert into public.wallet_tx (user_id, amount, kind, note)
  values (
    auth.uid(),
    0,
    'care_code',
    'Cancelled Care Quota code ' || needle || case
      when sub_id is null then ' · unused ' || slice || '% released; no live plan to return it to'
      else ' · returned ' || slice || '% to the live membership'
    end
  );
end;
$fn$;

create or replace function public.sh_admin_use_code(p_code text, p_percent numeric, p_note text)
returns json
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  needle text := upper(trim(coalesce(p_code, '')));
  left_q numeric;
  uid uuid;
  em text;
begin
  perform public.sh_admin_require('codes.check');
  if p_percent is null or p_percent <= 0 then
    raise exception 'Enter how much of the code was used';
  end if;

  select user_id into uid
  from public.care_codes
  where upper(code) = needle;

  if uid is null then
    raise exception 'That code is not active';
  end if;

  perform 1 from public.profiles where id = uid for update;
  if not found then
    raise exception 'Member profile not found';
  end if;

  select remaining_percent into left_q
  from public.care_codes
  where user_id = uid and upper(code) = needle and status = 'active'
  for update;

  if not found or left_q is null or left_q <= 0 then
    raise exception 'That code is not active';
  end if;
  if p_percent > left_q then
    raise exception 'Only % percent is left on this code', left_q;
  end if;

  update public.care_codes
    set remaining_percent = remaining_percent - p_percent,
        status = case when remaining_percent - p_percent <= 0 then 'used' else status end
    where user_id = uid and upper(code) = needle;

  em := public.sh_admin_email();
  insert into public.care_code_uses (code, user_id, percent, note, staff_email)
  values (needle, uid, p_percent, nullif(trim(coalesce(p_note, '')), ''), em);

  perform public.sh_admin_audit('code_use', needle || ' used ' || p_percent || '%');
  return public.sh_admin_lookup_code(needle);
end;
$fn$;

create or replace function public.sh_refresh_due_quotas()
returns integer
language plpgsql
security definer
set search_path = public
as $fn$
declare
  member_id uuid;
  sub_row record;
  total_cycles integer;
  used_cycles integer;
  next_refresh timestamptz;
  reserved_percent numeric;
  refreshed_count integer := 0;
begin
  update public.subscriptions
    set active = false
    where active = true and expires_at <= now();

  for member_id in
    select distinct s.user_id
    from public.subscriptions s
    where s.active = true
      and s.expires_at > now()
      and s.next_refresh_at <= now()
    order by s.user_id
  loop
    perform 1 from public.profiles where id = member_id for update;
    if not found then
      update public.subscriptions
        set active = false
        where user_id = member_id and active = true;
      continue;
    end if;

    for sub_row in
      select s.id, s.tier, s.expires_at, s.next_refresh_at, s.quota_refreshes_used
      from public.subscriptions s
      where s.user_id = member_id
        and s.active = true
        and s.expires_at > now()
        and s.next_refresh_at <= now()
      order by s.next_refresh_at
      for update
    loop
      total_cycles := case sub_row.tier
        when 'base' then 2
        when 'plus' then 3
        when 'prime' then 4
        else 1
      end;
      used_cycles := sub_row.quota_refreshes_used;
      next_refresh := sub_row.next_refresh_at;

      while used_cycles < total_cycles - 1
        and next_refresh < sub_row.expires_at
        and next_refresh <= now()
      loop
        perform 1
        from public.care_codes
        where user_id = member_id and status = 'active'
        for update;

        select coalesce(sum(c.remaining_percent), 0)
        into reserved_percent
        from public.care_codes c
        where c.user_id = member_id and c.status = 'active';

        update public.subscriptions
          set quota_percent = 100,
              quota_remaining = greatest(0, 100 - reserved_percent),
              quota_refreshes_used = quota_refreshes_used + 1,
              next_refresh_at = next_refresh_at + interval '3 months'
          where id = sub_row.id
          returning quota_refreshes_used, next_refresh_at
          into used_cycles, next_refresh;

        insert into public.wallet_tx (user_id, amount, kind, note)
        values (
          member_id,
          0,
          'quota_refresh',
          'Care Quota refreshed · ' || initcap(sub_row.tier)
            || ' cycle ' || (used_cycles + 1) || ' of ' || total_cycles
            || ' · active codes reserve ' || reserved_percent || '%'
            || ' · ' || to_char(now(), 'DD Mon YYYY HH24:MI')
        );

        refreshed_count := refreshed_count + 1;
      end loop;
    end loop;
  end loop;

  return refreshed_count;
end;
$fn$;

revoke all on function public.sh_buy_tier(text) from public, anon;
revoke all on function public.sh_issue_code(numeric) from public, anon;
revoke all on function public.sh_cancel_code(text) from public, anon;
revoke all on function public.sh_admin_use_code(text, numeric, text) from public, anon;
revoke all on function public.sh_refresh_due_quotas() from public, anon, authenticated;

grant execute on function public.sh_buy_tier(text) to authenticated;
grant execute on function public.sh_issue_code(numeric) to authenticated;
grant execute on function public.sh_cancel_code(text) to authenticated;
grant execute on function public.sh_admin_use_code(text, numeric, text) to authenticated;
grant execute on function public.sh_refresh_due_quotas() to postgres;

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

select cron.schedule(
  'sure-health-quota-refresh',
  '*/5 * * * *',
  'select public.sh_refresh_due_quotas();'
);
