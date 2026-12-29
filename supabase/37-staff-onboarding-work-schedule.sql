-- Sure Health · 37 · secure staff invitations, work schedule and reception audit
-- Run manually in Supabase SQL Editor after reviewing the deployment plan.
-- No member, wallet, clinical or transaction records are dropped.

alter table public.staff_security
  add column if not exists verified_shift_day date;

alter table public.staff_invites
  add column if not exists access_code_hash text,
  add column if not exists access_code_attempts integer not null default 0,
  add column if not exists access_code_locked_until timestamptz;

create table if not exists public.staff_work_schedule (
  id smallint primary key check (id = 1),
  enabled boolean not null default false,
  timezone_name text not null default 'Africa/Lagos',
  start_time time,
  end_time time,
  weekdays smallint[] not null default array[1,2,3,4,5]::smallint[],
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint staff_work_schedule_weekdays_valid
    check (weekdays <@ array[1,2,3,4,5,6,7]::smallint[])
);

insert into public.staff_work_schedule(id)
values (1)
on conflict (id) do nothing;

alter table public.staff_work_schedule enable row level security;
revoke all on public.staff_work_schedule from public, anon, authenticated;

create or replace function public.sh_admin_schedule_open()
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  s public.staff_work_schedule%rowtype;
  local_now timestamp;
  local_time time;
  local_day integer;
begin
  select * into s from public.staff_work_schedule where id=1;
  if not found or not s.enabled then return true; end if;
  if s.start_time is null or s.end_time is null or cardinality(s.weekdays)=0 then
    return false;
  end if;

  local_now := now() at time zone s.timezone_name;
  local_time := local_now::time;
  local_day := extract(isodow from local_now)::integer;

  if s.start_time < s.end_time then
    return local_day=any(s.weekdays)
      and local_time >= s.start_time
      and local_time < s.end_time;
  end if;

  return (
    local_day=any(s.weekdays) and local_time >= s.start_time
  ) or (
    (case when local_day=1 then 7 else local_day-1 end)=any(s.weekdays)
    and local_time < s.end_time
  );
end;
$function$;

create or replace function public.sh_admin_is_allowed()
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  if auth.uid() is null or public.sh_admin_email() is null then return false; end if;
  if exists (
    select 1 from public.admin_allowlist a
    where lower(a.email)=public.sh_admin_email() and a.active
  ) then return true; end if;
  return exists (
    select 1 from public.staff_assignments s
    where s.user_id=auth.uid() and s.active
  );
end;
$function$;

-- Pending invitations no longer grant desk access just because an email matches.
-- A staff member must authenticate and explicitly redeem the invitation code.
create or replace function public.sh_admin_claim_invites()
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  return;
end;
$function$;

drop function if exists public.sh_admin_invite(text,bigint);

create or replace function public.sh_admin_invite(
  p_email text,
  p_role_id bigint,
  p_access_code text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  em text := lower(trim(p_email));
begin
  if not public.sh_admin_is_super() or not public.sh_admin_verified() then
    raise exception 'Only the verified super admin can invite staff';
  end if;
  if em is null or em !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
    raise exception 'Enter a valid email address';
  end if;
  if length(coalesce(p_access_code,'')) < 12 then
    raise exception 'Access codes must contain at least 12 characters';
  end if;
  if length(p_access_code) > 128 then raise exception 'Access code is too long'; end if;
  if not exists(select 1 from public.roles where id=p_role_id) then
    raise exception 'Pick a role';
  end if;
  if exists(
    select 1 from public.admin_allowlist a
    where lower(a.email)=em and a.active and a.is_super
  ) then
    raise exception 'The super admin account cannot be assigned a staff role';
  end if;
  if exists(
    select 1 from auth.users u join public.staff_assignments s on s.user_id=u.id and s.active
    where lower(u.email)=em
  ) then
    raise exception 'This email already has staff access. Change the role in Staff with access instead.';
  end if;

  delete from public.staff_invites where lower(email)=em and not accepted;
  insert into public.staff_invites(
    email,role_id,invited_by,accepted,access_code_hash,access_code_attempts,access_code_locked_until
  )
  values(
    em,p_role_id,auth.uid(),false,
    extensions.crypt(p_access_code,extensions.gen_salt('bf')),0,null
  );

  perform public.sh_admin_audit('staff_invite_created',em || ' · role ' || p_role_id);
end;
$function$;

create or replace function public.sh_admin_check_staff_invite(
  p_email text,
  p_access_code text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  invite public.staff_invites%rowtype;
  em text := lower(trim(coalesce(p_email,'')));
begin
  if em !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' or length(coalesce(p_access_code,'')) < 12 then
    return false;
  end if;

  select * into invite
  from public.staff_invites
  where lower(email)=em and accepted=false and access_code_hash is not null
  order by created_at desc
  limit 1
  for update;

  if not found or (invite.access_code_locked_until is not null and invite.access_code_locked_until > now()) then
    return false;
  end if;
  if invite.access_code_locked_until is not null and invite.access_code_locked_until <= now() then
    update public.staff_invites set access_code_attempts=0,access_code_locked_until=null where id=invite.id;
    invite.access_code_attempts := 0;
  end if;

  if extensions.crypt(p_access_code,invite.access_code_hash)=invite.access_code_hash then
    update public.staff_invites set access_code_attempts=0,access_code_locked_until=null where id=invite.id;
    return true;
  end if;

  update public.staff_invites
  set access_code_attempts=access_code_attempts+1,
      access_code_locked_until=case when access_code_attempts+1 >= 8 then now()+interval '15 minutes' else access_code_locked_until end
  where id=invite.id;
  return false;
end;
$function$;

create or replace function public.sh_admin_accept_invite(p_access_code text)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  em text := public.sh_admin_email();
  invite public.staff_invites%rowtype;
  nm text;
  new_account boolean := false;
begin
  if auth.uid() is null or em is null then raise exception 'Sign in with the invited email first'; end if;
  select * into invite
  from public.staff_invites
  where lower(email)=em and accepted=false and access_code_hash is not null
  order by created_at desc
  limit 1
  for update;

  if not found then raise exception 'No active invitation exists for this email'; end if;
  if invite.access_code_locked_until is not null and invite.access_code_locked_until > now() then
    raise exception 'Too many incorrect access codes. Try again later.';
  end if;
  if invite.access_code_locked_until is not null and invite.access_code_locked_until <= now() then
    update public.staff_invites set access_code_attempts=0,access_code_locked_until=null where id=invite.id;
    invite.access_code_attempts := 0;
  end if;
  if extensions.crypt(coalesce(p_access_code,''),invite.access_code_hash) <> invite.access_code_hash then
    update public.staff_invites
    set access_code_attempts=access_code_attempts+1,
        access_code_locked_until=case when access_code_attempts+1 >= 8 then now()+interval '15 minutes' else access_code_locked_until end
    where id=invite.id;
    raise exception 'The access code does not match this invitation';
  end if;

  select full_name into nm from public.profiles where id=auth.uid();
  select (u.created_at >= invite.created_at) into new_account from auth.users u where u.id=auth.uid();
  insert into public.profiles(id,full_name,phone,referral_code,role)
  values(auth.uid(),coalesce(nm,split_part(em,'@',1)),'',public.sh_referral_code(),'staff')
  on conflict(id) do nothing;

  if not exists(select 1 from public.wallets where user_id=auth.uid()) then
    insert into public.wallets(user_id,account_number)
    values(auth.uid(),public.sh_account_number());
  end if;

  insert into public.staff_assignments(user_id,role_id,active)
  values(auth.uid(),invite.role_id,true)
  on conflict(user_id) do update set role_id=excluded.role_id,active=true;

  update public.profiles set role='staff' where id=auth.uid() and role='member';
  update public.staff_invites
  set accepted=true,access_code_hash=null,access_code_attempts=0,access_code_locked_until=null
  where id=invite.id;

  insert into public.staff_security(user_id,must_change_password,verified_until,verified_shift_day)
  values(auth.uid(),coalesce(new_account,false),null,null)
  on conflict(user_id) do update
    set must_change_password=excluded.must_change_password,verified_until=null,verified_shift_day=null,failed_count=0,locked_until=null;

  perform public.sh_admin_audit('staff_invite_accepted',em || ' · role ' || invite.role_id);
  return json_build_object('accepted',true,'must_change_password',coalesce(new_account,false));
end;
$function$;

create or replace function public.sh_admin_schedule_snapshot()
returns json
language plpgsql
stable
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare s public.staff_work_schedule%rowtype;
begin
  select * into s from public.staff_work_schedule where id=1;
  return json_build_object(
    'enabled',coalesce(s.enabled,false),
    'timezone',coalesce(s.timezone_name,'Africa/Lagos'),
    'start_time',s.start_time,
    'end_time',s.end_time,
    'weekdays',coalesce(s.weekdays,array[1,2,3,4,5]::smallint[]),
    'open',public.sh_admin_schedule_open()
  );
end;
$function$;

create or replace function public.sh_admin_work_schedule()
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  if not public.sh_admin_is_super() or not public.sh_admin_verified() then
    raise exception 'Only the verified super admin can view work schedule settings';
  end if;
  return public.sh_admin_schedule_snapshot();
end;
$function$;

create or replace function public.sh_admin_save_work_schedule(
  p_enabled boolean,
  p_timezone text,
  p_start_time time,
  p_end_time time,
  p_weekdays smallint[]
)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  tz text := trim(coalesce(p_timezone,''));
begin
  if not public.sh_admin_is_super() or not public.sh_admin_verified() then
    raise exception 'Only the verified super admin can change work schedule settings';
  end if;
  if not exists(select 1 from pg_timezone_names where name=tz) then
    raise exception 'Choose a valid time zone';
  end if;
  if p_enabled and (p_start_time is null or p_end_time is null or p_start_time=p_end_time) then
    raise exception 'Set different opening and closing times';
  end if;
  if p_enabled and (coalesce(cardinality(p_weekdays),0)=0 or not (p_weekdays <@ array[1,2,3,4,5,6,7]::smallint[])) then
    raise exception 'Choose at least one valid working day';
  end if;

  insert into public.staff_work_schedule(id,enabled,timezone_name,start_time,end_time,weekdays,updated_by,updated_at)
  values(1,coalesce(p_enabled,false),tz,p_start_time,p_end_time,coalesce(p_weekdays,array[1,2,3,4,5]::smallint[]),auth.uid(),now())
  on conflict(id) do update set
    enabled=excluded.enabled,timezone_name=excluded.timezone_name,
    start_time=excluded.start_time,end_time=excluded.end_time,
    weekdays=excluded.weekdays,updated_by=excluded.updated_by,updated_at=now();

  update public.staff_security
  set verified_until=null,verified_shift_day=null
  where user_id in (select user_id from public.staff_assignments);

  perform public.sh_admin_audit('work_schedule_updated',
    case when p_enabled then tz || ' · ' || p_start_time::text || '–' || p_end_time::text
    else 'Automatic staff time restriction disabled' end);
  return public.sh_admin_schedule_snapshot();
end;
$function$;

create or replace function public.sh_admin_status()
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  uid uuid := auth.uid();
  em text;
  nm text;
  enabled boolean := false;
  must_change boolean := false;
  schedule_open boolean := true;
begin
  if uid is null then return json_build_object('allowed',false); end if;
  perform public.sh_admin_claim_invites();
  em := public.sh_admin_email();

  if not public.sh_admin_is_allowed() then
    return json_build_object('allowed',false,'email',em);
  end if;

  schedule_open := public.sh_admin_schedule_open();
  if not schedule_open and not public.sh_admin_is_super() then
    update public.staff_security set verified_until=null,verified_shift_day=null
    where user_id=uid and verified_until is not null;
    if found then
      perform public.sh_admin_audit('staff_schedule_logout','Automatic sign-out at scheduled closing time');
    end if;
  end if;

  select full_name into nm from public.profiles where id=uid;
  select coalesce(totp_enabled,false),coalesce(must_change_password,false)
  into enabled,must_change
  from public.staff_security
  where user_id=uid;

  return json_build_object(
    'allowed',true,
    'super',public.sh_admin_is_super(),
    'email',em,
    'name',coalesce(nm,'Staff'),
    'permissions',public.sh_admin_perms(),
    'totp_enabled',coalesce(enabled,false),
    'verified',public.sh_admin_verified(),
    'must_change_password',coalesce(must_change,false),
    'schedule_open',schedule_open,
    'schedule',public.sh_admin_schedule_snapshot()
  );
end;
$function$;

create or replace function public.sh_admin_require(p_perm text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  if not public.sh_admin_is_allowed() then raise exception 'This door is for hospital staff'; end if;
  if not public.sh_admin_is_super() and not public.sh_admin_schedule_open() then
    raise exception 'The staff desk is outside its scheduled working hours';
  end if;
  if not public.sh_admin_verified() then raise exception 'Enter your authenticator code first'; end if;
  if not public.sh_admin_can(p_perm) then raise exception 'Your role cannot do that'; end if;
end;
$function$;

create or replace function public.sh_admin_enroll_totp()
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  uid uuid := auth.uid();
  em text;
  secret text;
  enabled boolean;
begin
  if uid is null or not public.sh_admin_is_allowed() then raise exception 'This door is for hospital staff'; end if;
  if not public.sh_admin_is_super() and not public.sh_admin_schedule_open() then
    raise exception 'The staff desk is outside its scheduled working hours';
  end if;
  em := public.sh_admin_email();
  insert into public.staff_security(user_id) values(uid) on conflict(user_id) do nothing;
  select totp_secret,totp_enabled into secret,enabled from public.staff_security where user_id=uid;
  if enabled then raise exception 'Authenticator is already on. Enter the current code.'; end if;
  if secret is null or secret='' then
    secret := public.sh_random_base32(32);
    update public.staff_security set totp_secret=secret where user_id=uid;
  end if;
  return json_build_object(
    'secret',secret,
    'otpauth','otpauth://totp/Sure%20Health:' || replace(em,'@','%40')
      || '?secret=' || secret || '&issuer=Sure%20Health&digits=6&period=30'
  );
end;
$function$;

create or replace function public.sh_admin_confirm_totp(p_code text)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  if not public.sh_admin_is_allowed() then raise exception 'This door is for hospital staff'; end if;
  if not public.sh_admin_is_super() and not public.sh_admin_schedule_open() then
    raise exception 'The staff desk is outside its scheduled working hours';
  end if;
  perform public.sh_admin_check_code(p_code);
  update public.staff_security set totp_enabled=true,verified_until=now()+interval '12 hours',verified_shift_day=public.sh_admin_current_shift_day()
  where user_id=auth.uid();
  perform public.sh_admin_audit('totp_on','Authenticator turned on');
  return public.sh_admin_status();
end;
$function$;

create or replace function public.sh_admin_verify_totp(p_code text)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  if not public.sh_admin_is_allowed() then raise exception 'This door is for hospital staff'; end if;
  if not public.sh_admin_is_super() and not public.sh_admin_schedule_open() then
    raise exception 'The staff desk is outside its scheduled working hours';
  end if;
  if not exists(select 1 from public.staff_security where user_id=auth.uid() and totp_enabled) then
    raise exception 'Set up the authenticator first';
  end if;
  perform public.sh_admin_check_code(p_code);
  update public.staff_security set verified_until=now()+interval '12 hours',verified_shift_day=public.sh_admin_current_shift_day() where user_id=auth.uid();
  perform public.sh_admin_audit('totp_ok','Staff desk unlocked');
  return public.sh_admin_status();
end;
$function$;

create or replace function public.sh_admin_lookup_card(p_code text)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  result json;
  needle text := upper(trim(p_code));
begin
  perform public.sh_admin_require('codes.check');
  select json_build_object(
    'code',c.public_code,'type',c.card_type,'cost',c.health_cost,'status',c.status,
    'issued_at',c.created_at,'member',coalesce(pr.full_name,'Member'),
    'email',coalesce(au.email,''),'phone',coalesce(pr.phone,''),'tier',coalesce(sub.tier,'none')
  ) into result
  from public.appointment_cards c
  join public.profiles pr on pr.id=c.user_id
  left join auth.users au on au.id=c.user_id
  left join lateral (
    select s.tier from public.subscriptions s
    where s.user_id=c.user_id and s.active order by s.started_at desc limit 1
  ) sub on true
  where upper(c.public_code)=needle;

  if result is null then raise exception 'No appointment card matches that code'; end if;
  return result;
end;
$function$;

create or replace function public.sh_admin_audit_reception(p_action text,p_details text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  perform public.sh_admin_require('codes.check');
  if p_action not in ('lookup','print','download','qr_scan') then
    raise exception 'Unsupported reception audit action';
  end if;
  perform public.sh_admin_audit('reception_' || p_action,left(coalesce(p_details,''),400));
end;
$function$;

create or replace function public.sh_admin_reception_activity()
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  perform public.sh_admin_require('codes.check');
  return coalesce((
    select json_agg(json_build_object(
      'action',a.action,'details',a.details,'at',a.created_at
    ) order by a.created_at desc)
    from (
      select action,details,created_at
      from public.audit_log
      where actor_id=auth.uid()
        and (action like 'reception_%' or action='code_use')
      order by created_at desc
      limit 100
    ) a
  ),'[]'::json);
end;
$function$;

revoke all on function public.sh_admin_invite(text,bigint,text) from public,anon,authenticated;
grant execute on function public.sh_admin_invite(text,bigint,text) to authenticated;
revoke all on function public.sh_admin_check_staff_invite(text,text) from public,anon,authenticated;
grant execute on function public.sh_admin_check_staff_invite(text,text) to anon,authenticated;
revoke all on function public.sh_admin_accept_invite(text) from public,anon,authenticated;
grant execute on function public.sh_admin_accept_invite(text) to authenticated;
revoke all on function public.sh_admin_work_schedule() from public,anon,authenticated;
grant execute on function public.sh_admin_work_schedule() to authenticated;
revoke all on function public.sh_admin_save_work_schedule(boolean,text,time,time,smallint[]) from public,anon,authenticated;
grant execute on function public.sh_admin_save_work_schedule(boolean,text,time,time,smallint[]) to authenticated;
revoke all on function public.sh_admin_audit_reception(text,text) from public,anon,authenticated;
grant execute on function public.sh_admin_audit_reception(text,text) to authenticated;
revoke all on function public.sh_admin_reception_activity() from public,anon,authenticated;
grant execute on function public.sh_admin_reception_activity() to authenticated;

-- Existing staff role changes remain distinct from creating a new invitation.
create or replace function public.sh_admin_set_staff_role(p_email text,p_role_id bigint)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  target uuid;
  em text := lower(trim(p_email));
begin
  if not public.sh_admin_is_super() or not public.sh_admin_verified() then
    raise exception 'Only the verified super admin can change staff roles';
  end if;
  if not exists(select 1 from public.roles where id=p_role_id) then
    raise exception 'Choose a valid role';
  end if;
  select u.id into target
  from auth.users u
  join public.staff_assignments s on s.user_id=u.id
  where lower(u.email)=em;
  if target is null then raise exception 'Staff account not found'; end if;
  if exists(select 1 from public.admin_allowlist a join auth.users u on lower(u.email)=lower(a.email) where u.id=target and a.is_super) then
    raise exception 'The super admin role cannot be changed here';
  end if;
  update public.staff_assignments set role_id=p_role_id where user_id=target;
  update public.staff_security set verified_until=null,verified_shift_day=null where user_id=target;
  perform public.sh_admin_audit('staff_role_changed',em || ' · role ' || p_role_id);
end;
$function$;

create or replace function public.sh_admin_finish_password_change()
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  if auth.uid() is null or not public.sh_admin_is_allowed() then
    raise exception 'Staff access is not active';
  end if;
  if not public.sh_admin_is_super() and not public.sh_admin_schedule_open() then
    raise exception 'The staff desk is outside its scheduled working hours';
  end if;
  update public.staff_security
  set must_change_password=false,verified_until=case when totp_enabled and verified_until>now() then verified_until else null end,verified_shift_day=case when totp_enabled and verified_until>now() then verified_shift_day else null end
  where user_id=auth.uid() and must_change_password=true;
  if not found then raise exception 'No temporary password change is pending'; end if;
  perform public.sh_admin_audit('staff_password_changed','Temporary access code replaced');
end;
$function$;

revoke all on function public.sh_admin_set_staff_role(text,bigint) from public,anon,authenticated;
grant execute on function public.sh_admin_set_staff_role(text,bigint) to authenticated;

-- Reception can verify a Visit ID without granting the wider Visits management tab.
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
  if public.sh_admin_can('codes.check') then
    perform public.sh_admin_require('codes.check');
  else
    perform public.sh_admin_require('visits.manage');
  end if;
  if p_status not in ('all','open','done','scheduled','confirmed','cancelled','rejected') then
    raise exception 'Unknown visit status filter';
  end if;
  if needle <> '' and length(needle)<2 then raise exception 'Enter at least 2 characters to search'; end if;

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
        order by dr.created_at desc limit 1
      ) d on true
      left join lateral (
        select s.tier from public.subscriptions s
        where s.user_id=a.user_id and s.active and s.expires_at>now()
        order by s.started_at desc limit 1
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
  if public.sh_admin_can('codes.check') then
    perform public.sh_admin_require('codes.check');
  else
    perform public.sh_admin_require('visits.manage');
  end if;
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

-- Central permission helper also enforces the working-hours gate. This covers
-- older staff RPCs that call sh_admin_can directly instead of sh_admin_require.
create or replace function public.sh_admin_can(p_perm text)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  if not public.sh_admin_is_allowed() or not public.sh_admin_verified() then return false; end if;
  if not public.sh_admin_is_super() and not public.sh_admin_schedule_open() then return false; end if;
  if public.sh_admin_is_super() then return true; end if;
  return exists(
    select 1
    from public.staff_assignments s
    join public.role_permissions p on p.role_id=s.role_id
    where s.user_id=auth.uid() and s.active and p.permission=p_perm
  );
end;
$function$;

create or replace function public.sh_admin_lock()
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  if auth.uid() is null then return; end if;
  update public.staff_security set verified_until=null,verified_shift_day=null
  where user_id=auth.uid() and verified_until is not null;
  if found then
    perform public.sh_admin_audit('staff_desk_locked','Staff desk session locked');
  end if;
end;
$function$;

-- Accepted invitation history does not permanently pin a custom role in place.
create or replace function public.sh_admin_delete_role(p_role_id bigint)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  role_name text;
begin
  if not public.sh_admin_is_super() or not public.sh_admin_verified() then
    raise exception 'Only the verified super admin can delete roles';
  end if;
  select name into role_name from public.roles where id=p_role_id for update;
  if role_name is null then raise exception 'Role not found'; end if;
  if role_name in ('Reception','Pharmacy','Clinician','Finance') then
    raise exception 'Built-in roles cannot be deleted';
  end if;
  if exists(select 1 from public.staff_assignments where role_id=p_role_id) then
    raise exception 'Reassign or revoke every staff member using this role first';
  end if;
  if exists(select 1 from public.staff_invites where role_id=p_role_id and accepted=false) then
    raise exception 'Cancel pending invitations using this role first';
  end if;

  delete from public.staff_invites where role_id=p_role_id and accepted=true;
  delete from public.role_permissions where role_id=p_role_id;
  delete from public.roles where id=p_role_id;
  perform public.sh_admin_audit('role_delete',role_name);
end;
$function$;

-- Disable the legacy direct-provision path. All new staff must redeem a hashed,
-- one-time invitation code through the new onboarding flow.
create or replace function public.sh_admin_provision(p_email text,p_password text,p_role_id bigint)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  raise exception 'Direct staff provisioning is disabled. Create an invitation with sh_admin_invite and a one-time access code.';
end;
$function$;

-- Schedule helpers are internal implementation details; only the guarded
-- super-admin RPC exposes the configuration.
revoke all on function public.sh_admin_schedule_open() from public,anon,authenticated;
revoke all on function public.sh_admin_schedule_snapshot() from public,anon,authenticated;

-- Return explicit built-in-role and invitation state for the redesigned Roles UI.
create or replace function public.sh_admin_roles()
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  if not public.sh_admin_is_super() then raise exception 'Staff management is reserved for the super admin'; end if;
  perform public.sh_admin_require('roles.manage');
  return json_build_object(
    'roles',coalesce((
      select json_agg(json_build_object(
        'id',r.id,
        'name',r.name,
        'system',r.name in ('Reception','Pharmacy','Clinician','Finance'),
        'permissions',coalesce((
          select json_agg(p.permission order by p.permission)
          from public.role_permissions p where p.role_id=r.id
        ),'[]'::json)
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
        'totp_enabled',coalesce(ss.totp_enabled,false),
        'must_change_password',coalesce(ss.must_change_password,false)
      ) order by pr.full_name)
      from public.staff_assignments s
      join public.roles r on r.id=s.role_id
      join public.profiles pr on pr.id=s.user_id
      left join auth.users au on au.id=s.user_id
      left join public.staff_security ss on ss.user_id=s.user_id
    ),'[]'::json),
    'invites',coalesce((
      select json_agg(json_build_object(
        'id',i.id,'email',i.email,'role_name',r.name,
        'accepted',i.accepted,'created_at',i.created_at,
        'access_code_ready',i.access_code_hash is not null
      ) order by i.created_at desc)
      from public.staff_invites i
      join public.roles r on r.id=i.role_id
    ),'[]'::json)
  );
end;
$function$;

create or replace function public.sh_admin_current_shift_day()
returns date
language plpgsql
stable
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  s public.staff_work_schedule%rowtype;
  local_now timestamp;
begin
  select * into s from public.staff_work_schedule where id=1;
  if not found or not s.enabled or s.start_time is null or s.end_time is null then return null; end if;
  local_now := now() at time zone s.timezone_name;
  if s.start_time >= s.end_time and local_now::time < s.end_time then
    return local_now::date - 1;
  end if;
  return local_now::date;
end;
$function$;

create or replace function public.sh_admin_verified()
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  security_row public.staff_security%rowtype;
  schedule_enabled boolean := false;
  current_shift date;
begin
  if not public.sh_admin_is_allowed() then return false; end if;
  select * into security_row
  from public.staff_security
  where user_id=auth.uid();
  if not found or not security_row.totp_enabled or security_row.verified_until is null or security_row.verified_until <= now() then
    return false;
  end if;
  if public.sh_admin_is_super() then return true; end if;

  select enabled into schedule_enabled from public.staff_work_schedule where id=1;
  if coalesce(schedule_enabled,false) then
    if not public.sh_admin_schedule_open() then return false; end if;
    current_shift := public.sh_admin_current_shift_day();
    if security_row.verified_shift_day is distinct from current_shift then return false; end if;
  end if;
  return true;
end;
$function$;

create or replace function public.sh_admin_set_staff(p_user_id uuid,p_active boolean)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  if not public.sh_admin_is_super() or not public.sh_admin_verified() then
    raise exception 'Only the verified super admin can change staff access';
  end if;
  if exists(select 1 from public.admin_allowlist a join auth.users u on lower(u.email)=lower(a.email) where u.id=p_user_id and a.is_super) then
    raise exception 'The super admin access cannot be paused here';
  end if;
  update public.staff_assignments set active=p_active where user_id=p_user_id;
  if not found then raise exception 'Staff access not found'; end if;
  update public.staff_security set verified_until=null,verified_shift_day=null where user_id=p_user_id;
  perform public.sh_admin_audit('staff_active',p_user_id::text || ' ' || case when p_active then 'restored' else 'paused' end);
end;
$function$;

revoke all on function public.sh_admin_current_shift_day() from public,anon,authenticated;

-- Refresh PostgREST's function catalogue after this migration is applied.
notify pgrst, 'reload schema';


-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Authentication hardening: bounded failed-attempt lockouts.
-- Staff TOTP: 5 consecutive failures => 15-minute lock.
-- Invitation codes: 5 consecutive failures => 30-minute lock.
-- Return structured failures rather than raising after counter updates:
-- PostgreSQL rolls back writes in a statement that raises an exception.
-- Row locks serialize concurrent attempts.
-- ---------------------------------------------------------------------------

create or replace function public.sh_admin_check_code_limited(p_code text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  uid uuid := auth.uid();
  secret text;
  fails integer;
  locked timestamptz;
begin
  if uid is null then return false; end if;

  select totp_secret,failed_count,locked_until
    into secret,fails,locked
  from public.staff_security
  where user_id=uid
  for update;

  if not found or secret is null or secret='' then return false; end if;
  if locked is not null and locked>now() then return false; end if;

  if locked is not null and locked<=now() then
    fails:=0;
    update public.staff_security set failed_count=0,locked_until=null where user_id=uid;
  end if;

  if coalesce(p_code,'') !~ '^[0-9]{6}$' or not public.sh_totp_match(secret,p_code) then
    fails:=coalesce(fails,0)+1;
    update public.staff_security
    set failed_count=fails,
        locked_until=case when fails>=5 then now()+interval '15 minutes' else null end
    where user_id=uid;
    return false;
  end if;

  update public.staff_security set failed_count=0,locked_until=null where user_id=uid;
  return true;
end;
$function$;

create or replace function public.sh_admin_confirm_totp(p_code text)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  if not public.sh_admin_is_allowed() then raise exception 'This door is for hospital staff'; end if;
  if not public.sh_admin_is_super() and not public.sh_admin_schedule_open() then
    raise exception 'The staff desk is outside its scheduled working hours';
  end if;
  if not public.sh_admin_check_code_limited(p_code) then
    return (public.sh_admin_status()::jsonb || jsonb_build_object('message','Authenticator code is incorrect or temporarily locked. Five failed attempts trigger a 15-minute lock.'))::json;
  end if;
  update public.staff_security
  set totp_enabled=true,verified_until=now()+interval '12 hours',verified_shift_day=public.sh_admin_current_shift_day()
  where user_id=auth.uid();
  perform public.sh_admin_audit('totp_on','Authenticator turned on');
  return public.sh_admin_status();
end;
$function$;

create or replace function public.sh_admin_verify_totp(p_code text)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  if not public.sh_admin_is_allowed() then raise exception 'This door is for hospital staff'; end if;
  if not public.sh_admin_is_super() and not public.sh_admin_schedule_open() then
    raise exception 'The staff desk is outside its scheduled working hours';
  end if;
  if not exists(select 1 from public.staff_security where user_id=auth.uid() and totp_enabled) then
    raise exception 'Set up the authenticator first';
  end if;
  if not public.sh_admin_check_code_limited(p_code) then
    return (public.sh_admin_status()::jsonb || jsonb_build_object('message','Authenticator code is incorrect or temporarily locked. Five failed attempts trigger a 15-minute lock.'))::json;
  end if;
  update public.staff_security
  set verified_until=now()+interval '12 hours',verified_shift_day=public.sh_admin_current_shift_day()
  where user_id=auth.uid();
  perform public.sh_admin_audit('totp_ok','Staff desk unlocked');
  return public.sh_admin_status();
end;
$function$;

create or replace function public.sh_admin_rotate_staff_code(p_email text,p_totp text)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  em text:=lower(trim(p_email));
  target uuid;
  access_code text;
begin
  if not public.sh_admin_is_super() or not public.sh_admin_verified() then
    raise exception 'Only a verified super admin can rotate staff access';
  end if;
  if not public.sh_admin_check_code_limited(p_totp) then
    return json_build_object('ok',false,'error','Authenticator code is incorrect or temporarily locked. Five failed attempts trigger a 15-minute lock.');
  end if;

  select u.id into target
  from auth.users u
  join public.staff_assignments s on s.user_id=u.id and s.active
  where lower(u.email)=em;

  if target is null then raise exception 'An active staff account with that email was not found'; end if;
  if target=auth.uid() then raise exception 'You cannot rotate your own staff code here'; end if;

  access_code:='SH-' || encode(extensions.gen_random_bytes(18),'hex');
  update auth.users
  set encrypted_password=extensions.crypt(access_code,extensions.gen_salt('bf')),updated_at=now()
  where id=target;

  insert into public.staff_security(user_id,must_change_password)
  values(target,true)
  on conflict(user_id) do update
  set must_change_password=true,verified_until=null,verified_shift_day=null,failed_count=0,locked_until=null;

  perform public.sh_admin_audit('staff_access_code_rotated',em);
  return json_build_object('ok',true,'email',em,'access_code',access_code);
end;
$function$;

create or replace function public.sh_admin_check_staff_invite(p_email text,p_access_code text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  invite public.staff_invites%rowtype;
  em text:=lower(trim(coalesce(p_email,'')));
  attempts integer;
begin
  if em !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
     or length(coalesce(p_access_code,''))<12
     or length(coalesce(p_access_code,''))>128 then
    return false;
  end if;

  select * into invite
  from public.staff_invites
  where lower(email)=em and accepted=false and access_code_hash is not null
  order by created_at desc
  limit 1
  for update;

  if not found then return false; end if;
  if invite.access_code_locked_until is not null and invite.access_code_locked_until>now() then return false; end if;

  if invite.access_code_locked_until is not null and invite.access_code_locked_until<=now() then
    update public.staff_invites set access_code_attempts=0,access_code_locked_until=null where id=invite.id;
    invite.access_code_attempts:=0;
  end if;

  if extensions.crypt(p_access_code,invite.access_code_hash)=invite.access_code_hash then
    update public.staff_invites set access_code_attempts=0,access_code_locked_until=null where id=invite.id;
    return true;
  end if;

  attempts:=coalesce(invite.access_code_attempts,0)+1;
  update public.staff_invites
  set access_code_attempts=attempts,
      access_code_locked_until=case when attempts>=5 then now()+interval '30 minutes' else null end
  where id=invite.id;
  return false;
end;
$function$;

create or replace function public.sh_admin_accept_invite(p_access_code text)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  em text:=public.sh_admin_email();
  invite public.staff_invites%rowtype;
  nm text;
  new_account boolean:=false;
  attempts integer;
begin
  if auth.uid() is null or em is null then raise exception 'Sign in with the invited email first'; end if;

  select * into invite
  from public.staff_invites
  where lower(email)=em and accepted=false and access_code_hash is not null
  order by created_at desc
  limit 1
  for update;

  if not found then return json_build_object('accepted',false,'error','No active invitation exists for this email'); end if;
  if invite.access_code_locked_until is not null and invite.access_code_locked_until>now() then
    return json_build_object('accepted',false,'error','Too many incorrect access codes. Try again after the 30-minute lock expires.');
  end if;
  if invite.access_code_locked_until is not null and invite.access_code_locked_until<=now() then
    update public.staff_invites set access_code_attempts=0,access_code_locked_until=null where id=invite.id;
    invite.access_code_attempts:=0;
  end if;

  if length(coalesce(p_access_code,''))<12
     or extensions.crypt(coalesce(p_access_code,''),invite.access_code_hash)<>invite.access_code_hash then
    attempts:=coalesce(invite.access_code_attempts,0)+1;
    update public.staff_invites
    set access_code_attempts=attempts,
        access_code_locked_until=case when attempts>=5 then now()+interval '30 minutes' else null end
    where id=invite.id;
    return json_build_object('accepted',false,'error',case when attempts>=5
      then 'Five incorrect invitation codes. This invitation is locked for 30 minutes.'
      else 'The access code does not match this invitation' end);
  end if;

  select full_name into nm from public.profiles where id=auth.uid();
  select (u.created_at>=invite.created_at) into new_account from auth.users u where u.id=auth.uid();

  insert into public.profiles(id,full_name,phone,referral_code,role)
  values(auth.uid(),coalesce(nm,split_part(em,'@',1)),'',public.sh_referral_code(),'staff')
  on conflict(id) do nothing;

  if not exists(select 1 from public.wallets where user_id=auth.uid()) then
    insert into public.wallets(user_id,account_number) values(auth.uid(),public.sh_account_number());
  end if;

  insert into public.staff_assignments(user_id,role_id,active)
  values(auth.uid(),invite.role_id,true)
  on conflict(user_id) do update set role_id=excluded.role_id,active=true;

  update public.profiles set role='staff' where id=auth.uid() and role='member';
  update public.staff_invites
  set accepted=true,access_code_hash=null,access_code_attempts=0,access_code_locked_until=null
  where id=invite.id;

  insert into public.staff_security(user_id,must_change_password,verified_until,verified_shift_day)
  values(auth.uid(),coalesce(new_account,false),null,null)
  on conflict(user_id) do update
  set must_change_password=excluded.must_change_password,verified_until=null,verified_shift_day=null,failed_count=0,locked_until=null;

  perform public.sh_admin_audit('staff_invite_accepted',em || ' · role ' || invite.role_id);
  return json_build_object('accepted',true,'must_change_password',coalesce(new_account,false));
end;
$function$;

revoke all on function public.sh_admin_check_code(text) from public,anon,authenticated;
revoke all on function public.sh_admin_check_code_limited(text) from public,anon,authenticated;
revoke all on function public.sh_admin_check_staff_invite(text,text) from public;
grant execute on function public.sh_admin_check_staff_invite(text,text) to anon,authenticated;
revoke all on function public.sh_admin_accept_invite(text) from public,anon;
grant execute on function public.sh_admin_accept_invite(text) to authenticated;

notify pgrst,'reload schema';
