-- Sure Health · 34 · include public Visit IDs in the standard admin visit queue

create or replace function public.sh_admin_queue_with_ids(
  p_kind text,
  p_status text default 'open'
)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  if p_kind <> 'visit' then
    raise exception 'This queue only enriches visit records';
  end if;
  perform public.sh_admin_require('visits.manage');

  return coalesce((
    select json_agg(
      (row.data::jsonb || jsonb_build_object('visit_id',a.visit_id))
      order by row.ordinality
    )
    from json_array_elements(
      coalesce(public.sh_admin_queue('visit',p_status),'[]'::json)
    ) with ordinality as row(data,ordinality)
    left join public.desk_requests d
      on d.id=(row.data->>'id')::bigint
    left join public.appointments a
      on d.ref_id ~ '^visit-[0-9]+$'
     and a.id=substring(d.ref_id from 7)::bigint
  ),'[]'::json);
end;
$function$;

revoke all on function public.sh_admin_queue_with_ids(text,text) from public,anon,authenticated;
grant execute on function public.sh_admin_queue_with_ids(text,text) to authenticated;
