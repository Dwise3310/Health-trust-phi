-- Sure Health · 31 · transaction references, admin history, staff role controls and upload formats
-- Adds references without changing existing primary keys or wallet ledger meaning.

-- ---------------------------------------------------------------------------
-- 1. Stable, human-readable references
-- ---------------------------------------------------------------------------

alter table public.desk_requests add column if not exists public_reference text;
alter table public.appointments add column if not exists public_reference text;
alter table public.wallet_tx add column if not exists public_reference text;

create or replace function public.sh_new_record_reference(p_prefix text, p_at timestamptz default now())
returns text
language sql
volatile
set search_path = pg_catalog, public, extensions, pg_temp
as $fn$
  select upper(p_prefix) || '-' ||
         to_char(coalesce(p_at, now()), 'YYMMDD') || '-' ||
         upper(substr(encode(extensions.gen_random_bytes(5), 'hex'), 1, 10));
$fn$;

revoke all on function public.sh_new_record_reference(text, timestamptz) from public, anon, authenticated;

update public.desk_requests d
set public_reference = public.sh_new_record_reference('SHW', d.created_at)
where d.kind = 'withdraw' and d.public_reference is null;

update public.wallet_tx w
set public_reference = d.public_reference
from public.desk_requests d
where d.kind = 'withdraw'
  and d.ref_id ~ '^tx-[0-9]+$'
  and w.id = substring(d.ref_id from 4)::bigint
  and w.public_reference is null;

update public.appointments a
set public_reference = public.sh_new_record_reference('SHV', a.created_at)
where a.public_reference is null;

update public.desk_requests d
set public_reference = a.public_reference
from public.appointments a
where d.kind = 'visit'
  and d.ref_id = 'visit-' || a.id::text
  and d.public_reference is null;

update public.wallet_tx w
set public_reference = public.sh_new_record_reference('SHD', w.created_at)
where w.amount > 0
  and w.kind in ('deposit','wallet_deposit','bank_deposit','monnify_deposit','paystack_deposit','flutterwave_deposit','test_credit')
  and w.public_reference is null;

create unique index if not exists desk_requests_public_reference_uidx
  on public.desk_requests(public_reference) where public_reference is not null;
create unique index if not exists appointments_public_reference_uidx
  on public.appointments(public_reference) where public_reference is not null;
create unique index if not exists wallet_tx_deposit_reference_uidx
  on public.wallet_tx(public_reference)
  where public_reference is not null
    and kind in ('deposit','wallet_deposit','bank_deposit','monnify_deposit','paystack_deposit','flutterwave_deposit','test_credit');

create or replace function public.sh_assign_appointment_reference()
returns trigger
language plpgsql
set search_path = pg_catalog, public, extensions, pg_temp
as $fn$
begin
  if new.public_reference is null then
    new.public_reference := public.sh_new_record_reference('SHV', coalesce(new.created_at, now()));
  end if;
  return new;
end;
$fn$;

create or replace function public.sh_assign_deposit_reference()
returns trigger
language plpgsql
set search_path = pg_catalog, public, extensions, pg_temp
as $fn$
begin
  if new.public_reference is null
     and new.amount > 0
     and new.kind in ('deposit','wallet_deposit','bank_deposit','monnify_deposit','paystack_deposit','flutterwave_deposit','test_credit') then
    new.public_reference := public.sh_new_record_reference('SHD', coalesce(new.created_at, now()));
  end if;
  return new;
end;
$fn$;

drop trigger if exists sh_appointment_reference_before_insert on public.appointments;
create trigger sh_appointment_reference_before_insert
before insert on public.appointments
for each row execute function public.sh_assign_appointment_reference();

drop trigger if exists sh_wallet_tx_deposit_reference_before_insert on public.wallet_tx;
create trigger sh_wallet_tx_deposit_reference_before_insert
before insert on public.wallet_tx
for each row execute function public.sh_assign_deposit_reference();

-- ---------------------------------------------------------------------------
-- 2. New withdrawal references for future requests and linked refunds
-- ---------------------------------------------------------------------------

create or replace function public.sh_request_withdraw(p_amount numeric, p_note text)
returns numeric
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $fn$
declare
  bank_name_value text;
  bank_account_value text;
  bank_account_name_value text;
  next_bal numeric;
  tx_id bigint;
  destination_detail text;
  withdrawal_reference text;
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
     or length(bank_account_value) <> 10
     or bank_account_value ~ '[^0-9]' then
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

  withdrawal_reference := public.sh_new_record_reference('SHW', now());
  destination_detail :=
    'Bank: ' || btrim(bank_name_value) || E'\n'
    || 'Account name: ' || btrim(bank_account_name_value) || E'\n'
    || 'Account number: ' || bank_account_value;

  insert into public.wallet_tx (user_id, amount, kind, note, public_reference)
  values (
    auth.uid(),
    -p_amount,
    'withdraw_request',
    'Withdrawal request · ' || btrim(bank_name_value)
      || ' · account ending ' || right(bank_account_value, 4)
      || ' · ' || p_amount || ' Health',
    withdrawal_reference
  )
  returning id into tx_id;

  insert into public.desk_requests (
    kind, ref_id, user_id, title, detail, amount, status, public_reference
  ) values (
    'withdraw',
    'tx-' || tx_id,
    auth.uid(),
    'Withdrawal',
    destination_detail,
    p_amount,
    'open',
    withdrawal_reference
  );

  return next_bal;
end;
$fn$;

-- Keep the withdrawal ID on both the original debit and the refund ledger row.
create or replace function public.sh_admin_act(p_id bigint, p_status text, p_reply text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $fn$
declare
  row public.desk_requests%rowtype;
  need text;
  em text;
  note text;
begin
  select * into row from public.desk_requests where id = p_id;
  if row.id is null then
    raise exception 'That item is gone';
  end if;

  need := case row.kind
    when 'withdraw' then 'withdrawals.manage'
    when 'visit' then 'visits.manage'
    when 'pharmacy' then 'pharmacy.manage'
    when 'card' then 'cards.manage'
    when 'enquiry' then 'enquiries.reply'
    when 'deletion' then 'deletions.manage'
    else null
  end;
  perform public.sh_admin_require(need);

  if p_status not in ('open','confirmed','preparing','ready','done','rejected','replied') then
    raise exception 'Unknown status';
  end if;

  if row.kind = 'withdraw' and p_status = 'rejected' and row.status = 'open' then
    update public.wallets
      set health_balance = health_balance + coalesce(row.amount, 0)
      where user_id = row.user_id;

    insert into public.wallet_tx (user_id, amount, kind, note, public_reference)
    values (
      row.user_id,
      coalesce(row.amount, 0),
      'withdraw_reject',
      'Withdrawal rejected and returned · ' || to_char(now(), 'DD Mon YYYY HH24:MI'),
      row.public_reference
    );
  elsif row.kind = 'withdraw' and p_status = 'rejected' and row.status <> 'open' then
    raise exception 'Only an open withdrawal can be returned';
  end if;

  update public.desk_requests
    set status = p_status,
        member_status = p_status,
        reply = nullif(left(coalesce(p_reply,''),800),''),
        handled_by = auth.uid(),
        handled_at = now()
    where id = p_id;

  if row.kind = 'visit' and row.ref_id like 'visit-%' then
    update public.appointments
      set status = p_status
      where id = substring(row.ref_id from 7)::bigint;
  end if;
  if row.kind = 'card' and p_status = 'done' and row.ref_id like 'card-%' then
    update public.appointment_cards
      set status = 'collected'
      where id = substring(row.ref_id from 6)::bigint;
  end if;

  note := case
    when row.kind = 'withdraw' and p_status = 'done' then 'Your withdrawal was paid to your bank.'
    when row.kind = 'withdraw' and p_status = 'rejected' then 'Your withdrawal was returned to your wallet.'
    when row.kind = 'visit' and p_status = 'confirmed' then 'Reception confirmed your visit.'
    when row.kind = 'visit' and p_status = 'done' then 'Your visit is marked done.'
    when row.kind = 'enquiry' and p_status = 'replied' then coalesce(nullif(p_reply,''),'The hospital replied to your enquiry.')
    when row.kind = 'card' and p_status = 'done' then 'Reception collected your appointment card.'
    else null
  end;

  if note is not null and row.user_id is not null then
    select email into em from auth.users where id = row.user_id;
    perform public.sh_notify(row.user_id, em, initcap(row.kind) || ' update', note);
  end if;

  perform public.sh_admin_audit('desk_' || row.kind, row.kind || ' #' || p_id || ' set to ' || p_status);
end;
$fn$;

-- ---------------------------------------------------------------------------
-- 3. Visit IDs and a history lookup for Visit ID or member account identifier
-- ---------------------------------------------------------------------------

create or replace function public.sh_book_visit(
  p_kind text, p_minutes integer, p_when timestamptz, p_note text, p_cost numeric
)
returns numeric
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $fn$
declare
  trusted_price numeric;
  next_bal numeric;
  visit_id bigint;
  visit_reference text;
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

  if trusted_price is null then raise exception 'Invalid visit type or duration'; end if;
  if p_cost is distinct from trusted_price then raise exception 'The visit price has changed. Refresh the booking page and try again.'; end if;
  if p_when is null or p_when <= now() then raise exception 'Choose a future appointment time'; end if;
  if length(coalesce(p_note,'')) > 500 then raise exception 'Visit note is too long'; end if;

  update public.wallets
    set health_balance = health_balance - trusted_price
    where user_id = auth.uid() and health_balance >= trusted_price
    returning health_balance into next_bal;
  if next_bal is null then raise exception 'Not enough Health'; end if;

  insert into public.appointments (user_id,kind,duration_min,scheduled_at,health_cost,notes,status)
  values (auth.uid(),p_kind,p_minutes,p_when,trusted_price,nullif(btrim(coalesce(p_note,'')),''),'scheduled')
  returning id, public_reference into visit_id, visit_reference;

  insert into public.wallet_tx (user_id,amount,kind,note)
  values (
    auth.uid(),
    -trusted_price,
    'appointment',
    case when p_kind='audio' then 'In-app audio call' else 'Physical visit' end
      || ' · ' || p_minutes || ' min · ' || to_char(p_when,'DD Mon YYYY HH24:MI')
      || ' · ' || trusted_price || ' Health'
  );

  insert into public.desk_requests (kind,ref_id,user_id,title,detail,amount,status,public_reference)
  values (
    'visit',
    'visit-' || visit_id,
    auth.uid(),
    case when p_kind='audio' then 'Audio call' else 'Physical visit' end,
    p_minutes || ' min · ' || to_char(p_when,'DD Mon YYYY HH24:MI')
      || coalesce(' · ' || nullif(btrim(p_note),''),''),
    trusted_price,
    'open',
    visit_reference
  );

  return next_bal;
end;
$fn$;

-- ---------------------------------------------------------------------------
-- 4. Member board now returns IDs for existing withdrawal history and visits
-- ---------------------------------------------------------------------------

create or replace function public.sh_my_board()
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $fn$
declare
  uid uuid := auth.uid();
  em text;
begin
  if uid is null then raise exception 'Not signed in'; end if;
  select email into em from auth.users where id=uid;

  return json_build_object(
    'withdrawals',coalesce((
      select json_agg(json_build_object(
        'id',d.id,
        'public_reference',d.public_reference,
        'amount',d.amount,
        'status',d.status,
        'detail',d.detail,
        'at',d.created_at,
        'handled_at',d.handled_at,
        'account_number',w.account_number,
        'bank_name',w.bank_name,
        'bank_account',w.bank_account,
        'bank_account_name',w.bank_account_name
      ) order by d.created_at desc)
      from public.desk_requests d
      left join public.wallets w on w.user_id=d.user_id
      where d.user_id=uid and d.kind='withdraw'
    ),'[]'::json),
    'visits',coalesce((
      select json_agg(json_build_object(
        'id',a.id,
        'public_reference',a.public_reference,
        'kind',a.kind,
        'duration_min',a.duration_min,
        'scheduled_at',a.scheduled_at,
        'health_cost',a.health_cost,
        'status',a.status,
        'notes',a.notes,
        'created_at',a.created_at
      ) order by a.scheduled_at desc)
      from public.appointments a where a.user_id=uid
    ),'[]'::json),
    'orders',coalesce((
      select json_agg(json_build_object(
        'id',o.id,
        'order_number',o.order_number,
        'transaction_id',(
          select string_agg(t.transaction_ref,', ' order by t.wallet_tx_id)
          from public.pharmacy_order_transactions t where t.order_id=o.id
        ),
        'title',(
          select string_agg(i.product_name || case when i.quantity>1 then ' × ' || i.quantity else '' end,', ' order by i.product_name)
          from public.pharmacy_order_items i where i.order_id=o.id
        ),
        'item_count',(select coalesce(sum(i.quantity),0) from public.pharmacy_order_items i where i.order_id=o.id),
        'items',coalesce((
          select json_agg(json_build_object(
            'id',i.id,'sku',i.sku,'name',i.product_name,'quantity',i.quantity,'unit_price',i.unit_price,'line_total',i.line_total
          ) order by i.product_name)
          from public.pharmacy_order_items i where i.order_id=o.id
        ),'[]'::json),
        'amount',o.total_health,'fulfill',o.fulfill,'status',o.member_status,
        'carrier',o.carrier,'tracking',o.tracking_ref,'address',o.ship_address,
        'phone',o.ship_phone,'state',o.ship_state,'landmark',o.ship_landmark,'note',o.note,'at',o.created_at
      ) order by o.created_at desc)
      from public.pharmacy_orders o where o.user_id=uid
    ),'[]'::json),
    'cards',coalesce((
      select json_agg(json_build_object(
        'id',c.id,'code',c.public_code,'type',c.card_type,'cost',c.health_cost,'status',c.status,'at',c.created_at
      ) order by c.created_at desc)
      from public.appointment_cards c where c.user_id=uid
    ),'[]'::json),
    'enquiries',coalesce((
      select json_agg(json_build_object(
        'id',d.id,'title',d.title,'detail',d.detail,'status',d.status,'reply',d.reply,'at',d.created_at
      ) order by d.created_at desc)
      from public.desk_requests d
      where d.kind='enquiry' and (
        d.user_id=uid or left(lower(d.detail),length(em)+1)=lower(em) || E'\\n'
      )
    ),'[]'::json),
    'notices',coalesce((
      select json_agg(json_build_object(
        'id',n.id,'title',n.title,'body',n.body,'at',n.created_at
      ) order by n.created_at desc)
      from public.notifications n where n.user_id=uid
    ),'[]'::json)
  );
end;
$fn$;

-- ---------------------------------------------------------------------------
-- 5. Admin money history, ID lookup, visit search and queue counts
-- ---------------------------------------------------------------------------

create or replace function public.sh_admin_money_history(
  p_query text default null,
  p_from date default null,
  p_to date default null,
  p_status text default 'all'
)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $fn$
declare
  needle text := lower(btrim(coalesce(p_query,'')));
begin
  perform public.sh_admin_require('withdrawals.manage');

  return coalesce((
    with records as (
      select
        'withdrawal'::text as record_type,
        d.id::bigint as desk_id,
        d.public_reference,
        tx.id::bigint as wallet_tx_id,
        d.user_id,
        coalesce(pr.full_name,'Member')::text as member,
        coalesce(au.email,'')::text as email,
        coalesce(pr.phone,'')::text as phone,
        coalesce(w.account_number,'')::text as account_number,
        d.amount::numeric as amount,
        case d.status when 'done' then 'successful' when 'rejected' then 'rejected' else 'processing' end::text as display_status,
        d.status::text as raw_status,
        d.created_at,
        d.handled_at,
        coalesce(hau.email,'')::text as handled_by,
        coalesce(d.detail,'')::text as detail,
        coalesce(w.bank_name,'')::text as bank_name,
        coalesce(w.bank_account,'')::text as bank_account,
        coalesce(w.bank_account_name,'')::text as bank_account_name,
        coalesce(tx.note,'')::text as note,
        refund.created_at as refund_at,
        refund.amount::numeric as refund_amount,
        'Withdrawal'::text as source
      from public.desk_requests d
      left join public.profiles pr on pr.id=d.user_id
      left join auth.users au on au.id=d.user_id
      left join public.wallets w on w.user_id=d.user_id
      left join public.wallet_tx tx on tx.id=case when d.ref_id ~ '^tx-[0-9]+$' then substring(d.ref_id from 4)::bigint else null end
      left join auth.users hau on hau.id=d.handled_by
      left join lateral (
        select x.created_at,x.amount
        from public.wallet_tx x
        where x.user_id=d.user_id and x.kind='withdraw_reject'
          and x.public_reference=d.public_reference
        order by x.created_at desc limit 1
      ) refund on true
      where d.kind='withdraw'

      union all

      select
        'deposit'::text,
        null::bigint,
        tx.public_reference,
        tx.id::bigint,
        tx.user_id,
        coalesce(pr.full_name,'Member')::text,
        coalesce(au.email,'')::text,
        coalesce(pr.phone,'')::text,
        coalesce(w.account_number,'')::text,
        tx.amount::numeric,
        case when tx.kind='test_credit' then 'test' else 'successful' end::text,
        'successful'::text,
        tx.created_at,
        null::timestamptz,
        ''::text,
        ''::text,
        ''::text,
        ''::text,
        coalesce(tx.note,'')::text,
        null::timestamptz,
        null::numeric,
        case when tx.kind='test_credit' then 'Test credit' else initcap(replace(tx.kind,'_',' ')) end::text
      from public.wallet_tx tx
      left join public.profiles pr on pr.id=tx.user_id
      left join auth.users au on au.id=tx.user_id
      left join public.wallets w on w.user_id=tx.user_id
      where tx.amount>0 and tx.kind in ('deposit','wallet_deposit','bank_deposit','monnify_deposit','paystack_deposit','flutterwave_deposit','test_credit')
    )
    select json_agg(row_to_json(filtered) order by filtered.created_at desc)
    from (
      select *
      from records r
      where (p_from is null or r.created_at >= p_from::timestamptz)
        and (p_to is null or r.created_at < (p_to + 1)::timestamptz)
        and (
          coalesce(p_status,'all')='all'
          or r.display_status=lower(p_status)
          or r.raw_status=lower(p_status)
          or r.record_type=lower(p_status)
          or (lower(p_status)='test' and r.display_status='test')
        )
        and (
          needle=''
          or lower(concat_ws(' ',r.public_reference,r.account_number,r.bank_account,r.bank_account_name,
            r.member,r.email,r.phone,r.user_id::text,r.wallet_tx_id::text,r.desk_id::text,r.note,r.detail)) like '%' || needle || '%'
        )
      order by r.created_at desc
      limit 400
    ) filtered
  ),'[]'::json);
end;
$fn$;

create or replace function public.sh_admin_money_lookup(p_reference text)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $fn$
declare
  result json;
begin
  perform public.sh_admin_require('withdrawals.manage');
  select e.value into result
  from json_array_elements(public.sh_admin_money_history(upper(trim(p_reference)),null,null,'all')) as e(value)
  where e.value->>'public_reference'=upper(trim(p_reference))
  limit 1;
  if result is null then raise exception 'No withdrawal or deposit matches that ID'; end if;
  return result;
end;
$fn$;

create or replace function public.sh_admin_visit_search(p_query text default null,p_status text default 'all')
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $fn$
declare
  needle text := lower(btrim(coalesce(p_query,'')));
begin
  perform public.sh_admin_require('visits.manage');
  return coalesce((
    select json_agg(row_to_json(q) order by q.created_at desc)
    from (
      select
        a.id as appointment_id,
        d.id as desk_id,
        a.public_reference,
        a.user_id,
        coalesce(pr.full_name,'Member') as member,
        coalesce(au.email,'') as email,
        coalesce(pr.phone,'') as phone,
        coalesce(w.account_number,'') as account_number,
        coalesce(sub.tier,'none') as tier,
        a.kind,
        a.duration_min,
        a.scheduled_at,
        a.health_cost,
        coalesce(d.status,a.status) as status,
        coalesce(a.notes,'') as notes,
        coalesce(d.detail,'') as detail,
        a.created_at,
        d.handled_at
      from public.appointments a
      left join public.profiles pr on pr.id=a.user_id
      left join auth.users au on au.id=a.user_id
      left join public.wallets w on w.user_id=a.user_id
      left join lateral (
        select dr.id,dr.status,dr.detail,dr.handled_at
        from public.desk_requests dr
        where dr.kind='visit' and dr.ref_id='visit-' || a.id::text
        order by dr.created_at desc limit 1
      ) d on true
      left join lateral (
        select s.tier
        from public.subscriptions s
        where s.user_id=a.user_id and s.active and s.expires_at>now()
        order by s.started_at desc limit 1
      ) sub on true
      where (coalesce(p_status,'all')='all'
         or (p_status='open' and coalesce(d.status,a.status) in ('open','confirmed','scheduled'))
         or (p_status='done' and coalesce(d.status,a.status) in ('done','cancelled','rejected'))
         or coalesce(d.status,a.status)=p_status)
        and (
          needle=''
          or lower(concat_ws(' ',a.public_reference,a.id::text,w.account_number,pr.full_name,au.email,pr.phone,a.user_id::text)) like '%' || needle || '%'
        )
      order by a.created_at desc
      limit 400
    ) q
  ),'[]'::json);
end;
$fn$;

create or replace function public.sh_admin_visit_lookup(p_reference text)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $fn$
declare
  result json;
begin
  perform public.sh_admin_require('visits.manage');
  select e.value into result
  from json_array_elements(public.sh_admin_visit_search(upper(trim(p_reference)),'all')) as e(value)
  where e.value->>'public_reference'=upper(trim(p_reference))
  limit 1;
  if result is null then raise exception 'No visit matches that ID'; end if;
  return result;
end;
$fn$;

create or replace function public.sh_admin_queue_counts()
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $fn$
declare
  uid uuid := auth.uid();
begin
  if uid is null or not public.sh_admin_is_allowed() then raise exception 'This door is for hospital staff'; end if;
  if not public.sh_admin_verified() then raise exception 'Enter your authenticator code first'; end if;

  return json_build_object(
    'withdraw',case when public.sh_admin_can('withdrawals.manage') then (select count(*) from public.desk_requests where kind='withdraw' and status='open') else 0 end,
    'visit',case when public.sh_admin_can('visits.manage') then (select count(*) from public.desk_requests where kind='visit' and status in ('open','confirmed')) else 0 end,
    'pharmacy',case when public.sh_admin_can('pharmacy.manage') then (select count(*) from public.desk_requests where kind='pharmacy' and status in ('open','preparing','ready')) else 0 end,
    'card',case when public.sh_admin_can('cards.manage') then (select count(*) from public.desk_requests where kind='card' and status='open') else 0 end,
    'enquiry',case when public.sh_admin_can('enquiries.reply') then (select count(*) from public.desk_requests where kind='enquiry' and status='open') else 0 end,
    'deletion',case when public.sh_admin_can('deletions.manage') then (select count(*) from public.desk_requests where kind='deletion' and status='open') else 0 end,
    'roles',case when public.sh_admin_can('roles.manage') then (select count(*) from public.staff_invites where accepted=false) else 0 end
  );
end;
$fn$;

-- ---------------------------------------------------------------------------
-- 6. Role deletion is super-admin only; assigned roles must be reassigned first
-- ---------------------------------------------------------------------------

create or replace function public.sh_admin_delete_role(p_role_id bigint)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $fn$
declare
  role_name text;
begin
  if not public.sh_admin_is_super() or not public.sh_admin_verified() then
    raise exception 'Only the verified super admin can delete roles';
  end if;
  select name into role_name from public.roles where id=p_role_id for update;
  if role_name is null then raise exception 'Role not found'; end if;
  if lower(role_name) in ('reception','pharmacy','clinician','finance') then
    raise exception 'Built-in roles cannot be deleted';
  end if;
  if exists (select 1 from public.staff_assignments where role_id=p_role_id) then
    raise exception 'Reassign or remove staff using this role first';
  end if;
  if exists (select 1 from public.staff_invites where role_id=p_role_id) then
    raise exception 'Remove pending access invitations for this role first';
  end if;
  delete from public.roles where id=p_role_id;
  perform public.sh_admin_audit('role_delete',role_name || ' (#' || p_role_id || ')');
end;
$fn$;

create or replace function public.sh_admin_roles()
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $fn$
begin
  perform public.sh_admin_require('roles.manage');
  return json_build_object(
    'roles',coalesce((
      select json_agg(json_build_object(
        'id',r.id,'name',r.name,
        'permissions',coalesce((select json_agg(p.permission order by p.permission) from public.role_permissions p where p.role_id=r.id),'[]'::json)
      ) order by r.name)
      from public.roles r
    ),'[]'::json),
    'staff',coalesce((
      select json_agg(json_build_object(
        'user_id',s.user_id,
        'email',coalesce(au.email,''),
        'name',coalesce(pr.full_name,'Staff'),
        'role_id',s.role_id,
        'role_name',r.name,
        'active',s.active,
        'totp_enabled',coalesce(ss.totp_enabled,false)
      ) order by pr.full_name)
      from public.staff_assignments s
      join public.roles r on r.id=s.role_id
      join public.profiles pr on pr.id=s.user_id
      left join auth.users au on au.id=s.user_id
      left join public.staff_security ss on ss.user_id=s.user_id
    ),'[]'::json),
    'invites',coalesce((
      select json_agg(json_build_object(
        'id',i.id,'email',i.email,'role_name',r.name,'accepted',i.accepted,'created_at',i.created_at
      ) order by i.created_at desc)
      from public.staff_invites i
      join public.roles r on r.id=i.role_id
    ),'[]'::json)
  );
end;
$fn$;

-- ---------------------------------------------------------------------------
-- 7. Storage: allow the official logo formats while retaining the staff-write RLS
-- ---------------------------------------------------------------------------

update storage.buckets
set file_size_limit=5242880,
    allowed_mime_types=array[
      'image/jpeg','image/png','image/webp','image/svg+xml','image/avif'
    ]::text[]
where id='branding';

-- ---------------------------------------------------------------------------
-- 8. RPC grants
-- ---------------------------------------------------------------------------

revoke all on function public.sh_admin_money_history(text,date,date,text) from public,anon,authenticated;
revoke all on function public.sh_admin_money_lookup(text) from public,anon,authenticated;
revoke all on function public.sh_admin_visit_search(text,text) from public,anon,authenticated;
revoke all on function public.sh_admin_visit_lookup(text) from public,anon,authenticated;
revoke all on function public.sh_admin_queue_counts() from public,anon,authenticated;
revoke all on function public.sh_admin_delete_role(bigint) from public,anon,authenticated;

grant execute on function public.sh_admin_money_history(text,date,date,text) to authenticated;
grant execute on function public.sh_admin_money_lookup(text) to authenticated;
grant execute on function public.sh_admin_visit_search(text,text) to authenticated;
grant execute on function public.sh_admin_visit_lookup(text) to authenticated;
grant execute on function public.sh_admin_queue_counts() to authenticated;
grant execute on function public.sh_admin_delete_role(bigint) to authenticated;
