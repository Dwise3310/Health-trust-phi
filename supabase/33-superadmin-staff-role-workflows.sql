-- Sure Health · 33 · super-admin role controls and staff access recovery
-- Staff join with their own verified email and password. A reset code is a
-- temporary password and is only returned after a fresh TOTP check.

alter table public.staff_security
  add column if not exists must_change_password boolean not null default false;

create or replace function public.sh_admin_roles()
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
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
        'totp_enabled',coalesce(sec.totp_enabled,false),
        'must_change_password',coalesce(sec.must_change_password,false)
      ) order by pr.full_name)
      from public.staff_assignments s
      join public.roles r on r.id=s.role_id
      join public.profiles pr on pr.id=s.user_id
      left join auth.users au on au.id=s.user_id
      left join public.staff_security sec on sec.user_id=s.user_id
    ),'[]'::json),
    'invites',coalesce((
      select json_agg(json_build_object(
        'id',i.id,
        'email',i.email,
        'role_name',r.name,
        'accepted',i.accepted,
        'created_at',i.created_at
      ) order by i.created_at desc)
      from public.staff_invites i
      join public.roles r on r.id=i.role_id
    ),'[]'::json)
  );
end;
$function$;

create or replace function public.sh_admin_invite(p_email text,p_role_id bigint)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  em text := lower(trim(p_email));
  uid uuid;
  invite_id bigint;
begin
  if not public.sh_admin_is_super() or not public.sh_admin_verified() then
    raise exception 'Only the verified super admin can invite staff';
  end if;
  if em is null or em !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
    raise exception 'Enter a valid email address';
  end if;
  if not exists(select 1 from public.roles where id=p_role_id) then
    raise exception 'Pick a role';
  end if;
  if exists(select 1 from public.admin_allowlist where lower(email)=em and active and is_super) then
    raise exception 'The super admin account cannot be assigned a staff role';
  end if;

  delete from public.staff_invites where lower(email)=em and not accepted;
  insert into public.staff_invites(email,role_id,invited_by,accepted)
  values(em,p_role_id,auth.uid(),false)
  returning id into invite_id;

  select id into uid from auth.users where lower(email)=em;
  if uid is not null and exists(select 1 from public.profiles where id=uid) then
    insert into public.staff_assignments(user_id,role_id,active)
    values(uid,p_role_id,true)
    on conflict(user_id) do update set role_id=excluded.role_id,active=true;
    update public.staff_invites set accepted=true where id=invite_id;
    update public.profiles set role='staff' where id=uid and role='member';
  end if;

  perform public.sh_admin_audit(
    'staff_invite',
    em || ' assigned to role ' || p_role_id || case when uid is null then ' · pending signup' else ' · existing account' end
  );
end;
$function$;

create or replace function public.sh_admin_create_role(p_name text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare nm text := trim(coalesce(p_name,''));
begin
  if not public.sh_admin_is_super() or not public.sh_admin_verified() then
    raise exception 'Only the verified super admin can create roles';
  end if;
  if length(nm)<2 or length(nm)>60 then raise exception 'Role names must be 2–60 characters'; end if;
  if lower(nm) in ('reception','pharmacy','clinician','finance') then
    raise exception 'That name is reserved for a built-in role';
  end if;
  insert into public.roles(name) values(nm);
  perform public.sh_admin_audit('role_create',nm);
end;
$function$;

create or replace function public.sh_admin_set_permission(p_role_id bigint,p_permission text,p_on boolean)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  allowed text[] := array[
    'analytics.view','withdrawals.manage','visits.manage','pharmacy.manage',
    'cards.manage','enquiries.reply','deletions.manage','codes.check',
    'patients.view','records.write','roles.manage','notifications.manage',
    'branding.manage','audit.view'
  ];
begin
  if not public.sh_admin_is_super() or not public.sh_admin_verified() then
    raise exception 'Only the verified super admin can edit role permissions';
  end if;
  if not (p_permission=any(allowed)) then raise exception 'Unknown permission'; end if;
  if not exists(select 1 from public.roles where id=p_role_id) then raise exception 'Role not found'; end if;

  if p_on then
    insert into public.role_permissions(role_id,permission)
    values(p_role_id,p_permission)
    on conflict(role_id,permission) do nothing;
  else
    delete from public.role_permissions where role_id=p_role_id and permission=p_permission;
  end if;
  perform public.sh_admin_audit(
    'role_permission',
    'role ' || p_role_id || ' ' || p_permission || ' ' || case when p_on then 'enabled' else 'disabled' end
  );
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
  perform public.sh_admin_audit('staff_active',p_user_id::text || ' ' || case when p_active then 'restored' else 'paused' end);
end;
$function$;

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
  if exists(select 1 from public.staff_invites where role_id=p_role_id) then
    raise exception 'Cancel pending invitations using this role first';
  end if;

  delete from public.role_permissions where role_id=p_role_id;
  delete from public.roles where id=p_role_id;
  perform public.sh_admin_audit('role_delete',role_name);
end;
$function$;

create or replace function public.sh_admin_cancel_invite(p_invite_id bigint)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  invite_email text;
begin
  if not public.sh_admin_is_super() or not public.sh_admin_verified() then
    raise exception 'Only the verified super admin can cancel invitations';
  end if;
  delete from public.staff_invites
  where id=p_invite_id and accepted=false
  returning email into invite_email;
  if invite_email is null then raise exception 'Pending invitation not found'; end if;
  perform public.sh_admin_audit('staff_invite_cancel',invite_email);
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
begin
  if uid is null then return json_build_object('allowed',false); end if;
  perform public.sh_admin_claim_invites();
  em := public.sh_admin_email();

  if not public.sh_admin_is_allowed() then
    return json_build_object('allowed',false,'email',em);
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
    'must_change_password',coalesce(must_change,false)
  );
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
  update public.staff_security
  set must_change_password=false,
      verified_until=null
  where user_id=auth.uid() and must_change_password=true;
  if not found then raise exception 'No temporary password change is pending'; end if;
  perform public.sh_admin_audit('staff_password_changed','Temporary access code replaced');
end;
$function$;

create or replace function public.sh_admin_rotate_staff_code(p_email text,p_totp text)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  em text := lower(trim(p_email));
  target uuid;
  access_code text;
begin
  if not public.sh_admin_is_super() or not public.sh_admin_verified() then
    raise exception 'Only a verified super admin can rotate staff access';
  end if;
  perform public.sh_admin_check_code(p_totp);

  select u.id into target
  from auth.users u
  join public.staff_assignments s on s.user_id=u.id and s.active
  where lower(u.email)=em;

  if target is null then raise exception 'An active staff account with that email was not found'; end if;
  if public.sh_admin_is_super() and target=auth.uid() then raise exception 'You cannot rotate your own staff code here'; end if;

  access_code := 'SH-' || encode(extensions.gen_random_bytes(18),'hex');

  update auth.users
  set encrypted_password=extensions.crypt(access_code,extensions.gen_salt('bf')),
      updated_at=now()
  where id=target;

  insert into public.staff_security(user_id,must_change_password)
  values(target,true)
  on conflict(user_id) do update
    set must_change_password=true,
        verified_until=null,
        failed_count=0,
        locked_until=null;

  perform public.sh_admin_audit('staff_access_code_rotated',em);
  return json_build_object('email',em,'access_code',access_code);
end;
$function$;

revoke all on function public.sh_admin_delete_role(bigint) from public,anon,authenticated;
grant execute on function public.sh_admin_delete_role(bigint) to authenticated;
revoke all on function public.sh_admin_cancel_invite(bigint) from public,anon,authenticated;
grant execute on function public.sh_admin_cancel_invite(bigint) to authenticated;
revoke all on function public.sh_admin_finish_password_change() from public,anon,authenticated;
grant execute on function public.sh_admin_finish_password_change() to authenticated;
revoke all on function public.sh_admin_rotate_staff_code(text,text) from public,anon,authenticated;
grant execute on function public.sh_admin_rotate_staff_code(text,text) to authenticated;
