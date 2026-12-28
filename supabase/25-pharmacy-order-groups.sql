-- Sure Health · 25 · pharmacy checkout orders and grouped line items
-- One wallet debit and one order number per checkout. Historical pharmacy
-- requests are retained and grouped into order headers by checkout timestamp.

create table if not exists public.pharmacy_orders (
  id bigserial primary key,
  order_number text not null unique,
  user_id uuid not null references public.profiles(id) on delete cascade,
  fulfill text not null check (fulfill in ('pickup','delivery')),
  total_health numeric(14,2) not null check (total_health > 0),
  status text not null default 'open' check (status in ('open','done')),
  member_status text not null default 'paid'
    check (member_status in ('paid','preparing','ready','dispatched','delivered')),
  ship_phone text,
  ship_state text,
  ship_address text,
  ship_landmark text,
  note text,
  carrier text,
  tracking_ref text,
  handled_by uuid references public.profiles(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists pharmacy_orders_user_created_idx
  on public.pharmacy_orders(user_id,created_at desc);
create index if not exists pharmacy_orders_status_created_idx
  on public.pharmacy_orders(status,created_at desc);
create index if not exists pharmacy_orders_number_lower_idx
  on public.pharmacy_orders(lower(order_number));

create table if not exists public.pharmacy_order_items (
  id bigserial primary key,
  order_id bigint not null references public.pharmacy_orders(id) on delete cascade,
  sku text,
  product_name text not null,
  quantity integer not null check (quantity > 0),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  line_total numeric(14,2) not null check (line_total >= 0),
  legacy_request_id bigint unique references public.desk_requests(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists pharmacy_order_items_order_idx
  on public.pharmacy_order_items(order_id,id);

alter table public.desk_requests
  add column if not exists pharmacy_order_id bigint
  references public.pharmacy_orders(id) on delete set null;

alter table public.pharmacy_orders enable row level security;
alter table public.pharmacy_order_items enable row level security;

drop policy if exists "members read own pharmacy orders" on public.pharmacy_orders;
create policy "members read own pharmacy orders"
on public.pharmacy_orders for select
to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "members read own pharmacy order items" on public.pharmacy_order_items;
create policy "members read own pharmacy order items"
on public.pharmacy_order_items for select
to authenticated
using (
  exists (
    select 1 from public.pharmacy_orders o
    where o.id = order_id and o.user_id = (select auth.uid())
  )
);

revoke all on table public.pharmacy_orders, public.pharmacy_order_items
from public, anon;
grant select on table public.pharmacy_orders, public.pharmacy_order_items
to authenticated;
grant all on table public.pharmacy_orders, public.pharmacy_order_items
to service_role;

-- ---------------------------------------------------------------------------
-- Historical grouping. Legacy calls from one checkout were made sequentially
-- by the old UI. Rows up to three seconds apart with identical fulfilment and
-- delivery details are grouped together. Older rows remain linked for audit.
-- ---------------------------------------------------------------------------

create temporary table _legacy_pharmacy_batches on commit drop as
with source_rows as (
  select
    d.*,
    lag(d.created_at) over (partition by d.user_id order by d.created_at,d.id) as previous_at,
    lag(coalesce(d.fulfill,'pickup')) over (partition by d.user_id order by d.created_at,d.id) as previous_fulfill,
    lag(d.ship_phone) over (partition by d.user_id order by d.created_at,d.id) as previous_phone,
    lag(d.ship_state) over (partition by d.user_id order by d.created_at,d.id) as previous_state,
    lag(d.ship_address) over (partition by d.user_id order by d.created_at,d.id) as previous_address,
    lag(d.ship_landmark) over (partition by d.user_id order by d.created_at,d.id) as previous_landmark
  from public.desk_requests d
  where d.kind='pharmacy'
    and d.user_id is not null
    and d.pharmacy_order_id is null
),
session_rows as (
  select
    s.*,
    sum(
      case
        when s.previous_at is null
          or s.created_at - s.previous_at > interval '3 seconds'
          or coalesce(s.fulfill,'pickup') is distinct from s.previous_fulfill
          or s.ship_phone is distinct from s.previous_phone
          or s.ship_state is distinct from s.previous_state
          or s.ship_address is distinct from s.previous_address
          or s.ship_landmark is distinct from s.previous_landmark
        then 1 else 0
      end
    ) over (
      partition by s.user_id
      order by s.created_at,s.id
      rows unbounded preceding
    ) as batch_no
  from source_rows s
)
select * from session_rows;

create temporary table _legacy_pharmacy_order_map (
  user_id uuid not null,
  batch_no bigint not null,
  order_id bigint not null,
  primary key(user_id,batch_no)
) on commit drop;

do $legacy_orders$
declare
  batch record;
  order_id_value bigint;
  order_number_value text;
  lowest_step integer;
  member_step text;
begin
  for batch in
    select
      user_id,batch_no,
      coalesce(fulfill,'pickup') as fulfill,
      ship_phone,ship_state,ship_address,ship_landmark,
      min(created_at) as first_created_at,
      sum(coalesce(amount,0)) as total_health,
      min(
        case coalesce(member_status,status)
          when 'paid' then 1
          when 'open' then 1
          when 'preparing' then 2
          when 'ready' then 3
          when 'dispatched' then 4
          when 'delivered' then 5
          when 'done' then 5
          else 1
        end
      ) as lowest_step
    from _legacy_pharmacy_batches
    group by user_id,batch_no,coalesce(fulfill,'pickup'),
      ship_phone,ship_state,ship_address,ship_landmark
    order by min(created_at)
  loop
    order_number_value :=
      'SHO-' || to_char(batch.first_created_at,'YYMMDD') || '-' ||
      upper(substr(encode(gen_random_bytes(5),'hex'),1,8));

    member_step := case batch.lowest_step
      when 2 then 'preparing'
      when 3 then 'ready'
      when 4 then 'dispatched'
      when 5 then 'delivered'
      else 'paid'
    end;

    insert into public.pharmacy_orders(
      order_number,user_id,fulfill,total_health,status,member_status,
      ship_phone,ship_state,ship_address,ship_landmark,created_at
    ) values (
      order_number_value,batch.user_id,batch.fulfill,batch.total_health,
      case when member_step='delivered' then 'done' else 'open' end,
      member_step,batch.ship_phone,batch.ship_state,batch.ship_address,
      batch.ship_landmark,batch.first_created_at
    )
    returning id into order_id_value;

    insert into _legacy_pharmacy_order_map(user_id,batch_no,order_id)
    values(batch.user_id,batch.batch_no,order_id_value);
  end loop;
end;
$legacy_orders$;

insert into public.pharmacy_order_items(
  order_id,sku,product_name,quantity,unit_price,line_total,legacy_request_id,created_at
)
select
  m.order_id,
  nullif(substring(d.detail from 'SKU ([^ ·]+)'),'') as sku,
  d.title,
  1,
  coalesce(d.amount,0),
  coalesce(d.amount,0),
  d.id,
  d.created_at
from _legacy_pharmacy_batches b
join _legacy_pharmacy_order_map m
  on m.user_id=b.user_id and m.batch_no=b.batch_no
join public.desk_requests d on d.id=b.id
on conflict (legacy_request_id) do nothing;

update public.desk_requests d
set pharmacy_order_id=m.order_id
from _legacy_pharmacy_batches b
join _legacy_pharmacy_order_map m
  on m.user_id=b.user_id and m.batch_no=b.batch_no
where d.id=b.id;

-- ---------------------------------------------------------------------------
-- New atomic checkout. Prices and names are looked up server-side from the
-- active catalogue. Duplicate SKUs are combined into one quantity line.
-- ---------------------------------------------------------------------------

create or replace function public.sh_checkout_order(
  p_items jsonb,
  p_method text,
  p_phone text,
  p_state text,
  p_address text,
  p_landmark text,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  member_id uuid := auth.uid();
  item_count integer;
  matched_count integer;
  total_value numeric(14,2);
  new_balance numeric(14,2);
  order_id_value bigint;
  order_number_value text;
begin
  if member_id is null then
    raise exception 'Not signed in';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_array_length(p_items) < 1
     or jsonb_array_length(p_items) > 50 then
    raise exception 'Your bag must contain between 1 and 50 product lines';
  end if;
  if p_method not in ('delivery','pickup') or p_method is null then
    raise exception 'Choose pickup or delivery';
  end if;
  if p_method='delivery' and length(btrim(coalesce(p_address,''))) < 5 then
    raise exception 'Delivery needs a street address';
  end if;
  if length(coalesce(p_phone,'')) > 40
     or length(coalesce(p_state,'')) > 100
     or length(coalesce(p_address,'')) > 500
     or length(coalesce(p_landmark,'')) > 250
     or length(coalesce(p_note,'')) > 500 then
    raise exception 'Order details are too long';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_items) as x(sku text, quantity integer)
    where nullif(btrim(coalesce(x.sku,'')),'') is null
       or x.quantity is null or x.quantity < 1 or x.quantity > 100
  ) then
    raise exception 'One or more bag items are invalid';
  end if;

  if coalesce((
    select sum(x.quantity)
    from jsonb_to_recordset(p_items) as x(sku text, quantity integer)
  ),0) > 250 then
    raise exception 'Your bag contains too many items';
  end if;

  with requested as (
    select btrim(x.sku) as sku,sum(x.quantity)::integer as quantity
    from jsonb_to_recordset(p_items) as x(sku text, quantity integer)
    group by btrim(x.sku)
  )
  select count(*) into item_count from requested;

  perform 1
  from public.product_catalog c
  join (
    select btrim(x.sku) as sku
    from jsonb_to_recordset(p_items) as x(sku text, quantity integer)
    group by btrim(x.sku)
  ) requested on requested.sku=c.sku
  where c.active=true
  for share of c;

  with requested as (
    select btrim(x.sku) as sku,sum(x.quantity)::integer as quantity
    from jsonb_to_recordset(p_items) as x(sku text, quantity integer)
    group by btrim(x.sku)
  )
  select count(*),sum(c.price_health * requested.quantity)
  into matched_count,total_value
  from requested
  join public.product_catalog c
    on c.sku=requested.sku and c.active=true;

  if matched_count <> item_count or total_value is null then
    raise exception 'One or more products are unavailable. Refresh the catalogue and try again.';
  end if;

  update public.wallets
  set health_balance=health_balance-total_value
  where user_id=member_id and health_balance>=total_value
  returning health_balance into new_balance;

  if new_balance is null then
    raise exception 'Not enough Health';
  end if;

  loop
    order_number_value :=
      'SHO-' || to_char(now(),'YYMMDD') || '-' ||
      upper(substr(encode(gen_random_bytes(5),'hex'),1,8));
    exit when not exists (
      select 1 from public.pharmacy_orders where order_number=order_number_value
    );
  end loop;

  insert into public.pharmacy_orders(
    order_number,user_id,fulfill,total_health,status,member_status,
    ship_phone,ship_state,ship_address,ship_landmark,note
  ) values (
    order_number_value,member_id,p_method,total_value,'open','paid',
    nullif(btrim(coalesce(p_phone,'')),''),
    nullif(btrim(coalesce(p_state,'')),''),
    nullif(btrim(coalesce(p_address,'')),''),
    nullif(btrim(coalesce(p_landmark,'')),''),
    nullif(btrim(coalesce(p_note,'')),'')
  )
  returning id into order_id_value;

  insert into public.pharmacy_order_items(
    order_id,sku,product_name,quantity,unit_price,line_total
  )
  with requested as (
    select btrim(x.sku) as sku,sum(x.quantity)::integer as quantity
    from jsonb_to_recordset(p_items) as x(sku text, quantity integer)
    group by btrim(x.sku)
  )
  select
    order_id_value,c.sku,c.name,requested.quantity,c.price_health,
    c.price_health * requested.quantity
  from requested
  join public.product_catalog c
    on c.sku=requested.sku and c.active=true;

  insert into public.wallet_tx(user_id,amount,kind,note)
  values (
    member_id,-total_value,'product',
    order_number_value || ' · ' || item_count || ' product lines · ' ||
    total_value || ' Health · ' || to_char(now(),'DD Mon YYYY HH24:MI')
  );

  perform public.sh_emit_notification(
    member_id,
    'pharmacy.ordered',
    order_number_value,
    'Your pharmacy order has been received',
    'Order ' || order_number_value || ' contains ' ||
      (select coalesce(sum(quantity),0)::text from public.pharmacy_order_items where order_id=order_id_value) ||
      ' item(s). Total: ' || total_value || ' Health. The pharmacy will update its progress here.'
  );

  return jsonb_build_object(
    'id',order_id_value,
    'order_number',order_number_value,
    'total_health',total_value,
    'item_count',(select coalesce(sum(quantity),0) from public.pharmacy_order_items where order_id=order_id_value),
    'wallet_balance',new_balance
  );
end;
$function$;

revoke all on function public.sh_checkout_order(jsonb,text,text,text,text,text,text)
from public,anon,authenticated;
grant execute on function public.sh_checkout_order(jsonb,text,text,text,text,text,text)
to authenticated;

-- One order row with a preview and complete line items for the member dashboard.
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

-- Staff pharmacy queue now returns one card per order, with all line items.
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
    select json_agg(q order by q.created_at desc)
    from (
      select json_build_object(
        'id',o.id,
        'order_number',o.order_number,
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

create or replace function public.sh_admin_fulfill_order(
  p_order_id bigint,
  p_status text,
  p_carrier text,
  p_tracking text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  row public.pharmacy_orders%rowtype;
  event_key_value text;
  title_value text;
  body_value text;
begin
  perform public.sh_admin_require('pharmacy.manage');
  select * into row from public.pharmacy_orders where id=p_order_id for update;
  if row.id is null then
    raise exception 'Order not found';
  end if;
  if p_status not in ('preparing','ready','dispatched','delivered') then
    raise exception 'Unknown delivery step';
  end if;
  if row.fulfill='pickup' and p_status='dispatched' then
    raise exception 'Pickup orders cannot be dispatched';
  end if;
  if row.fulfill='delivery' and p_status='ready' then
    raise exception 'Delivery orders cannot be marked ready for pickup';
  end if;

  if row.member_status=p_status then
    return;
  end if;

  update public.pharmacy_orders
  set member_status=p_status,
      status=case when p_status='delivered' then 'done' else 'open' end,
      carrier=case when p_status='dispatched' then nullif(btrim(coalesce(p_carrier,'')),'') else carrier end,
      tracking_ref=case when p_status='dispatched' then nullif(btrim(coalesce(p_tracking,'')),'') else tracking_ref end,
      handled_by=auth.uid(),
      handled_at=now()
  where id=p_order_id;

  event_key_value := case p_status
    when 'preparing' then 'pharmacy.preparing'
    when 'ready' then 'pharmacy.ready'
    when 'dispatched' then 'pharmacy.dispatched'
    when 'delivered' then 'pharmacy.delivered'
  end;

  title_value := case p_status
    when 'preparing' then 'The pharmacy is preparing your order'
    when 'ready' then 'Your order is ready for pickup'
    when 'dispatched' then 'Your pharmacy order is on the way'
    when 'delivered' then case when row.fulfill='pickup' then 'Your order was collected' else 'Your order was delivered' end
  end;

  body_value := 'Order ' || row.order_number || ' · ' ||
    case p_status
      when 'preparing' then 'Preparation has started.'
      when 'ready' then 'Your items are ready at the dispensary.'
      when 'dispatched' then 'Courier: ' || coalesce(nullif(p_carrier,''),'Courier')
        || coalesce(' · Waybill ' || nullif(p_tracking,''),'')
      when 'delivered' then 'This order is complete.'
    end;

  perform public.sh_emit_notification(
    row.user_id,event_key_value,row.order_number,title_value,body_value
  );
  perform public.sh_admin_audit('pharmacy_order',row.order_number || ' set to ' || p_status);
end;
$function$;

-- Reception order lookup by exact, human-readable order number.
create or replace function public.sh_admin_lookup_order(p_order_number text)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  needle text := upper(regexp_replace(coalesce(p_order_number,''),'\\s','','g'));
  result json;
begin
  perform public.sh_admin_require('codes.check');
  if length(needle)<8 or length(needle)>32 then
    raise exception 'Enter a valid order number';
  end if;

  select json_build_object(
    'id',o.id,
    'order_number',o.order_number,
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
  where upper(o.order_number)=needle;

  if result is null then
    raise exception 'No pharmacy order matches that number';
  end if;
  return result;
end;
$function$;

revoke all on function public.sh_admin_pharmacy_orders(text)
from public,anon,authenticated;
revoke all on function public.sh_admin_fulfill_order(bigint,text,text,text)
from public,anon,authenticated;
revoke all on function public.sh_admin_lookup_order(text)
from public,anon,authenticated;
grant execute on function public.sh_admin_pharmacy_orders(text) to authenticated;
grant execute on function public.sh_admin_fulfill_order(bigint,text,text,text) to authenticated;
grant execute on function public.sh_admin_lookup_order(text) to authenticated;
revoke all on function public.sh_my_board() from public,anon,authenticated;
grant execute on function public.sh_my_board() to authenticated;
