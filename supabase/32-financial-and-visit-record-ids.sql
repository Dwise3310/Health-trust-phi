-- Sure Health · 32 · durable IDs, financial history, reception lookups
-- IDs are derived from immutable primary keys and created_at, so historical
-- records get stable IDs and future records get IDs in the insert triggers.

alter table public.desk_requests
  add column if not exists withdrawal_id text;

alter table public.wallet_tx
  add column if not exists deposit_id text;

alter table public.appointments
  add column if not exists visit_id text;

update public.desk_requests
set withdrawal_id = 'SHW-' || to_char(created_at at time zone 'UTC','YYYYMMDD')
  || '-' || lpad(id::text,8,'0')
where kind='withdraw' and withdrawal_id is null;

update public.wallet_tx
set deposit_id = 'SHD-' || to_char(created_at at time zone 'UTC','YYYYMMDD')
  || '-' || lpad(id::text,8,'0')
where amount > 0
  and kind in ('deposit','test_credit','bank_deposit','wallet_deposit')
  and deposit_id is null;

update public.appointments
set visit_id = 'SHV-' || to_char(created_at at time zone 'UTC','YYYYMMDD')
  || '-' || lpad(id::text,8,'0')
where visit_id is null;

create unique index if not exists desk_requests_withdrawal_id_uidx
  on public.desk_requests(withdrawal_id)
  where withdrawal_id is not null;

create unique index if not exists wallet_tx_deposit_id_uidx
  on public.wallet_tx(deposit_id)
  where deposit_id is not null;

create unique index if not exists appointments_visit_id_uidx
  on public.appointments(visit_id)
  where visit_id is not null;

create index if not exists desk_requests_withdrawal_date_idx
  on public.desk_requests(kind,created_at desc)
  where kind='withdraw';

create index if not exists wallet_tx_deposit_date_idx
  on public.wallet_tx(kind,created_at desc)
  where deposit_id is not null;

create index if not exists appointments_visit_date_idx
  on public.appointments(created_at desc,scheduled_at desc);

create or replace function public.sh_assign_public_record_id()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
begin
  if tg_table_name = 'desk_requests' then
    if new.kind = 'withdraw' and new.withdrawal_id is null then
      new.withdrawal_id :=
        'SHW-' || to_char(coalesce(new.created_at,now()) at time zone 'UTC','YYYYMMDD')
        || '-' || lpad(new.id::text,8,'0');
    end if;
  elsif tg_table_name = 'wallet_tx' then
    if new.amount > 0
       and new.kind in ('deposit','test_credit','bank_deposit','wallet_deposit')
       and new.deposit_id is null then
      new.deposit_id :=
        'SHD-' || to_char(coalesce(new.created_at,now()) at time zone 'UTC','YYYYMMDD')
        || '-' || lpad(new.id::text,8,'0');
    end if;
  elsif tg_table_name = 'appointments' then
    if new.visit_id is null then
      new.visit_id :=
        'SHV-' || to_char(coalesce(new.created_at,now()) at time zone 'UTC','YYYYMMDD')
        || '-' || lpad(new.id::text,8,'0');
    end if;
  end if;
  return new;
end;
$function$;


drop trigger if exists desk_request_withdrawal_public_id on public.desk_requests;
create trigger desk_request_withdrawal_public_id
before insert on public.desk_requests
for each row execute function public.sh_assign_public_record_id();

drop trigger if exists wallet_tx_deposit_public_id on public.wallet_tx;
create trigger wallet_tx_deposit_public_id
before insert on public.wallet_tx
for each row execute function public.sh_assign_public_record_id();

drop trigger if exists appointments_visit_public_id on public.appointments;
create trigger appointments_visit_public_id
before insert on public.appointments
for each row execute function public.sh_assign_public_record_id();

revoke all on function public.sh_assign_public_record_id()
from public,anon,authenticated;

create or replace function public.sh_my_withdrawal_history()
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Not signed in'; end if;

  return coalesce((
    select json_agg(json_build_object(
      'id',d.id,
      'withdrawal_id',d.withdrawal_id,
      'amount',d.amount,
      'status',d.status,
      'detail',d.detail,
      'at',d.created_at,
      'handled_at',d.handled_at
    ) order by d.created_at desc)
    from public.desk_requests d
    where d.user_id=uid and d.kind='withdraw'
  ),'[]'::json);
end;
$function$;

create or replace function public.sh_admin_financial_history(
  p_query text default null,
  p_from date default null,
  p_to date default null,
  p_type text default 'all'
)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  q text := nullif(btrim(coalesce(p_query,'')),'');
  result json;
begin
  perform public.sh_admin_require('withdrawals.manage');

  if p_type not in ('all','withdrawal','deposit') then
    raise exception 'Unknown financial record type';
  end if;
  if p_from is not null and p_to is not null and p_from>p_to then
    raise exception 'The start date must be before the end date';
  end if;

  select coalesce(json_agg(row_to_json(x) order by x.created_at desc),'[]'::json)
  into result
  from (
    (
      select
        'withdrawal'::text as record_type,
        d.withdrawal_id as record_id,
        d.id as internal_id,
        d.user_id,
        coalesce(pr.full_name,'Member') as member,
        coalesce(au.email,'') as email,
        coalesce(pr.phone,'') as phone,
        coalesce(w.account_number,'') as account_id,
        abs(coalesce(d.amount,0)) as amount,
        case
          when d.status='done' then 'successful'
          when d.status='rejected' then 'rejected'
          when d.status in ('open','confirmed','preparing') then 'pending'
          else lower(d.status)
        end as status,
        d.status as raw_status,
        d.created_at,
        d.handled_at,
        coalesce(handled.full_name,handled_user.email,'') as handled_by,
        coalesce(parsed.bank_name[1],w.bank_name,'') as bank_name,
        coalesce(parsed.account_name[1],w.bank_account_name,'') as bank_account_name,
        coalesce(parsed.bank_account[1],w.bank_account,'') as bank_account,
        d.detail as detail,
        d.reply as note,
        case when d.ref_id ~ '^tx-[0-9]+$'
          then 'HWT-' || lpad(substring(d.ref_id from 4),8,'0')
          else null
        end as transaction_id,
        d.ref_id
      from public.desk_requests d
      left join public.profiles pr on pr.id=d.user_id
      left join auth.users au on au.id=d.user_id
      left join public.wallets w on w.user_id=d.user_id
      left join public.profiles handled on handled.id=d.handled_by
      left join auth.users handled_user on handled_user.id=d.handled_by
      left join lateral (
        select
          regexp_match(coalesce(d.detail,''),'Bank: ([^\n]+)') as bank_name,
          regexp_match(coalesce(d.detail,''),'Account name: ([^\n]+)') as account_name,
          regexp_match(coalesce(d.detail,''),'Account number: ([0-9]{10})') as bank_account
      ) parsed on true
      where d.kind='withdraw'
        and (p_from is null or d.created_at >= p_from::timestamptz)
        and (p_to is null or d.created_at < (p_to + 1)::timestamptz)
        and (
          q is null
          or d.withdrawal_id ilike '%' || q || '%'
          or coalesce(w.account_number,'') ilike '%' || q || '%'
          or coalesce(d.user_id::text,'') ilike '%' || q || '%'
          or coalesce(pr.full_name,'') ilike '%' || q || '%'
          or coalesce(au.email,'') ilike '%' || q || '%'
          or coalesce(pr.phone,'') ilike '%' || q || '%'
          or coalesce(d.detail,'') ilike '%' || q || '%'
          or coalesce(d.ref_id,'') ilike '%' || q || '%'
        )
        and p_type in ('all','withdrawal')
      order by d.created_at desc
      limit 500
    )
    union all
    (
      select
        'deposit'::text as record_type,
        t.deposit_id as record_id,
        t.id as internal_id,
        t.user_id,
        coalesce(pr.full_name,'Member') as member,
        coalesce(au.email,'') as email,
        coalesce(pr.phone,'') as phone,
        coalesce(w.account_number,'') as account_id,
        t.amount as amount,
        case when t.kind='test_credit' then 'test' else 'successful' end as status,
        t.kind as raw_status,
        t.created_at,
        t.created_at as handled_at,
        'System'::text as handled_by,
        ''::text as bank_name,
        ''::text as bank_account_name,
        ''::text as bank_account,
        t.note as detail,
        t.note as note,
        'HWT-' || lpad(t.id::text,8,'0') as transaction_id,
        null::text as ref_id
      from public.wallet_tx t
      left join public.profiles pr on pr.id=t.user_id
      left join auth.users au on au.id=t.user_id
      left join public.wallets w on w.user_id=t.user_id
      where t.deposit_id is not null
        and (p_from is null or t.created_at >= p_from::timestamptz)
        and (p_to is null or t.created_at < (p_to + 1)::timestamptz)
        and (
          q is null
          or t.deposit_id ilike '%' || q || '%'
          or coalesce(w.account_number,'') ilike '%' || q || '%'
          or coalesce(t.user_id::text,'') ilike '%' || q || '%'
          or coalesce(pr.full_name,'') ilike '%' || q || '%'
          or coalesce(au.email,'') ilike '%' || q || '%'
          or coalesce(pr.phone,'') ilike '%' || q || '%'
          or coalesce(t.note,'') ilike '%' || q || '%'
          or ('HWT-' || lpad(t.id::text,8,'0')) ilike '%' || q || '%'
        )
        and p_type in ('all','deposit')
      order by t.created_at desc
      limit 500
    )
  ) x;

  return result;
end;
$function$;

create or replace function public.sh_admin_lookup_withdrawal(p_withdrawal_id text)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  needle text := upper(regexp_replace(coalesce(p_withdrawal_id,''),'[[:space:]]','','g'));
  result json;
begin
  perform public.sh_admin_require('codes.check');
  select json_build_object(
    'record_type','withdrawal',
    'record_id',d.withdrawal_id,
    'internal_id',d.id,
    'user_id',d.user_id,
    'member',coalesce(pr.full_name,'Member'),
    'email',coalesce(au.email,''),
    'phone',coalesce(pr.phone,''),
    'account_id',coalesce(w.account_number,''),
    'amount',abs(coalesce(d.amount,0)),
    'status',case
      when d.status='done' then 'successful'
      when d.status='rejected' then 'rejected'
      when d.status in ('open','confirmed','preparing') then 'pending'
      else lower(d.status)
    end,
    'raw_status',d.status,
    'created_at',d.created_at,
    'handled_at',d.handled_at,
    'handled_by',coalesce(handled.full_name,handled_user.email,''),
    'bank_name',coalesce(parsed.bank_name[1],w.bank_name,''),
    'bank_account_name',coalesce(parsed.account_name[1],w.bank_account_name,''),
    'bank_account',coalesce(parsed.bank_account[1],w.bank_account,''),
    'detail',d.detail,
    'note',d.reply,
    'transaction_id',case when d.ref_id ~ '^tx-[0-9]+$'
      then 'HWT-' || lpad(substring(d.ref_id from 4),8,'0') else null end
  ) into result
  from public.desk_requests d
  left join public.profiles pr on pr.id=d.user_id
  left join auth.users au on au.id=d.user_id
  left join public.wallets w on w.user_id=d.user_id
  left join public.profiles handled on handled.id=d.handled_by
  left join auth.users handled_user on handled_user.id=d.handled_by
  left join lateral (
    select
      regexp_match(coalesce(d.detail,''),'Bank: ([^\n]+)') as bank_name,
      regexp_match(coalesce(d.detail,''),'Account name: ([^\n]+)') as account_name,
      regexp_match(coalesce(d.detail,''),'Account number: ([0-9]{10})') as bank_account
  ) parsed on true
  where d.kind='withdraw' and d.withdrawal_id=needle;

  if result is null then raise exception 'No withdrawal matches that ID'; end if;
  return result;
end;
$function$;

create or replace function public.sh_admin_lookup_deposit(p_deposit_id text)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  needle text := upper(regexp_replace(coalesce(p_deposit_id,''),'[[:space:]]','','g'));
  result json;
begin
  perform public.sh_admin_require('codes.check');
  select json_build_object(
    'record_type','deposit',
    'record_id',t.deposit_id,
    'internal_id',t.id,
    'user_id',t.user_id,
    'member',coalesce(pr.full_name,'Member'),
    'email',coalesce(au.email,''),
    'phone',coalesce(pr.phone,''),
    'account_id',coalesce(w.account_number,''),
    'amount',t.amount,
    'status',case when t.kind='test_credit' then 'test' else 'successful' end,
    'raw_status',t.kind,
    'created_at',t.created_at,
    'handled_at',t.created_at,
    'handled_by','System',
    'bank_name','',
    'bank_account_name','',
    'bank_account','',
    'detail',t.note,
    'note',t.note,
    'transaction_id','HWT-' || lpad(t.id::text,8,'0')
  ) into result
  from public.wallet_tx t
  left join public.profiles pr on pr.id=t.user_id
  left join auth.users au on au.id=t.user_id
  left join public.wallets w on w.user_id=t.user_id
  where t.deposit_id=needle;

  if result is null then raise exception 'No deposit matches that ID'; end if;
  return result;
end;
$function$;

create or replace function public.sh_admin_visit_search(p_query text)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  q text := upper(regexp_replace(coalesce(p_query,''),'[[:space:]]','','g'));
  result json;
begin
  perform public.sh_admin_require('visits.manage');
  if length(q)<2 then raise exception 'Enter at least 2 characters to search'; end if;

  select coalesce(json_agg(row_to_json(x) order by x.created_at desc),'[]'::json)
  into result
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
      a.status,
      a.notes,
      a.created_at,
      d.id as desk_request_id
    from public.appointments a
    left join public.profiles pr on pr.id=a.user_id
    left join auth.users au on au.id=a.user_id
    left join public.wallets w on w.user_id=a.user_id
    left join public.desk_requests d on d.kind='visit' and d.ref_id='visit-' || a.id::text
    where a.visit_id ilike '%' || q || '%'
       or coalesce(w.account_number,'') ilike '%' || q || '%'
       or coalesce(a.user_id::text,'') ilike '%' || q || '%'
       or coalesce(au.email,'') ilike '%' || q || '%'
       or coalesce(pr.full_name,'') ilike '%' || q || '%'
       or coalesce(pr.phone,'') ilike '%' || q || '%'
    order by a.created_at desc
    limit 100
  ) x;

  return result;
end;
$function$;

create or replace function public.sh_admin_pending_counts()
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  if not public.sh_admin_verified() or not public.sh_admin_is_allowed() then
    raise exception 'Authenticator check required';
  end if;

  return json_build_object(
    'withdraw',case when public.sh_admin_can('withdrawals.manage') then
      (select count(*) from public.desk_requests where kind='withdraw' and status='open') else 0 end,
    'visit',case when public.sh_admin_can('visits.manage') then
      (select count(*) from public.desk_requests where kind='visit' and status in ('open','confirmed')) else 0 end,
    'pharmacy',case when public.sh_admin_can('pharmacy.manage') then
      (select count(*) from public.pharmacy_orders where status='open') else 0 end,
    'card',case when public.sh_admin_can('cards.manage') then
      (select count(*) from public.desk_requests where kind='card' and status='open') else 0 end,
    'enquiry',case when public.sh_admin_can('enquiries.reply') then
      (select count(*) from public.desk_requests where kind='enquiry' and status='open') else 0 end,
    'deletion',case when public.sh_admin_can('deletions.manage') then
      (select count(*) from public.desk_requests where kind='deletion' and status='open') else 0 end
  );
end;
$function$;

revoke all on function public.sh_my_withdrawal_history() from public,anon,authenticated;
grant execute on function public.sh_my_withdrawal_history() to authenticated;
revoke all on function public.sh_admin_financial_history(text,date,date,text) from public,anon,authenticated;
grant execute on function public.sh_admin_financial_history(text,date,date,text) to authenticated;
revoke all on function public.sh_admin_lookup_withdrawal(text) from public,anon,authenticated;
grant execute on function public.sh_admin_lookup_withdrawal(text) to authenticated;
revoke all on function public.sh_admin_lookup_deposit(text) from public,anon,authenticated;
grant execute on function public.sh_admin_lookup_deposit(text) to authenticated;
revoke all on function public.sh_admin_visit_search(text) from public,anon,authenticated;
grant execute on function public.sh_admin_visit_search(text) to authenticated;
revoke all on function public.sh_admin_pending_counts() from public,anon,authenticated;
grant execute on function public.sh_admin_pending_counts() to authenticated;
