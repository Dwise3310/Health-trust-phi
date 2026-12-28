-- Sure Health · 22 · member notification centre and event controls
-- All notification channels default OFF until hospital staff enable them.
-- Email delivery is queued only; a provider/worker must be configured separately.

-- ---------------------------------------------------------------------------
-- 1. Notification event catalogue and private settings.
-- ---------------------------------------------------------------------------

create table if not exists public.notification_event_settings (
  event_key text primary key,
  category text not null,
  label text not null,
  description text not null,
  in_app_enabled boolean not null default false,
  email_enabled boolean not null default false,
  sort_order integer not null default 100,
  updated_at timestamptz not null default now()
);

alter table public.notification_event_settings enable row level security;

insert into public.notification_event_settings
  (event_key,category,label,description,sort_order)
values
  ('wallet.deposit_received','Wallet','Wallet deposit received','A deposit has been credited to the member wallet.',10),
  ('wallet.test_credit','Wallet','Test credits added','Test-mode Health credits have been added to the wallet.',20),
  ('withdrawal.requested','Wallet','Withdrawal submitted','A withdrawal request was submitted and is waiting for hospital processing.',30),
  ('withdrawal.paid','Wallet','Withdrawal completed','The hospital marked the withdrawal as paid.',40),
  ('withdrawal.rejected','Wallet','Withdrawal declined','The withdrawal was declined and the Health was returned to the wallet.',50),
  ('referral.cashback','Wallet','Referral cashback credited','Referral cashback was added to the member wallet.',60),
  ('membership.purchased','Membership','Plan purchased or upgraded','A Sure Health plan purchase or upgrade was completed.',100),
  ('care_code.issued','Membership','Family Care Quota code issued','A member created a Care Quota code to share with family.',110),
  ('care_code.cancelled','Membership','Family Care Quota code cancelled','A family code was cancelled and its unused quota was returned where applicable.',120),
  ('visit.booked','Visits and cards','Visit or call booked','A new physical visit or audio call was booked.',200),
  ('visit.confirmed','Visits and cards','Visit or call confirmed','Reception confirmed the member booking.',210),
  ('visit.completed','Visits and cards','Visit marked complete','The hospital marked the visit as completed.',220),
  ('card.purchased','Visits and cards','Appointment card purchased','A normal or VIP digital appointment card was issued.',230),
  ('card.collected','Visits and cards','Appointment card collected','Reception marked the appointment card as collected.',240),
  ('pharmacy.ordered','Pharmacy','Pharmacy order submitted','A paid pharmacy order was submitted.',300),
  ('pharmacy.preparing','Pharmacy','Order preparation started','The pharmacy started preparing the order.',310),
  ('pharmacy.ready','Pharmacy','Order ready for pickup','The order is ready for collection at the dispensary.',320),
  ('pharmacy.dispatched','Pharmacy','Order dispatched','The pharmacy dispatched the order for delivery.',330),
  ('pharmacy.delivered','Pharmacy','Order delivered or collected','The order was delivered or collected.',340),
  ('mission.completed','Rewards and referrals','Mission completed','A mission was completed and its Health reward was credited.',400),
  ('enquiry.received','Support','Enquiry received','A logged-in member enquiry was received by the hospital.',500),
  ('enquiry.replied','Support','Hospital replied to enquiry','The hospital added a reply to the member enquiry.',510),
  ('deletion.requested','Support','Data deletion request received','The hospital received a request to delete the member record.',520),
  ('deletion.completed','Support','Data deletion request processed','The hospital marked a data deletion request as completed.',530)
on conflict (event_key) do update
set category = excluded.category,
    label = excluded.label,
    description = excluded.description,
    sort_order = excluded.sort_order;

-- ---------------------------------------------------------------------------
-- 2. Add event metadata to the existing inbox and email outbox.
-- ---------------------------------------------------------------------------

alter table public.notifications
  add column if not exists event_key text,
  add column if not exists related_id text;

alter table public.outbound_emails
  add column if not exists user_id uuid references auth.users(id) on delete set null,
  add column if not exists event_key text,
  add column if not exists related_id text;

create unique index if not exists notifications_user_event_related_unique
  on public.notifications(user_id,event_key,related_id)
  where related_id is not null and event_key is not null;

create unique index if not exists outbound_emails_user_event_related_unique
  on public.outbound_emails(user_id,event_key,related_id)
  where user_id is not null and related_id is not null and event_key is not null;

-- Members can mark only their own notification rows as read.
drop policy if exists "member marks own notifications read" on public.notifications;
create policy "member marks own notifications read"
on public.notifications for update
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

grant update (read_at) on table public.notifications to authenticated;

-- The event catalogue and email queue are server/admin-only.
revoke all on table public.notification_event_settings
from public, anon, authenticated;
revoke all on table public.outbound_emails
from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Emit one in-app event and/or queue one email according to the event
-- settings and the member's email preference.
-- ---------------------------------------------------------------------------

create or replace function public.sh_emit_notification(
  p_user uuid,
  p_event_key text,
  p_related_id text,
  p_title text,
  p_body text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  config public.notification_event_settings%rowtype;
  destination_email text;
  email_enabled_for_member boolean := false;
begin
  if p_user is null or p_event_key is null then
    return;
  end if;

  select *
  into config
  from public.notification_event_settings
  where event_key = p_event_key;

  if not found then
    return;
  end if;

  if config.in_app_enabled then
    insert into public.notifications(user_id,title,body,event_key,related_id)
    values (
      p_user,
      left(coalesce(p_title,'Sure Health update'),140),
      left(coalesce(p_body,''),800),
      p_event_key,
      p_related_id
    )
    on conflict (user_id,event_key,related_id)
      where related_id is not null and event_key is not null
      do nothing;
  end if;

  if config.email_enabled then
    select u.email, coalesce(p.notify_email,true)
    into destination_email, email_enabled_for_member
    from auth.users u
    left join public.profiles p on p.id = u.id
    where u.id = p_user;

    if coalesce(email_enabled_for_member,false)
       and nullif(btrim(destination_email),'') is not null then
      insert into public.outbound_emails(
        user_id,to_email,subject,body,status,event_key,related_id
      )
      values (
        p_user,
        destination_email,
        left(coalesce(p_title,'Sure Health update'),140),
        left(coalesce(p_body,''),800),
        'queued',
        p_event_key,
        p_related_id
      )
      on conflict (user_id,event_key,related_id)
        where user_id is not null and related_id is not null and event_key is not null
        do nothing;
    end if;
  end if;
end;
$function$;

revoke all on function public.sh_emit_notification(uuid,text,text,text,text)
from public, anon, authenticated;

-- The old callers remain in the admin RPC definitions. Status-change triggers
-- below now create the authoritative notification, so this adapter intentionally
-- does nothing to prevent duplicate alerts.
create or replace function public.sh_notify(
  p_user uuid,
  p_email text,
  p_title text,
  p_body text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  return;
end;
$function$;

revoke all on function public.sh_notify(uuid,text,text,text)
from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Member action triggers.
-- ---------------------------------------------------------------------------

create or replace function public.sh_notify_wallet_tx_insert()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  event_key_value text;
  title_value text;
  body_value text;
begin
  case new.kind
    when 'membership' then
      event_key_value := 'membership.purchased';
      title_value := 'Your Sure Health plan is active';
      body_value := coalesce(new.note,'Your plan purchase or upgrade was completed.');
    when 'referral_cashback' then
      event_key_value := 'referral.cashback';
      title_value := 'Referral cashback credited';
      body_value := coalesce(new.note,'Referral cashback was added to your Health wallet.');
    when 'deposit' then
      event_key_value := 'wallet.deposit_received';
      title_value := 'Wallet deposit received';
      body_value := coalesce(new.note,'A deposit has been credited to your Health wallet.');
    when 'test_credit' then
      event_key_value := 'wallet.test_credit';
      title_value := 'Test credits added';
      body_value := coalesce(new.note,'Test-mode Health credits were added to your wallet.');
    else
      return new;
  end case;

  perform public.sh_emit_notification(
    new.user_id,event_key_value,new.id::text,title_value,body_value
  );
  return new;
end;
$function$;

create or replace function public.sh_notify_desk_request_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  event_key_value text;
  title_value text;
  body_value text;
begin
  if tg_op = 'INSERT' then
    case new.kind
      when 'withdraw' then
        event_key_value := 'withdrawal.requested';
        title_value := 'Withdrawal request submitted';
        body_value := 'Your withdrawal request has been received and is waiting for hospital processing.';
      when 'pharmacy' then
        event_key_value := 'pharmacy.ordered';
        title_value := 'Pharmacy order submitted';
        body_value := coalesce(new.title,'Your pharmacy order') || ' has been submitted.';
      when 'visit' then
        event_key_value := 'visit.booked';
        title_value := 'Your visit is booked';
        body_value := coalesce(new.title,'Visit') || ': ' || coalesce(new.detail,'Reception will confirm your booking.');
      when 'enquiry' then
        event_key_value := 'enquiry.received';
        title_value := 'Enquiry received';
        body_value := 'Your message has reached the Sure Health team.';
      else
        return new;
    end case;

    if new.user_id is not null then
      perform public.sh_emit_notification(
        new.user_id,event_key_value,new.id::text,title_value,body_value
      );
    end if;
    return new;
  end if;

  if old.status is distinct from new.status
     or old.member_status is distinct from new.member_status
     or old.reply is distinct from new.reply then
    event_key_value := null;
    title_value := null;
    body_value := null;

    case new.kind
      when 'withdraw' then
        if new.status = 'done' and old.status is distinct from 'done' then
          event_key_value := 'withdrawal.paid';
          title_value := 'Your withdrawal is complete';
          body_value := 'The hospital marked your withdrawal as paid to your saved bank account.';
        elsif new.status = 'rejected' and old.status is distinct from 'rejected' then
          event_key_value := 'withdrawal.rejected';
          title_value := 'Your withdrawal was declined';
          body_value := 'The requested amount has been returned to your Health wallet.';
        end if;
      when 'visit' then
        if new.status = 'confirmed' and old.status is distinct from 'confirmed' then
          event_key_value := 'visit.confirmed';
          title_value := 'Your visit is confirmed';
          body_value := coalesce(new.detail,'Reception confirmed your visit.');
        elsif new.status = 'done' and old.status is distinct from 'done' then
          event_key_value := 'visit.completed';
          title_value := 'Your visit is complete';
          body_value := 'The hospital marked your visit as completed.';
        end if;
      when 'pharmacy' then
        if new.member_status is distinct from old.member_status then
          case new.member_status
            when 'preparing' then
              event_key_value := 'pharmacy.preparing';
              title_value := 'Pharmacy is preparing your order';
              body_value := coalesce(new.title,'Your order') || ' is being prepared.';
            when 'ready' then
              event_key_value := 'pharmacy.ready';
              title_value := 'Your order is ready for pickup';
              body_value := coalesce(new.title,'Your order') || ' is ready at the dispensary.';
            when 'dispatched' then
              event_key_value := 'pharmacy.dispatched';
              title_value := 'Your order is on the way';
              body_value := coalesce(new.title,'Your order')
                || coalesce('. Courier: ' || nullif(new.carrier,'') ,'')
                || coalesce('. Waybill: ' || nullif(new.tracking_ref,''),'');
            when 'delivered' then
              event_key_value := 'pharmacy.delivered';
              title_value := case when new.fulfill='pickup' then 'Your order was collected' else 'Your order was delivered' end;
              body_value := coalesce(new.title,'Your order') || ' is complete.';
            else
              null;
          end case;
        end if;
      when 'card' then
        if new.status = 'done' and old.status is distinct from 'done' then
          event_key_value := 'card.collected';
          title_value := 'Your appointment card was collected';
          body_value := 'Reception marked your appointment card as collected.';
        end if;
      when 'enquiry' then
        if new.status = 'replied' and old.status is distinct from 'replied' then
          event_key_value := 'enquiry.replied';
          title_value := 'The hospital replied to your enquiry';
          body_value := coalesce(new.reply,'A hospital team member replied to your message.');
        end if;
      when 'deletion' then
        if new.status = 'done' and old.status is distinct from 'done' then
          event_key_value := 'deletion.completed';
          title_value := 'Your data deletion request was processed';
          body_value := 'The hospital marked your request as completed.';
        end if;
      else
        null;
    end case;

    if event_key_value is not null and new.user_id is not null then
      perform public.sh_emit_notification(
        new.user_id,event_key_value,new.id::text,title_value,body_value
      );
    end if;
  end if;

  return new;
end;
$function$;

create or replace function public.sh_notify_appointment_card_insert()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  perform public.sh_emit_notification(
    new.user_id,
    'card.purchased',
    new.id::text,
    'Your digital appointment card is ready',
    initcap(new.card_type) || ' appointment card issued. Keep the card code and show it at reception.'
  );
  return new;
end;
$function$;

create or replace function public.sh_notify_care_code_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  if tg_op = 'INSERT' then
    perform public.sh_emit_notification(
      new.user_id,
      'care_code.issued',
      new.id::text,
      'Family Care Quota code created',
      'Code ' || new.code || ' was created with ' || new.allocated_percent || '% Care Quota.'
    );
  elsif old.status = 'active' and new.status = 'cancelled' then
    perform public.sh_emit_notification(
      new.user_id,
      'care_code.cancelled',
      new.id::text,
      'Family Care Quota code cancelled',
      'Code ' || new.code || ' was cancelled. Any unused quota was returned to your live plan where possible.'
    );
  end if;
  return new;
end;
$function$;

create or replace function public.sh_notify_mission_insert()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  reward numeric;
begin
  select wt.amount into reward
  from public.wallet_tx wt
  where wt.user_id = new.user_id
    and wt.kind = 'mission'
    and wt.created_at >= new.completed_at - interval '1 minute'
  order by wt.created_at desc
  limit 1;

  perform public.sh_emit_notification(
    new.user_id,
    'mission.completed',
    new.mission_id,
    'Mission completed',
    'You completed "' || new.mission_id || '"' ||
      case when reward is null then '.' else ' and earned ' || reward || ' Health.' end
  );
  return new;
end;
$function$;

create or replace function public.sh_notify_deletion_request_insert()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  member_id uuid;
begin
  select u.id into member_id
  from auth.users u
  where lower(u.email) = lower(new.email)
  order by u.created_at desc
  limit 1;

  if member_id is not null then
    perform public.sh_emit_notification(
      member_id,
      'deletion.requested',
      new.id::text,
      'Data deletion request received',
      'The hospital received your request. The team will review it and update you when it is processed.'
    );
  end if;
  return new;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 5. Link deletion requests to their account in the staff queue, when one
-- exists, so completion can also notify that member.
-- ---------------------------------------------------------------------------

create or replace function public.sh_deletion_to_desk()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  member_id uuid;
begin
  select u.id into member_id
  from auth.users u
  where lower(u.email) = lower(new.email)
  order by u.created_at desc
  limit 1;

  insert into public.desk_requests(kind,ref_id,user_id,title,detail,status)
  values (
    'deletion',
    'del-' || new.id,
    member_id,
    'Data deletion',
    new.email || coalesce(E'\n' || new.reason,''),
    'open'
  )
  on conflict (kind,ref_id) do nothing;

  return new;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 6. Triggers.
-- ---------------------------------------------------------------------------

drop trigger if exists notifications_wallet_tx_insert on public.wallet_tx;
create trigger notifications_wallet_tx_insert
after insert on public.wallet_tx
for each row execute function public.sh_notify_wallet_tx_insert();

drop trigger if exists notifications_desk_request_insert on public.desk_requests;
create trigger notifications_desk_request_insert
after insert on public.desk_requests
for each row execute function public.sh_notify_desk_request_change();

drop trigger if exists notifications_desk_request_update on public.desk_requests;
create trigger notifications_desk_request_update
after update on public.desk_requests
for each row execute function public.sh_notify_desk_request_change();

drop trigger if exists notifications_appointment_card_insert on public.appointment_cards;
create trigger notifications_appointment_card_insert
after insert on public.appointment_cards
for each row execute function public.sh_notify_appointment_card_insert();

drop trigger if exists notifications_care_code_insert on public.care_codes;
create trigger notifications_care_code_insert
after insert on public.care_codes
for each row execute function public.sh_notify_care_code_change();

drop trigger if exists notifications_care_code_update on public.care_codes;
create trigger notifications_care_code_update
after update of status on public.care_codes
for each row execute function public.sh_notify_care_code_change();

drop trigger if exists notifications_user_mission_insert on public.user_missions;
create trigger notifications_user_mission_insert
after insert on public.user_missions
for each row execute function public.sh_notify_mission_insert();

drop trigger if exists notifications_deletion_request_insert on public.deletion_requests;
create trigger notifications_deletion_request_insert
after insert on public.deletion_requests
for each row execute function public.sh_notify_deletion_request_insert();

-- ---------------------------------------------------------------------------
-- 7. Staff-only controls for the event catalogue.
-- ---------------------------------------------------------------------------

create or replace function public.sh_admin_notification_settings()
returns table (
  event_key text,
  category text,
  label text,
  description text,
  in_app_enabled boolean,
  email_enabled boolean,
  sort_order integer
)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
begin
  perform public.sh_admin_require('notifications.manage');
  return query
    select s.event_key,s.category,s.label,s.description,
           s.in_app_enabled,s.email_enabled,s.sort_order
    from public.notification_event_settings s
    order by s.sort_order,s.label;
end;
$function$;

create or replace function public.sh_admin_set_notification_event(
  p_event_key text,
  p_in_app_enabled boolean,
  p_email_enabled boolean
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $function$
declare
  changed integer;
begin
  perform public.sh_admin_require('notifications.manage');

  update public.notification_event_settings
  set in_app_enabled = coalesce(p_in_app_enabled,false),
      email_enabled = coalesce(p_email_enabled,false),
      updated_at = now()
  where event_key = p_event_key;

  get diagnostics changed = row_count;
  if changed <> 1 then
    raise exception 'Unknown notification event';
  end if;

  perform public.sh_admin_audit(
    'notification_setting',
    p_event_key || ' · in-app ' || coalesce(p_in_app_enabled,false)
      || ' · email ' || coalesce(p_email_enabled,false)
  );
end;
$function$;

revoke all on function public.sh_admin_notification_settings()
from public, anon, authenticated;
revoke all on function public.sh_admin_set_notification_event(text,boolean,boolean)
from public, anon, authenticated;
grant execute on function public.sh_admin_notification_settings() to authenticated;
grant execute on function public.sh_admin_set_notification_event(text,boolean,boolean) to authenticated;

-- Internal trigger functions are never exposed through the Data API.
revoke all on function public.sh_notify_wallet_tx_insert() from public,anon,authenticated;
revoke all on function public.sh_notify_desk_request_change() from public,anon,authenticated;
revoke all on function public.sh_notify_appointment_card_insert() from public,anon,authenticated;
revoke all on function public.sh_notify_care_code_change() from public,anon,authenticated;
revoke all on function public.sh_notify_mission_insert() from public,anon,authenticated;
revoke all on function public.sh_notify_deletion_request_insert() from public,anon,authenticated;
revoke all on function public.sh_deletion_to_desk() from public,anon,authenticated;

