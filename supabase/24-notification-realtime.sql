-- Sure Health · 24 · publish member notification changes to Realtime
-- Row access is still constrained by notifications RLS (owner-only SELECT).

do $publication$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname='supabase_realtime'
      and schemaname='public'
      and tablename='notifications'
  ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end;
$publication$;
