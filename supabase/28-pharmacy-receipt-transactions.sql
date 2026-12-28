-- Sure Health · 28 · pharmacy payment references for receipts
-- Each checkout links to its wallet transaction. Historical checkouts are
-- linked to their original item-level wallet transactions without rewriting
-- the financial ledger.

create table if not exists public.pharmacy_order_transactions (
  id bigserial primary key,
  order_id bigint not null references public.pharmacy_orders(id) on delete cascade,
  wallet_tx_id bigint not null unique references public.wallet_tx(id) on delete restrict,
  transaction_ref text not null unique,
  amount numeric(14,2) not null,
  source text not null check (source in ('checkout','legacy_item')),
  created_at timestamptz not null default now()
);

create index if not exists pharmacy_order_transactions_order_idx
  on public.pharmacy_order_transactions(order_id,wallet_tx_id);

alter table public.pharmacy_order_transactions enable row level security;
revoke all on table public.pharmacy_order_transactions from public,anon,authenticated;

-- Link wallet debits created by the grouped checkout function.
create or replace function public.sh_link_pharmacy_wallet_transaction()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  order_number_value text;
  order_id_value bigint;
begin
  if new.kind <> 'product' or new.note is null then
    return new;
  end if;

  order_number_value := split_part(new.note,' · ',1);
  if order_number_value !~ '^SHO-[0-9]{6}-[A-F0-9]{8}$' then
    return new;
  end if;

  select o.id into order_id_value
  from public.pharmacy_orders o
  where o.order_number=order_number_value
    and o.user_id=new.user_id
  limit 1;

  if order_id_value is null then
    return new;
  end if;

  insert into public.pharmacy_order_transactions(
    order_id,wallet_tx_id,transaction_ref,amount,source
  )
  values (
    order_id_value,
    new.id,
    'HWT-' || lpad(new.id::text,8,'0'),
    abs(new.amount),
    'checkout'
  )
  on conflict do nothing;

  return new;
end;
$function$;

drop trigger if exists pharmacy_wallet_transaction_link on public.wallet_tx;
create trigger pharmacy_wallet_transaction_link
after insert on public.wallet_tx
for each row execute function public.sh_link_pharmacy_wallet_transaction();

revoke all on function public.sh_link_pharmacy_wallet_transaction()
from public,anon,authenticated;

-- Backfill direct references for grouped checkouts already created.
insert into public.pharmacy_order_transactions(
  order_id,wallet_tx_id,transaction_ref,amount,source,created_at
)
select
  o.id,
  wt.id,
  'HWT-' || lpad(wt.id::text,8,'0'),
  abs(wt.amount),
  'checkout',
  wt.created_at
from public.pharmacy_orders o
join public.wallet_tx wt
  on wt.user_id=o.user_id
 and wt.kind='product'
 and split_part(wt.note,' · ',1)=o.order_number
on conflict do nothing;

-- Match each old pharmacy line to its original product debit. Match on owner,
-- debit amount, item description/SKU and a narrow time window, then choose
-- each wallet transaction at most once.
with candidates as (
  select
    i.order_id,
    wt.id as wallet_tx_id,
    abs(wt.amount) as amount,
    wt.created_at,
    row_number() over (
      partition by i.id
      order by
        case
          when wt.note ilike d.title || ' ·%' then 0
          when wt.note ilike split_part(coalesce(d.detail,''),' · ',1) || ' ·%' then 1
          else 2
        end,
        abs(extract(epoch from (wt.created_at-d.created_at))),
        wt.id
    ) as item_rank,
    row_number() over (
      partition by wt.id
      order by
        abs(extract(epoch from (wt.created_at-d.created_at))),
        i.id
    ) as transaction_rank
  from public.pharmacy_order_items i
  join public.desk_requests d on d.id=i.legacy_request_id
  join public.wallet_tx wt
    on wt.user_id=d.user_id
   and wt.kind='product'
   and abs(wt.amount)=i.line_total
   and abs(extract(epoch from (wt.created_at-d.created_at))) <= 2
   and (
     wt.note ilike d.title || ' ·%'
     or wt.note ilike split_part(coalesce(d.detail,''),' · ',1) || ' ·%'
   )
  where d.kind='pharmacy'
    and i.legacy_request_id is not null
)
insert into public.pharmacy_order_transactions(
  order_id,wallet_tx_id,transaction_ref,amount,source,created_at
)
select
  order_id,
  wallet_tx_id,
  'HWT-' || lpad(wallet_tx_id::text,8,'0'),
  amount,
  'legacy_item',
  created_at
from candidates
where item_rank=1 and transaction_rank=1
on conflict do nothing;

-- Correct the receptionist lookup: normalise whitespace using a POSIX
-- character class, validate the actual order-number format, and return the
-- transaction reference(s) attached to this checkout.
create or replace function public.sh_admin_lookup_order(p_order_number text)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  needle text := upper(regexp_replace(coalesce(p_order_number,''),'[[:space:]]','','g'));
  result json;
begin
  perform public.sh_admin_require('codes.check');
  if needle !~ '^SHO-[0-9]{6}-[A-F0-9]{8}$' then
    raise exception 'Enter a valid pharmacy order number';
  end if;

  select json_build_object(
    'id',o.id,
    'order_number',o.order_number,
    'transaction_id',(
      select string_agg(t.transaction_ref,', ' order by t.wallet_tx_id)
      from public.pharmacy_order_transactions t
      where t.order_id=o.id
    ),
    'created_at',o.created_at,
    'fulfill',o.fulfill,
    'status',o.status,
    'member_status',o.member_status,
    'amount',o.total_health,
    'carrier',o.carrier,
    'tracking_ref',o.tracking_ref,
    'ship_phone',o.ship_phone,
    'ship_state',o.ship_state,
    'ship_address',o.ship_address,
    'ship_landmark',o.ship_landmark,
    'note',o.note,
    'member',coalesce(pr.full_name,'Member'),
    'email',coalesce(au.email,''),
    'phone',coalesce(pr.phone,''),
    'tier',coalesce(sub.tier,'none'),
    'items',coalesce((
      select json_agg(json_build_object(
        'sku',i.sku,'name',i.product_name,'quantity',i.quantity,
        'unit_price',i.unit_price,'line_total',i.line_total
      ) order by i.product_name)
      from public.pharmacy_order_items i where i.order_id=o.id
    ),'[]'::json)
  ) into result
  from public.pharmacy_orders o
  join public.profiles pr on pr.id=o.user_id
  left join auth.users au on au.id=o.user_id
  left join lateral (
    select s.tier from public.subscriptions s
    where s.user_id=o.user_id and s.active and s.expires_at>now()
    order by s.started_at desc limit 1
  ) sub on true
  where o.order_number=needle;

  if result is null then
    raise exception 'No pharmacy order matches that number';
  end if;
  return result;
end;
$function$;

-- Return the same transaction reference on the pharmacy queue card.
create or replace function public.sh_admin_pharmacy_orders(p_status text default 'open')
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  perform public.sh_admin_require('pharmacy.manage');
  if p_status not in ('open','done','all') then
    raise exception 'Unknown pharmacy filter';
  end if;

  return coalesce((
    select json_agg(q.data order by q.created_at desc)
    from (
      select
        json_build_object(
          'id',o.id,
          'order_number',o.order_number,
          'transaction_id',(
            select string_agg(t.transaction_ref,', ' order by t.wallet_tx_id)
            from public.pharmacy_order_transactions t
            where t.order_id=o.id
          ),
          'user_id',o.user_id,
          'member',coalesce(pr.full_name,'Member'),
          'email',coalesce(au.email,''),
          'phone',coalesce(pr.phone,''),
          'tier',coalesce(sub.tier,'none'),
          'items',coalesce((
            select json_agg(json_build_object(
              'sku',i.sku,'name',i.product_name,'quantity',i.quantity,
              'unit_price',i.unit_price,'line_total',i.line_total
            ) order by i.product_name)
            from public.pharmacy_order_items i where i.order_id=o.id
          ),'[]'::json),
          'item_count',(
            select coalesce(sum(i.quantity),0)
            from public.pharmacy_order_items i where i.order_id=o.id
          ),
          'amount',o.total_health,
          'status',o.status,
          'member_status',o.member_status,
          'fulfill',o.fulfill,
          'carrier',o.carrier,
          'tracking_ref',o.tracking_ref,
          'ship_phone',o.ship_phone,
          'ship_state',o.ship_state,
          'ship_address',o.ship_address,
          'ship_landmark',o.ship_landmark,
          'note',o.note,
          'created_at',o.created_at
        ) as data,
        o.created_at
      from public.pharmacy_orders o
      left join public.profiles pr on pr.id=o.user_id
      left join auth.users au on au.id=o.user_id
      left join lateral (
        select s.tier
        from public.subscriptions s
        where s.user_id=o.user_id and s.active and s.expires_at>now()
        order by s.started_at desc limit 1
      ) sub on true
      where p_status='all'
        or (p_status='open' and o.status='open')
        or (p_status='done' and o.status='done')
    ) q
  ),'[]'::json);
end;
$function$;

-- The member's own board includes the matching transaction reference(s)
-- alongside each grouped order. Older records with no matched debit display
-- no transaction ref rather than inventing one.
create or replace function public.sh_my_board()
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  uid uuid := auth.uid();
  em text;
begin
  if uid is null then
    raise exception 'Not signed in';
  end if;
  select email into em from auth.users where id=uid;

  return json_build_object(
    'withdrawals',coalesce((
      select json_agg(json_build_object(
        'id',d.id,'amount',d.amount,'status',d.status,'detail',d.detail,'at',d.created_at
      ) order by d.created_at desc)
      from public.desk_requests d
      where d.user_id=uid and d.kind='withdraw'
    ),'[]'::json),
    'orders',coalesce((
      select json_agg(json_build_object(
        'id',o.id,
        'order_number',o.order_number,
        'transaction_id',(
          select string_agg(t.transaction_ref,', ' order by t.wallet_tx_id)
          from public.pharmacy_order_transactions t
          where t.order_id=o.id
        ),
        'title',(
          select string_agg(
            i.product_name || case when i.quantity>1 then ' × ' || i.quantity else '' end,
            ', ' order by i.product_name
          )
          from public.pharmacy_order_items i where i.order_id=o.id
        ),
        'item_count',(
          select coalesce(sum(i.quantity),0)
          from public.pharmacy_order_items i where i.order_id=o.id
        ),
        'items',coalesce((
          select json_agg(json_build_object(
            'id',i.id,'sku',i.sku,'name',i.product_name,'quantity',i.quantity,
            'unit_price',i.unit_price,'line_total',i.line_total
          ) order by i.product_name)
          from public.pharmacy_order_items i where i.order_id=o.id
        ),'[]'::json),
        'amount',o.total_health,
        'fulfill',o.fulfill,
        'status',o.member_status,
        'carrier',o.carrier,
        'tracking',o.tracking_ref,
        'address',o.ship_address,
        'phone',o.ship_phone,
        'state',o.ship_state,
        'landmark',o.ship_landmark,
        'note',o.note,
        'at',o.created_at
      ) order by o.created_at desc)
      from public.pharmacy_orders o where o.user_id=uid
    ),'[]'::json),
    'cards',coalesce((
      select json_agg(json_build_object(
        'id',c.id,'code',c.public_code,'type',c.card_type,
        'cost',c.health_cost,'status',c.status,'at',c.created_at
      ) order by c.created_at desc)
      from public.appointment_cards c where c.user_id=uid
    ),'[]'::json),
    'enquiries',coalesce((
      select json_agg(json_build_object(
        'id',d.id,'title',d.title,'detail',d.detail,
        'status',d.status,'reply',d.reply,'at',d.created_at
      ) order by d.created_at desc)
      from public.desk_requests d
      where d.kind='enquiry'
        and (
          d.user_id=uid
          or left(lower(d.detail),length(em)+1)=lower(em) || E'\\n'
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
$function$;

revoke all on function public.sh_admin_lookup_order(text) from public,anon,authenticated;
grant execute on function public.sh_admin_lookup_order(text) to authenticated;
revoke all on function public.sh_admin_pharmacy_orders(text) from public,anon,authenticated;
grant execute on function public.sh_admin_pharmacy_orders(text) to authenticated;
revoke all on function public.sh_my_board() from public,anon,authenticated;
grant execute on function public.sh_my_board() to authenticated;
