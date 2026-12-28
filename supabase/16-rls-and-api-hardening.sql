-- Sure Health · 16 · RLS and Data API hardening
-- Least-privilege access for members, public visitors and staff.
-- Existing records are preserved. Sensitive writes remain in validated RPCs.


-- ---------------------------------------------------------------------------
-- 1. Stop broad privileges from being granted to future objects.
-- Existing objects are handled explicitly below.
-- ---------------------------------------------------------------------------

alter default privileges for role supabase_admin in schema public
  revoke all on tables from public, anon, authenticated;
alter default privileges for role supabase_admin in schema public
  revoke all on sequences from public, anon, authenticated;
alter default privileges for role supabase_admin in schema public
  revoke all on functions from public, anon, authenticated;
alter default privileges for role supabase_admin
  revoke execute on functions from public;

alter default privileges for role postgres in schema public
  revoke all on tables from public, anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from public, anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on functions from public, anon, authenticated;
alter default privileges for role postgres
  revoke execute on functions from public;

-- ---------------------------------------------------------------------------
-- 2. Internal catalog and security settings.
-- They are deliberately not readable or writable through the Data API.
-- ---------------------------------------------------------------------------

create table if not exists public.product_catalog (
  sku text primary key,
  name text not null,
  price_health numeric(14, 2) not null check (price_health > 0),
  active boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.product_catalog enable row level security;

insert into public.product_catalog (sku, name, price_health, active) values
  ('MED-001', 'Paracetamol 500mg', 8, true),
  ('MED-002', 'Amoxicillin 500mg', 22, true),
  ('MED-003', 'Ibuprofen 400mg', 10, true),
  ('DEV-001', 'Digital BP monitor', 180, true),
  ('DEV-002', 'Glucometer kit', 95, true),
  ('DEV-003', 'Infrared thermometer', 70, true),
  ('SUR-001', 'Sterile gloves', 4, true),
  ('SUR-002', 'Syringe 5ml', 8, true),
  ('SUR-003', 'IV cannula 20G', 5, true)
on conflict (sku) do update
set name = excluded.name,
    price_health = excluded.price_health,
    active = excluded.active,
    updated_at = now();

create table if not exists public.app_security_settings (
  id smallint primary key check (id = 1),
  test_faucet_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.app_security_settings enable row level security;

insert into public.app_security_settings (id, test_faucet_enabled)
values (1, true)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Enable RLS on the five previously unprotected public tables.
-- The old auth-like tables are retained but are not part of this app's API.
-- ---------------------------------------------------------------------------

alter table public."user" enable row level security;
alter table public.account enable row level security;
alter table public.session enable row level security;
alter table public.verification enable row level security;
alter table public.hospital_updates enable row level security;

-- Remove policies that gave members direct mutation paths.
drop policy if exists "own profile" on public.profiles;
drop policy if exists "update own profile" on public.profiles;
drop policy if exists "referral names" on public.profiles;
drop policy if exists "own wallet" on public.wallets;
drop policy if exists "update own wallet" on public.wallets;

drop policy if exists "own subs" on public.subscriptions;
drop policy if exists "insert own subs" on public.subscriptions;
drop policy if exists "update own subs" on public.subscriptions;
drop policy if exists "referral plans" on public.subscriptions;

drop policy if exists "own codes" on public.care_codes;
drop policy if exists "own tx" on public.wallet_tx;
drop policy if exists "insert own tx" on public.wallet_tx;
drop policy if exists "own appointments" on public.appointments;
drop policy if exists "own cards" on public.appointment_cards;
drop policy if exists "own referrals" on public.referrals;
drop policy if exists "insert own referrals" on public.referrals;
drop policy if exists "own missions" on public.user_missions;
drop policy if exists "own notices" on public.notifications;
drop policy if exists "insert enquiry" on public.enquiries;
drop policy if exists "insert deletion" on public.deletion_requests;

-- Profiles: a member can see their own complete patient file.
-- Referrer access is handled separately by sh_referral_members(), which
-- returns only name, join date and active tier.
create policy "member reads own profile"
on public.profiles for select
to authenticated
using ((select auth.uid()) = id);

create policy "member updates permitted profile fields"
on public.profiles for update
to authenticated
using ((select auth.uid()) = id)
with check ((select auth.uid()) = id);

-- Wallets: balances and account numbers are readable only by the owner.
-- Only bank destination fields may be changed directly by the owner.
create policy "member reads own wallet"
on public.wallets for select
to authenticated
using ((select auth.uid()) = user_id);

create policy "member updates own bank destination"
on public.wallets for update
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

-- Membership and activity tables are read-only to the owning member.
create policy "member reads own subscriptions"
on public.subscriptions for select
to authenticated
using ((select auth.uid()) = user_id);

create policy "member reads own care codes"
on public.care_codes for select
to authenticated
using ((select auth.uid()) = user_id);

create policy "member reads own wallet ledger"
on public.wallet_tx for select
to authenticated
using ((select auth.uid()) = user_id);

create policy "member reads own appointments"
on public.appointments for select
to authenticated
using ((select auth.uid()) = user_id);

create policy "member reads own appointment cards"
on public.appointment_cards for select
to authenticated
using ((select auth.uid()) = user_id);

create policy "participants read own referral"
on public.referrals for select
to authenticated
using (
  (select auth.uid()) = referrer_id
  or (select auth.uid()) = referred_id
);

create policy "member reads own missions"
on public.user_missions for select
to authenticated
using ((select auth.uid()) = user_id);

create policy "member reads own notifications"
on public.notifications for select
to authenticated
using ((select auth.uid()) = user_id);

-- Contact form: public visitors may submit a message, but cannot nominate
-- another user's account as the sender. Signed-in submissions are bound to
-- their own auth.uid(). No client SELECT/UPDATE/DELETE access is granted.
create policy "public may submit contact enquiry"
on public.enquiries for insert
to anon, authenticated
with check (
  char_length(btrim(name)) between 1 and 100
  and char_length(btrim(email)) between 3 and 254
  and email ~* '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
  and char_length(btrim(message)) between 1 and 4000
  and (
    user_id is null
    or (
      (select auth.uid()) is not null
      and user_id = (select auth.uid())
    )
  )
);

-- Published hospital updates are public; drafts/future-dated items are not.
create policy "public reads published hospital updates"
on public.hospital_updates for select
to anon, authenticated
using (published_at <= now());

-- ---------------------------------------------------------------------------
-- 4. Remove all broad table and sequence grants, then grant only what the
-- frontend actually uses. This also removes REFERENCES/TRIGGER/TRUNCATE.
-- ---------------------------------------------------------------------------

revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;

grant select on table
  public.profiles,
  public.wallets,
  public.subscriptions,
  public.care_codes,
  public.wallet_tx,
  public.appointments,
  public.appointment_cards,
  public.referrals,
  public.user_missions,
  public.notifications
to authenticated;

grant update (
  full_name,
  username,
  phone,
  avatar_url,
  date_of_birth,
  gender,
  nationality,
  state_of_origin,
  lga,
  address,
  blood_group,
  genotype,
  next_of_kin_name,
  next_of_kin_phone,
  occupation
) on table public.profiles to authenticated;

grant update (
  bank_name,
  bank_account,
  bank_account_name
) on table public.wallets to authenticated;

grant insert (name, email, message, user_id)
on table public.enquiries to anon, authenticated;

grant select on table public.hospital_updates to anon, authenticated;

-- The public contact form creates enquiry IDs directly; no other client
-- workflow needs sequence access.
grant usage on sequence public.enquiries_id_seq to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Protect username immutability in the database, not in client state.
-- The frontend no longer sends username_locked in its UPDATE request.
-- ---------------------------------------------------------------------------

create or replace function public.sh_enforce_profile_username_lock()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  if old.username is not null
     and new.username is distinct from old.username then
    raise exception 'Username is locked after it is first saved';
  end if;

  new.username_locked :=
    coalesce(old.username_locked, false)
    or new.username is not null;

  return new;
end;
$function$;

revoke all on function public.sh_enforce_profile_username_lock()
from public, anon, authenticated;

drop trigger if exists profiles_enforce_username_lock on public.profiles;
create trigger profiles_enforce_username_lock
before update of username on public.profiles
for each row
execute function public.sh_enforce_profile_username_lock();

-- ---------------------------------------------------------------------------
-- 6. Server-side pricing and payout destination validation.
-- Values supplied by an untrusted browser are not used to calculate charges.
-- ---------------------------------------------------------------------------

create or replace function public.sh_book_visit(
  p_kind text,
  p_minutes integer,
  p_when timestamptz,
  p_note text,
  p_cost numeric
)
returns numeric
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  trusted_price numeric;
  next_bal numeric;
  visit_id bigint;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;

  trusted_price := case
    when p_kind = 'audio' and p_minutes = 25 then 50
    when p_kind = 'audio' and p_minutes = 60 then 110
    when p_kind = 'physical' and p_minutes = 30 then 40
    when p_kind = 'physical' and p_minutes = 60 then 80
    when p_kind = 'physical' and p_minutes = 90 then 110
    else null
  end;

  if trusted_price is null then
    raise exception 'Invalid visit type or duration';
  end if;
  if p_cost is distinct from trusted_price then
    raise exception 'The visit price has changed. Refresh the booking page and try again.';
  end if;
  if p_when is null or p_when <= now() then
    raise exception 'Choose a future appointment time';
  end if;
  if length(coalesce(p_note, '')) > 500 then
    raise exception 'Visit note is too long';
  end if;

  update public.wallets
  set health_balance = health_balance - trusted_price
  where user_id = auth.uid()
    and health_balance >= trusted_price
  returning health_balance into next_bal;

  if next_bal is null then
    raise exception 'Not enough Health';
  end if;

  insert into public.appointments (
    user_id, kind, duration_min, scheduled_at, health_cost, notes, status
  ) values (
    auth.uid(), p_kind, p_minutes, p_when, trusted_price,
    nullif(btrim(coalesce(p_note, '')), ''), 'scheduled'
  )
  returning id into visit_id;

  insert into public.wallet_tx (user_id, amount, kind, note)
  values (
    auth.uid(),
    -trusted_price,
    'appointment',
    case when p_kind = 'audio' then 'In-app audio call' else 'Physical visit' end
      || ' · ' || p_minutes || ' min · '
      || to_char(p_when, 'DD Mon YYYY HH24:MI')
      || ' · ' || trusted_price || ' Health'
  );

  insert into public.desk_requests (
    kind, ref_id, user_id, title, detail, amount, status
  ) values (
    'visit',
    'visit-' || visit_id,
    auth.uid(),
    case when p_kind = 'audio' then 'Audio call' else 'Physical visit' end,
    p_minutes || ' min · ' || to_char(p_when, 'DD Mon YYYY HH24:MI')
      || coalesce(' · ' || nullif(btrim(p_note), ''), ''),
    trusted_price,
    'open'
  );

  return next_bal;
end;
$function$;

create or replace function public.sh_place_order(
  p_name text,
  p_sku text,
  p_amount numeric,
  p_method text,
  p_phone text,
  p_state text,
  p_address text,
  p_landmark text,
  p_note text
)
returns numeric
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  trusted_name text;
  trusted_price numeric;
  next_bal numeric;
  tx_id bigint;
  method text := p_method;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  if method not in ('delivery', 'pickup') or method is null then
    raise exception 'Choose pickup or delivery';
  end if;
  if method = 'delivery' and length(btrim(coalesce(p_address, ''))) < 5 then
    raise exception 'Delivery needs a street address';
  end if;
  if length(coalesce(p_phone, '')) > 40
     or length(coalesce(p_state, '')) > 100
     or length(coalesce(p_address, '')) > 500
     or length(coalesce(p_landmark, '')) > 250
     or length(coalesce(p_note, '')) > 500 then
    raise exception 'Order details are too long';
  end if;

  select c.name, c.price_health
  into trusted_name, trusted_price
  from public.product_catalog c
  where c.sku = btrim(coalesce(p_sku, ''))
    and c.active = true
  for share;

  if trusted_price is null then
    raise exception 'That product is unavailable';
  end if;

  if p_amount is null or p_amount <> trusted_price then
    raise exception 'The product price has changed. Refresh the catalogue and try again.';
  end if;

  update public.wallets
  set health_balance = health_balance - trusted_price
  where user_id = auth.uid()
    and health_balance >= trusted_price
  returning health_balance into next_bal;

  if next_bal is null then
    raise exception 'Not enough Health';
  end if;

  insert into public.wallet_tx (user_id, amount, kind, note)
  values (
    auth.uid(),
    -trusted_price,
    'product',
    trusted_name || ' · ' || method || ' · ' || trusted_price
      || ' Health · ' || to_char(now(), 'DD Mon YYYY HH24:MI')
  )
  returning id into tx_id;

  insert into public.desk_requests (
    kind, ref_id, user_id, title, detail, amount, status,
    fulfill, ship_phone, ship_state, ship_address, ship_landmark, member_status
  ) values (
    'pharmacy',
    'tx-' || tx_id,
    auth.uid(),
    trusted_name,
    'SKU ' || btrim(p_sku) || ' · ' || method
      || coalesce(' · ' || nullif(btrim(p_note), ''), ''),
    trusted_price,
    'open',
    method,
    nullif(btrim(coalesce(p_phone, '')), ''),
    nullif(btrim(coalesce(p_state, '')), ''),
    nullif(btrim(coalesce(p_address, '')), ''),
    nullif(btrim(coalesce(p_landmark, '')), ''),
    'paid'
  );

  return next_bal;
end;
$function$;

create or replace function public.sh_request_withdraw(
  p_amount numeric,
  p_note text
)
returns numeric
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  bank_name_value text;
  bank_account_value text;
  bank_account_name_value text;
  next_bal numeric;
  tx_id bigint;
  destination_detail text;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Invalid amount';
  end if;

  select w.bank_name, w.bank_account, w.bank_account_name
  into bank_name_value, bank_account_value, bank_account_name_value
  from public.wallets w
  where w.user_id = auth.uid()
  for update;

  if not found then
    raise exception 'Wallet not found';
  end if;
  if nullif(btrim(bank_name_value), '') is null
     or nullif(btrim(bank_account_name_value), '') is null
     or bank_account_value is null
     or bank_account_value !~ '^[0-9]{10}
    raise exception 'Save valid bank details before requesting a withdrawal';
  end if;

  update public.wallets
  set health_balance = health_balance - p_amount
  where user_id = auth.uid()
    and health_balance >= p_amount
  returning health_balance into next_bal;

  if next_bal is null then
    raise exception 'Not enough Health';
  end if;

  destination_detail :=
    'Bank: ' || btrim(bank_name_value) || E'\n'
    || 'Account name: ' || btrim(bank_account_name_value) || E'\n'
    || 'Account number: ' || bank_account_value;

  insert into public.wallet_tx (user_id, amount, kind, note)
  values (
    auth.uid(),
    -p_amount,
    'withdraw_request',
    'Withdrawal request · ' || btrim(bank_name_value)
      || ' · account ending ' || right(bank_account_value, 4)
      || ' · ' || p_amount || ' Health'
  )
  returning id into tx_id;

  insert into public.desk_requests (
    kind, ref_id, user_id, title, detail, amount, status
  ) values (
    'withdraw',
    'tx-' || tx_id,
    auth.uid(),
    'Withdrawal',
    destination_detail,
    p_amount,
    'open'
  );

  return next_bal;
end;
$function$;

-- The public test-mode UI flag is not an authorization boundary. The database
-- setting below is the actual switch used by the SECURITY DEFINER RPC.
create or replace function public.sh_test_credit(p_amount numeric)
returns numeric
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  next_bal numeric;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  if not exists (
    select 1
    from public.app_security_settings s
    where s.id = 1 and s.test_faucet_enabled = true
  ) then
    raise exception 'Test credits are disabled';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 1000 then
    raise exception 'Invalid amount';
  end if;

  update public.wallets
  set health_balance = health_balance + p_amount
  where user_id = auth.uid()
  returning health_balance into next_bal;

  if next_bal is null then
    raise exception 'Wallet not found';
  end if;

  insert into public.wallet_tx (user_id, amount, kind, note)
  values (auth.uid(), p_amount, 'test_credit', 'Desk test credit');

  return next_bal;
end;
$function$;

create or replace function public.sh_buy_card(p_type text)
returns numeric
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  cost numeric;
  next_bal numeric;
  card_id bigint;
  issued text;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  if p_type is null or p_type not in ('normal', 'vip') then
    raise exception 'Unknown appointment card type';
  end if;

  cost := case when p_type = 'vip' then 90 else 50 end;

  update public.wallets
  set health_balance = health_balance - cost
  where user_id = auth.uid()
    and health_balance >= cost
  returning health_balance into next_bal;

  if next_bal is null then
    raise exception 'Not enough Health';
  end if;

  loop
    issued := 'SC-' || upper(substr(encode(extensions.gen_random_bytes(4), 'hex'), 1, 6));
    exit when not exists (
      select 1 from public.appointment_cards c where c.public_code = issued
    );
  end loop;

  insert into public.appointment_cards (user_id, card_type, health_cost, status, public_code)
  values (auth.uid(), p_type, cost, 'active', issued)
  returning id into card_id;

  insert into public.wallet_tx (user_id, amount, kind, note)
  values (
    auth.uid(),
    -cost,
    'card',
    initcap(p_type) || ' card ' || issued || ' · ' || cost
      || ' Health · ' || to_char(now(), 'DD Mon YYYY HH24:MI')
  );

  insert into public.desk_requests (
    kind, ref_id, user_id, title, detail, amount, status, member_status
  ) values (
    'card',
    'card-' || card_id,
    auth.uid(),
    initcap(p_type) || ' appointment card',
    issued || ' · ' || cost || ' Health',
    cost,
    'open',
    'active'
  );

  return next_bal;
end;
$function$;

CREATE OR REPLACE FUNCTION public.sh_my_board()
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
                                                                                                                                declare
                                                                                                                                  uid uuid := auth.uid();
                                                                                                                                    em text;
                                                                                                                                    begin
                                                                                                                                      if uid is null then
                                                                                                                                          raise exception 'Not signed in';
                                                                                                                                            end if;
                                                                                                                                              select email into em from auth.users where id = uid;
                                                                                                                                                return json_build_object(
                                                                                                                                                    'withdrawals', coalesce((
                                                                                                                                                          select json_agg(json_build_object(
                                                                                                                                                                  'id', d.id, 'amount', d.amount, 'status', d.status, 'detail', d.detail, 'at', d.created_at
                                                                                                                                                                        ) order by d.created_at desc)
                                                                                                                                                                              from public.desk_requests d
                                                                                                                                                                                    where d.user_id = uid and d.kind = 'withdraw'
                                                                                                                                                                                        ), '[]'::json),
                                                                                                                                                                                            'orders', coalesce((
                                                                                                                                                                                                  select json_agg(json_build_object(
                                                                                                                                                                                                          'id', d.id, 'title', d.title, 'amount', d.amount,
                                                                                                                                                                                                                  'fulfill', d.fulfill, 'status', coalesce(d.member_status, d.status),
                                                                                                                                                                                                                          'carrier', d.carrier, 'tracking', d.tracking_ref,
                                                                                                                                                                                                                                  'address', d.ship_address, 'at', d.created_at
                                                                                                                                                                                                                                        ) order by d.created_at desc)
                                                                                                                                                                                                                                              from public.desk_requests d
                                                                                                                                                                                                                                                    where d.user_id = uid and d.kind = 'pharmacy'
                                                                                                                                                                                                                                                        ), '[]'::json),
                                                                                                                                                                                                                                                            'cards', coalesce((
                                                                                                                                                                                                                                                                  select json_agg(json_build_object(
                                                                                                                                                                                                                                                                          'id', c.id, 'code', c.public_code, 'type', c.card_type,
                                                                                                                                                                                                                                                                                  'cost', c.health_cost, 'status', c.status, 'at', c.created_at
                                                                                                                                                                                                                                                                                        ) order by c.created_at desc)
                                                                                                                                                                                                                                                                                              from public.appointment_cards c
                                                                                                                                                                                                                                                                                                    where c.user_id = uid
                                                                                                                                                                                                                                                                                                        ), '[]'::json),
                                                                                                                                                                                                                                                                                                            'enquiries', coalesce((
                                                                                                                                                                                                                                                                                                                  select json_agg(json_build_object(
                                                                                                                                                                                                                                                                                                                          'id', d.id, 'title', d.title, 'detail', d.detail,
                                                                                                                                                                                                                                                                                                                                  'status', d.status, 'reply', d.reply, 'at', d.created_at
                                                                                                                                                                                                                                                                                                                                        ) order by d.created_at desc)
                                                                                                                                                                                                                                                                                                                                              from public.desk_requests d
                                                                                                                                                                                                                                                                                                                                                    where d.kind = 'enquiry'
                                                                                                                                                                                                                                                                                                                                                            and (
                d.user_id = uid
                or left(lower(d.detail), length(em) + 1) = lower(em) || E'\n'
              )
                                                                                                                                                                                                                                                                                                                                                                ), '[]'::json),
                                                                                                                                                                                                                                                                                                                                                                    'notices', coalesce((
                                                                                                                                                                                                                                                                                                                                                                          select json_agg(json_build_object(
                                                                                                                                                                                                                                                                                                                                                                                  'id', n.id, 'title', n.title, 'body', n.body, 'at', n.created_at
                                                                                                                                                                                                                                                                                                                                                                                        ) order by n.created_at desc)
                                                                                                                                                                                                                                                                                                                                                                                              from public.notifications n
                                                                                                                                                                                                                                                                                                                                                                                                    where n.user_id = uid
                                                                                                                                                                                                                                                                                                                                                                                                        ), '[]'::json)
                                                                                                                                                                                                                                                                                                                                                                                                          );
                                                                                                                                                                                                                                                                                                                                                                                                          end;
                                                                                                                                                                                                                                                                                                                                                                                                          $function$
;

-- ---------------------------------------------------------------------------
-- 7. Lock down exposed schemas and remove unsafe direct function execution.
-- Extensions and GraphQL are not used by this frontend. Supabase-managed
-- Auth/Storage/Realtime objects are left under their platform permissions.
-- ---------------------------------------------------------------------------

revoke all on all tables in schema public
from public, anon, authenticated;

revoke all on all sequences in schema public
from public, anon, authenticated;

revoke all on all functions in schema public
from public, anon, authenticated;

revoke all on all functions in schema extensions
from public, anon, authenticated;

revoke all on all tables in schema extensions
from public, anon, authenticated;

revoke usage on schema extensions
from public, anon, authenticated;

revoke all on all functions in schema graphql_public
from public, anon, authenticated;

revoke all on all tables in schema graphql_public
from public, anon, authenticated;

revoke usage on schema graphql, graphql_public
from public, anon, authenticated;

-- Only the email enquiry form requires a client-side sequence.
grant usage on sequence public.enquiries_id_seq to anon, authenticated;

-- Public and authenticated read-only application surfaces.
grant select on table
  public.profiles,
  public.wallets,
  public.subscriptions,
  public.care_codes,
  public.wallet_tx,
  public.appointments,
  public.appointment_cards,
  public.referrals,
  public.user_missions,
  public.notifications
to authenticated;

grant select on table public.hospital_updates to anon, authenticated;

-- Column-level updates. No client can alter role, referral ownership,
-- username lock, wallet balance, wallet account number or subscription data.
grant update (
  full_name,
  username,
  phone,
  avatar_url,
  date_of_birth,
  gender,
  nationality,
  state_of_origin,
  lga,
  address,
  blood_group,
  genotype,
  next_of_kin_name,
  next_of_kin_phone,
  occupation
) on table public.profiles to authenticated;

grant update (
  bank_name,
  bank_account,
  bank_account_name
) on table public.wallets to authenticated;

grant insert (name, email, message, user_id)
on table public.enquiries to anon, authenticated;

-- RPC allowlist: ordinary member operations.
grant execute on function public.sh_track_view(text) to anon, authenticated;
grant execute on function public.sh_public_brand() to anon, authenticated;
grant execute on function public.sh_touch_member() to authenticated;
grant execute on function public.sh_my_board() to authenticated;
grant execute on function public.sh_referral_members() to authenticated;
grant execute on function public.sh_buy_tier(text) to authenticated;
grant execute on function public.sh_issue_code(numeric) to authenticated;
grant execute on function public.sh_cancel_code(text) to authenticated;
grant execute on function public.sh_test_credit(numeric) to authenticated;
grant execute on function public.sh_request_withdraw(numeric, text) to authenticated;
grant execute on function public.sh_buy_card(text) to authenticated;
grant execute on function public.sh_book_visit(text, integer, timestamptz, text, numeric) to authenticated;
grant execute on function public.sh_place_order(text, text, numeric, text, text, text, text, text, text) to authenticated;
grant execute on function public.sh_claim_mission(text) to authenticated;

-- sh_admin_can is also evaluated by the storage branding policies.
grant execute on function public.sh_admin_can(text) to authenticated;

-- Staff RPCs: each function performs its own staff permission and/or
-- authenticator verification checks before returning or mutating data.
grant execute on function public.sh_admin_status() to authenticated;
grant execute on function public.sh_admin_lock() to authenticated;
grant execute on function public.sh_admin_enroll_totp() to authenticated;
grant execute on function public.sh_admin_confirm_totp(text) to authenticated;
grant execute on function public.sh_admin_verify_totp(text) to authenticated;
grant execute on function public.sh_admin_analytics(date, date) to authenticated;
grant execute on function public.sh_admin_queue(text, text) to authenticated;
grant execute on function public.sh_admin_act(bigint, text, text) to authenticated;
grant execute on function public.sh_admin_lookup_code(text) to authenticated;
grant execute on function public.sh_admin_use_code(text, numeric, text) to authenticated;
grant execute on function public.sh_admin_code_uses(text) to authenticated;
grant execute on function public.sh_admin_patients(text) to authenticated;
grant execute on function public.sh_admin_patient(uuid) to authenticated;
grant execute on function public.sh_admin_roles() to authenticated;
grant execute on function public.sh_admin_create_role(text) to authenticated;
grant execute on function public.sh_admin_set_permission(bigint, text, boolean) to authenticated;
grant execute on function public.sh_admin_invite(text, bigint) to authenticated;
grant execute on function public.sh_admin_set_staff(uuid, boolean) to authenticated;
grant execute on function public.sh_admin_reset_totp(uuid) to authenticated;
grant execute on function public.sh_admin_audit_list() to authenticated;
grant execute on function public.sh_admin_set_logo(text) to authenticated;
grant execute on function public.sh_admin_add_record(uuid, text, text) to authenticated;
grant execute on function public.sh_admin_drop_staff(text) to authenticated;
grant execute on function public.sh_admin_fulfill(bigint, text, text, text) to authenticated;
grant execute on function public.sh_admin_lookup_card(text) to authenticated;
grant execute on function public.sh_admin_records(uuid) to authenticated;
grant execute on function public.sh_admin_provision(text, text, bigint) to authenticated;
grant execute on function public.sh_admin_staff_sheet(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Storage policies: explicit roles and matching USING/WITH CHECK rules.
-- Public bucket reads remain public; writes require a signed-in owner/staff.
-- ---------------------------------------------------------------------------

drop policy if exists "avatar public read" on storage.objects;
drop policy if exists "avatar own write" on storage.objects;
drop policy if exists "avatar own update" on storage.objects;
drop policy if exists "branding public read" on storage.objects;
drop policy if exists "branding staff write" on storage.objects;
drop policy if exists "branding staff update" on storage.objects;

create policy "avatar public read"
on storage.objects for select
to anon, authenticated
using (bucket_id = 'avatars');

create policy "avatar own write"
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'avatars'
  and (select auth.uid())::text = (storage.foldername(name))[1]
);

create policy "avatar own update"
on storage.objects for update
to authenticated
using (
  bucket_id = 'avatars'
  and (select auth.uid())::text = (storage.foldername(name))[1]
)
with check (
  bucket_id = 'avatars'
  and (select auth.uid())::text = (storage.foldername(name))[1]
);

create policy "branding public read"
on storage.objects for select
to anon, authenticated
using (bucket_id = 'branding');

create policy "branding staff write"
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'branding'
  and public.sh_admin_can('branding.manage')
);

create policy "branding staff update"
on storage.objects for update
to authenticated
using (
  bucket_id = 'branding'
  and public.sh_admin_can('branding.manage')
)
with check (
  bucket_id = 'branding'
  and public.sh_admin_can('branding.manage')
);

-- ---------------------------------------------------------------------------
-- 9. Pin every existing SECURITY DEFINER function to trusted schemas.
-- pg_temp is deliberately last. The referral directory function has an empty
-- search_path and fully qualified references by design.
-- ---------------------------------------------------------------------------

do $block$
declare
  fn record;
begin
  for fn in
    select p.oid::regprocedure as signature
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef = true
      and p.proname <> 'sh_referral_members'
  loop
    execute pg_catalog.format(
      'alter function %s set search_path = pg_catalog, public, extensions, pg_temp',
      fn.signature
    );
  end loop;
end;
$block$;

alter function public.sh_referral_members() set search_path = '';
 then
    raise exception 'Save valid bank details before requesting a withdrawal';
  end if;

  update public.wallets
  set health_balance = health_balance - p_amount
  where user_id = auth.uid()
    and health_balance >= p_amount
  returning health_balance into next_bal;

  if next_bal is null then
    raise exception 'Not enough Health';
  end if;

  destination_detail :=
    'Bank: ' || btrim(bank_name_value) || E'\n'
    || 'Account name: ' || btrim(bank_account_name_value) || E'\n'
    || 'Account number: ' || bank_account_value;

  insert into public.wallet_tx (user_id, amount, kind, note)
  values (
    auth.uid(),
    -p_amount,
    'withdraw_request',
    'Withdrawal request · ' || btrim(bank_name_value)
      || ' · account ending ' || right(bank_account_value, 4)
      || ' · ' || p_amount || ' Health'
  )
  returning id into tx_id;

  insert into public.desk_requests (
    kind, ref_id, user_id, title, detail, amount, status
  ) values (
    'withdraw',
    'tx-' || tx_id,
    auth.uid(),
    'Withdrawal',
    destination_detail,
    p_amount,
    'open'
  );

  return next_bal;
end;
$function$;

-- The public test-mode UI flag is not an authorization boundary. The database
-- setting below is the actual switch used by the SECURITY DEFINER RPC.
create or replace function public.sh_test_credit(p_amount numeric)
returns numeric
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  next_bal numeric;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  if not exists (
    select 1
    from public.app_security_settings s
    where s.id = 1 and s.test_faucet_enabled = true
  ) then
    raise exception 'Test credits are disabled';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 1000 then
    raise exception 'Invalid amount';
  end if;

  update public.wallets
  set health_balance = health_balance + p_amount
  where user_id = auth.uid()
  returning health_balance into next_bal;

  if next_bal is null then
    raise exception 'Wallet not found';
  end if;

  insert into public.wallet_tx (user_id, amount, kind, note)
  values (auth.uid(), p_amount, 'test_credit', 'Desk test credit');

  return next_bal;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 7. Lock down exposed schemas and remove unsafe direct function execution.
-- Extensions and GraphQL are not used by this frontend. Supabase-managed
-- Auth/Storage/Realtime objects are left under their platform permissions.
-- ---------------------------------------------------------------------------

revoke all on all tables in schema public
from public, anon, authenticated;

revoke all on all sequences in schema public
from public, anon, authenticated;

revoke all on all functions in schema public
from public, anon, authenticated;

revoke all on all functions in schema extensions
from public, anon, authenticated;

revoke all on all tables in schema extensions
from public, anon, authenticated;

revoke usage on schema extensions
from public, anon, authenticated;

revoke all on all functions in schema graphql_public
from public, anon, authenticated;

revoke all on all tables in schema graphql_public
from public, anon, authenticated;

revoke usage on schema graphql, graphql_public
from public, anon, authenticated;

-- Only the email enquiry form requires a client-side sequence.
grant usage on sequence public.enquiries_id_seq to anon, authenticated;

-- Public and authenticated read-only application surfaces.
grant select on table
  public.profiles,
  public.wallets,
  public.subscriptions,
  public.care_codes,
  public.wallet_tx,
  public.appointments,
  public.appointment_cards,
  public.referrals,
  public.user_missions,
  public.notifications
to authenticated;

grant select on table public.hospital_updates to anon, authenticated;

-- Column-level updates. No client can alter role, referral ownership,
-- username lock, wallet balance, wallet account number or subscription data.
grant update (
  full_name,
  username,
  phone,
  avatar_url,
  date_of_birth,
  gender,
  nationality,
  state_of_origin,
  lga,
  address,
  blood_group,
  genotype,
  next_of_kin_name,
  next_of_kin_phone,
  occupation
) on table public.profiles to authenticated;

grant update (
  bank_name,
  bank_account,
  bank_account_name
) on table public.wallets to authenticated;

grant insert (name, email, message, user_id)
on table public.enquiries to anon, authenticated;

-- RPC allowlist: ordinary member operations.
grant execute on function public.sh_track_view(text) to anon, authenticated;
grant execute on function public.sh_public_brand() to anon, authenticated;
grant execute on function public.sh_touch_member() to authenticated;
grant execute on function public.sh_my_board() to authenticated;
grant execute on function public.sh_referral_members() to authenticated;
grant execute on function public.sh_buy_tier(text) to authenticated;
grant execute on function public.sh_issue_code(numeric) to authenticated;
grant execute on function public.sh_cancel_code(text) to authenticated;
grant execute on function public.sh_test_credit(numeric) to authenticated;
grant execute on function public.sh_request_withdraw(numeric, text) to authenticated;
grant execute on function public.sh_buy_card(text) to authenticated;
grant execute on function public.sh_book_visit(text, integer, timestamptz, text, numeric) to authenticated;
grant execute on function public.sh_place_order(text, text, numeric, text, text, text, text, text, text) to authenticated;
grant execute on function public.sh_claim_mission(text) to authenticated;

-- sh_admin_can is also evaluated by the storage branding policies.
grant execute on function public.sh_admin_can(text) to authenticated;

-- Staff RPCs: each function performs its own staff permission and/or
-- authenticator verification checks before returning or mutating data.
grant execute on function public.sh_admin_status() to authenticated;
grant execute on function public.sh_admin_lock() to authenticated;
grant execute on function public.sh_admin_enroll_totp() to authenticated;
grant execute on function public.sh_admin_confirm_totp(text) to authenticated;
grant execute on function public.sh_admin_verify_totp(text) to authenticated;
grant execute on function public.sh_admin_analytics(date, date) to authenticated;
grant execute on function public.sh_admin_queue(text, text) to authenticated;
grant execute on function public.sh_admin_act(bigint, text, text) to authenticated;
grant execute on function public.sh_admin_lookup_code(text) to authenticated;
grant execute on function public.sh_admin_use_code(text, numeric, text) to authenticated;
grant execute on function public.sh_admin_code_uses(text) to authenticated;
grant execute on function public.sh_admin_patients(text) to authenticated;
grant execute on function public.sh_admin_patient(uuid) to authenticated;
grant execute on function public.sh_admin_roles() to authenticated;
grant execute on function public.sh_admin_create_role(text) to authenticated;
grant execute on function public.sh_admin_set_permission(bigint, text, boolean) to authenticated;
grant execute on function public.sh_admin_invite(text, bigint) to authenticated;
grant execute on function public.sh_admin_set_staff(uuid, boolean) to authenticated;
grant execute on function public.sh_admin_reset_totp(uuid) to authenticated;
grant execute on function public.sh_admin_audit_list() to authenticated;
grant execute on function public.sh_admin_set_logo(text) to authenticated;
grant execute on function public.sh_admin_add_record(uuid, text, text) to authenticated;
grant execute on function public.sh_admin_drop_staff(text) to authenticated;
grant execute on function public.sh_admin_fulfill(bigint, text, text, text) to authenticated;
grant execute on function public.sh_admin_lookup_card(text) to authenticated;
grant execute on function public.sh_admin_records(uuid) to authenticated;
grant execute on function public.sh_admin_provision(text, text, bigint) to authenticated;
grant execute on function public.sh_admin_staff_sheet(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Storage policies: explicit roles and matching USING/WITH CHECK rules.
-- Public bucket reads remain public; writes require a signed-in owner/staff.
-- ---------------------------------------------------------------------------

drop policy if exists "avatar public read" on storage.objects;
drop policy if exists "avatar own write" on storage.objects;
drop policy if exists "avatar own update" on storage.objects;
drop policy if exists "branding public read" on storage.objects;
drop policy if exists "branding staff write" on storage.objects;
drop policy if exists "branding staff update" on storage.objects;

create policy "avatar public read"
on storage.objects for select
to anon, authenticated
using (bucket_id = 'avatars');

create policy "avatar own write"
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'avatars'
  and (select auth.uid())::text = (storage.foldername(name))[1]
);

create policy "avatar own update"
on storage.objects for update
to authenticated
using (
  bucket_id = 'avatars'
  and (select auth.uid())::text = (storage.foldername(name))[1]
)
with check (
  bucket_id = 'avatars'
  and (select auth.uid())::text = (storage.foldername(name))[1]
);

create policy "branding public read"
on storage.objects for select
to anon, authenticated
using (bucket_id = 'branding');

create policy "branding staff write"
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'branding'
  and public.sh_admin_can('branding.manage')
);

create policy "branding staff update"
on storage.objects for update
to authenticated
using (
  bucket_id = 'branding'
  and public.sh_admin_can('branding.manage')
)
with check (
  bucket_id = 'branding'
  and public.sh_admin_can('branding.manage')
);

-- ---------------------------------------------------------------------------
-- 9. Pin every existing SECURITY DEFINER function to trusted schemas.
-- pg_temp is deliberately last. The referral directory function has an empty
-- search_path and fully qualified references by design.
-- ---------------------------------------------------------------------------

do $block$
declare
  fn record;
begin
  for fn in
    select p.oid::regprocedure as signature
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef = true
      and p.proname <> 'sh_referral_members'
  loop
    execute pg_catalog.format(
      'alter function %s set search_path = pg_catalog, public, extensions, pg_temp',
      fn.signature
    );
  end loop;
end;
$block$;

alter function public.sh_referral_members() set search_path = '';
