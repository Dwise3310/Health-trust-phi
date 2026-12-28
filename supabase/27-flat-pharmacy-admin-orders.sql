-- Sure Health · 27 · return flat grouped pharmacy orders to the admin queue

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

revoke all on function public.sh_admin_pharmacy_orders(text)
from public,anon,authenticated;
grant execute on function public.sh_admin_pharmacy_orders(text) to authenticated;
