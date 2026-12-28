-- Sure Health · 35 · merge Visit ID search into the existing status-filtered RPC
-- The project already had sh_admin_visit_search(text,text) with a default status.
-- Remove the new one-argument overload created by migration 32 so RPC lookup is unambiguous.

drop function if exists public.sh_admin_visit_search(text);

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
  if length(needle)<2 then
    raise exception 'Enter at least 2 characters to search';
  end if;

  return coalesce((
    select json_agg(row_to_json(q) order by q.created_at desc)
    from (
      select
        a.id as internal_id,
        a.visit_id,
        a.user_id,
        coalesce(pr.full_name,'Member') as member,
        coalesce(au.email,'') as email,
        coalesce(pr.phone,'') as phone,
        coalesce(w.account_number,'') as account_id,
        a.kind as visit_type,
        a.duration_min,
        a.scheduled_at,
        a.health_cost,
        coalesce(d.status,a.status) as status,
        a.notes,
        a.created_at,
        d.id as desk_request_id
      from public.appointments a
      left join public.profiles pr on pr.id=a.user_id
      left join auth.users au on au.id=a.user_id
      left join public.wallets w on w.user_id=a.user_id
      left join lateral (
        select dr.id,dr.status
        from public.desk_requests dr
        where dr.kind='visit' and dr.ref_id='visit-' || a.id::text
        order by dr.created_at desc
        limit 1
      ) d on true
      where (
        coalesce(p_status,'all')='all'
        or (p_status='open' and coalesce(d.status,a.status) in ('open','confirmed','scheduled'))
        or (p_status='done' and coalesce(d.status,a.status) in ('done','cancelled','rejected'))
        or coalesce(d.status,a.status)=p_status
      )
      and (
        a.visit_id ilike '%' || needle || '%'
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

revoke all on function public.sh_admin_visit_search(text,text) from public,anon,authenticated;
grant execute on function public.sh_admin_visit_search(text,text) to authenticated;

notify pgrst, 'reload schema';
