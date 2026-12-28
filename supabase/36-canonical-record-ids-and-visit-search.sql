-- Sure Health · 36 · consolidate public record IDs and keep Visit search compatible
-- SHW/SHD/SHV canonical IDs come from withdrawal_id, deposit_id and visit_id.
-- public_reference remains a compatibility alias for existing callers.

create unique index if not exists desk_requests_withdrawal_id_uidx
  on public.desk_requests(withdrawal_id) where withdrawal_id is not null;
create unique index if not exists wallet_tx_deposit_id_uidx
  on public.wallet_tx(deposit_id) where deposit_id is not null;
create unique index if not exists appointments_visit_id_uidx
  on public.appointments(visit_id) where visit_id is not null;

-- Sure Health · 32 · align combined transaction history union projections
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
        coalesce(d.withdrawal_id,d.public_reference) as public_reference,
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
        coalesce(tx.deposit_id,tx.public_reference) as public_reference,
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
        'public_reference',coalesce(d.withdrawal_id,d.public_reference),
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
        'public_reference',coalesce(a.visit_id,a.public_reference),
        'visit_id',a.visit_id,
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

create or replace function public.sh_admin_visit_search(
  p_query text default null,
  p_status text default 'all'
)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  needle text := upper(regexp_replace(coalesce(p_query,''),'[[:space:]]','','g'));
begin
  perform public.sh_admin_require('visits.manage');

  if p_status not in ('all','open','done','scheduled','confirmed','cancelled','rejected') then
    raise exception 'Unknown visit status filter';
  end if;
  if needle <> '' and length(needle)<2 then
    raise exception 'Enter at least 2 characters to search';
  end if;

  return coalesce((
    select json_agg(row_to_json(q) order by q.created_at desc)
    from (
      select
        a.id as appointment_id,
        d.id as desk_id,
        coalesce(a.visit_id,a.public_reference) as public_reference,
        a.visit_id,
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
        order by dr.created_at desc
        limit 1
      ) d on true
      left join lateral (
        select s.tier
        from public.subscriptions s
        where s.user_id=a.user_id and s.active and s.expires_at>now()
        order by s.started_at desc
        limit 1
      ) sub on true
      where (
        coalesce(p_status,'all')='all'
        or (p_status='open' and coalesce(d.status,a.status) in ('open','confirmed','scheduled'))
        or (p_status='done' and coalesce(d.status,a.status) in ('done','cancelled','rejected'))
        or coalesce(d.status,a.status)=p_status
      )
      and (
        needle = ''
        or coalesce(a.visit_id,'') ilike '%' || needle || '%'
        or coalesce(a.public_reference,'') ilike '%' || needle || '%'
        or coalesce(a.id::text,'') ilike '%' || needle || '%'
        or coalesce(w.account_number,'') ilike '%' || needle || '%'
        or coalesce(a.user_id::text,'') ilike '%' || needle || '%'
        or coalesce(au.email,'') ilike '%' || needle || '%'
        or coalesce(pr.full_name,'') ilike '%' || needle || '%'
        or coalesce(pr.phone,'') ilike '%' || needle || '%'
      )
      order by a.created_at desc
      limit 100
    ) q
  ),'[]'::json);
end;
$function$;

create or replace function public.sh_admin_visit_lookup(p_reference text)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  reference_value text := upper(regexp_replace(coalesce(p_reference,''),'[[:space:]]','','g'));
  result json;
begin
  perform public.sh_admin_require('visits.manage');
  if reference_value='' then raise exception 'Enter a Visit ID'; end if;

  select e.value into result
  from json_array_elements(public.sh_admin_visit_search(reference_value,'all')) as e(value)
  where upper(coalesce(e.value->>'visit_id',e.value->>'public_reference'))=reference_value
     or upper(coalesce(e.value->>'public_reference',''))=reference_value
  limit 1;

  if result is null then raise exception 'No visit matches that ID'; end if;
  return result;
end;
$function$;

revoke all on function public.sh_admin_money_history(text,date,date,text) from public,anon,authenticated;
revoke all on function public.sh_admin_money_lookup(text) from public,anon,authenticated;
revoke all on function public.sh_admin_visit_search(text,text) from public,anon,authenticated;
revoke all on function public.sh_admin_visit_lookup(text) from public,anon,authenticated;
revoke all on function public.sh_my_board() from public,anon,authenticated;

grant execute on function public.sh_admin_money_history(text,date,date,text) to authenticated;
grant execute on function public.sh_admin_money_lookup(text) to authenticated;
grant execute on function public.sh_admin_visit_search(text,text) to authenticated;
grant execute on function public.sh_admin_visit_lookup(text) to authenticated;
grant execute on function public.sh_my_board() to authenticated;

notify pgrst, 'reload schema';
