"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScannableRecordId } from "@/components/scannable-record-id";
import { HeartbeatLoader } from "@/components/heartbeat-loader";
import { StatusChip, statusTone } from "@/components/ui";
import { useToast } from "@/components/toast";
import { ADMIN_NAV, ADMIN_PERMISSIONS, canSee, type AdminSection, type AdminStatus } from "@/lib/admin";
import { HEALTH_TO_NAIRA } from "@/lib/constants";
import { formatHealth, formatNaira } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { downloadSlip, printSlip, type SlipRow } from "@/lib/slips";
import { PharmacyOrderReceiptActions } from "@/components/pharmacy-order-receipt-actions";
import { loadZXingBrowser } from "@/lib/zxing-browser";

type QueueRow = {
  id: number;
  kind: string;
  user_id: string | null;
  member: string;
  email: string;
  phone: string;
  tier: string;
  title: string;
  detail: string | null;
  amount: number | null;
  status: string;
  reply: string | null;
  created_at: string;
  fulfill?: string | null;
  member_status?: string | null;
  carrier?: string | null;
  tracking_ref?: string | null;
  ship_phone?: string | null;
  ship_state?: string | null;
  ship_address?: string | null;
  ship_landmark?: string | null;
  public_reference?: string | null;
  account_number?: string | null;
  appointment_id?: number;
};

type Analytics = {
  from: string;
  to: string;
  total_users: number;
  new_users: number;
  dau: number;
  mau: number;
  active_in_range: number;
  views: number;
  unique_members: number;
  revenue_health: number;
  sales_count: number;
  deposits_health: number;
  withdraw_health: number;
  open_withdrawals: number;
  open_pharmacy: number;
  open_visits: number;
  open_cards: number;
  open_enquiries: number;
  tiers: { base: number; plus: number; prime: number };
  days: { day: string; views: number; signups: number; revenue: number; deposits: number; sales: number }[];
};

type CodeHit = {
  code: string;
  status: string;
  allocated: number;
  remaining: number;
  issued_at: string;
  member: string;
  email: string;
  phone: string;
  tier: string;
  plan_quota: number | null;
  account_number: string | null;
  user_id: string;
};

type PatientSum = {
  id: string;
  member: string;
  email: string;
  phone: string;
  tier: string;
  balance: number;
  account_number: string | null;
};

type PatientFolder = {
  id: string;
  member: string;
  email: string;
  phone: string;
  username: string | null;
  dob: string | null;
  gender: string | null;
  nationality: string | null;
  state: string | null;
  address: string | null;
  blood_group: string | null;
  genotype: string | null;
  kin: string | null;
  kin_phone: string | null;
  balance: number;
  account_number: string | null;
  bank_name: string | null;
  bank_account: string | null;
  bank_account_name: string | null;
  tier: string | null;
  quota: number | null;
  expires: string | null;
  codes: { code: string; allocated: number; remaining: number; status: string; issued_at: string }[];
  visits: { kind: string; when: string; minutes: number; status: string; cost: number; notes: string | null }[];
  tx: { amount: number; kind: string; note: string | null; at: string }[];
};

type RoleRow = { id: number; name: string; permissions: string[] };
type StaffRow = { user_id: string; email: string; name: string; role_id: number; role_name: string; active: boolean; totp_enabled?: boolean };
type InviteRow = { id: number; email: string; role_name: string; accepted: boolean; created_at: string };
type RolesPayload = { roles: RoleRow[]; staff: StaffRow[]; invites: InviteRow[] };
type CodeUse = { percent: number; note: string | null; staff: string | null; at: string };
type CardHit = {
  code: string;
  type: string;
  cost: number;
  status: string;
  issued_at: string;
  member: string;
  email: string;
  phone: string;
  tier: string;
};
type AdminVisitHit = {
  appointment_id: number;
  desk_id: number | null;
  public_reference: string;
  user_id: string;
  member: string;
  email: string;
  phone: string;
  account_number: string;
  tier: string;
  kind: string;
  duration_min: number;
  scheduled_at: string;
  health_cost: number;
  status: string;
  notes: string;
  detail: string;
  created_at: string;
  handled_at: string | null;
};

type MoneyRecord = {
  record_type: "withdrawal" | "deposit" | string;
  desk_id: number | null;
  public_reference: string;
  wallet_tx_id: number | null;
  user_id: string;
  member: string;
  email: string;
  phone: string;
  account_number: string;
  amount: number;
  display_status: string;
  raw_status: string;
  created_at: string;
  handled_at: string | null;
  handled_by: string;
  detail: string;
  bank_name: string;
  bank_account: string;
  bank_account_name: string;
  note: string;
  refund_at: string | null;
  refund_amount: number | null;
  source: string;
};
type ChartNote = { id: number; kind: string; body: string; author: string | null; at: string };
type StaffAction = { action: string; details: string; at: string };
type AuditRow = { actor_username: string; action: string; details: string; created_at: string };
type NotificationEventSetting = {
  event_key: string;
  category: string;
  label: string;
  description: string;
  in_app_enabled: boolean;
  email_enabled: boolean;
  browser_enabled: boolean;
  sort_order: number;
};

type PharmacyOrderItem = {
  sku: string | null;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
};

type PharmacyOrderRow = {
  id: number;
  order_number: string;
  transaction_id: string | null;
  user_id: string;
  member: string;
  email: string;
  phone: string;
  tier: string;
  items: PharmacyOrderItem[];
  item_count: number;
  amount: number;
  status: string;
  member_status: string;
  fulfill: "pickup" | "delivery";
  carrier: string | null;
  tracking_ref: string | null;
  ship_phone: string | null;
  ship_state: string | null;
  ship_address: string | null;
  ship_landmark: string | null;
  note: string | null;
  created_at: string;
};

type PharmacyOrderHit = {
  id: number;
  order_number: string;
  transaction_id: string | null;
  created_at: string;
  fulfill: "pickup" | "delivery";
  status: string;
  member_status: string;
  amount: number;
  carrier: string | null;
  tracking_ref: string | null;
  ship_phone: string | null;
  ship_state: string | null;
  ship_address: string | null;
  ship_landmark: string | null;
  note: string | null;
  member: string;
  email: string;
  phone: string;
  tier: string;
  items: PharmacyOrderItem[];
};

const QUEUE_COPY: Record<string, { title: string; lead: string; done: string; extra?: string }> = {
  withdraw: {
    title: "Withdrawals",
    lead: "Health has already left the wallet. Mark paid after the bank transfer, or reject to put the Health back.",
    done: "Mark paid",
    extra: "rejected",
  },
  visit: {
    title: "Visits and calls",
    lead: "Prime is listed before Plus, then Base. Confirm when the member is expected, then mark the visit done.",
    done: "Mark done",
  },
  pharmacy: {
    title: "Pharmacy",
    lead: "Paid orders. Pickup is collected at the dispensary. Delivery needs a courier and a waybill before you mark it on the way. The member sees each step on their pharmacy page.",
    done: "Mark delivered",
  },
  card: {
    title: "Appointment cards",
    lead: "Each card has a code the member brings to the desk. Check it under Reception, then print the slip. Mark collected when the visit has been honoured.",
    done: "Mark collected",
  },
  enquiry: {
    title: "Enquiries",
    lead: "Messages from the public contact form. Write a reply, then save it on the record.",
    done: "Save reply",
  },
  deletion: {
    title: "Data deletion",
    lead: "People who asked for their record to be removed. Mark completed after the desk has done it.",
    done: "Mark completed",
  },
};

function money(n: number | null | undefined) {
  const v = Number(n || 0);
  return `${formatHealth(v)} · ${formatNaira(v * HEALTH_TO_NAIRA)}`;
}

function when(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-NG", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

async function rpc<T>(name: string, args?: Record<string, unknown>) {
  const supabase = createClient();
  if (!supabase) throw new Error("Supabase is not connected");
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export function AdminDesk({ status, onSignOut }: { status: AdminStatus; onSignOut: () => void }) {
  const nav = useMemo(
    () => ADMIN_NAV.filter((item) => canSee(status, item.perm)),
    [status],
  );
  const [section, setSection] = useState<AdminSection>(nav[0]?.id || "analytics");
  const [queueCounts, setQueueCounts] = useState<Record<string, number>>({});

  const refreshQueueCounts = useCallback(async () => {
    try {
      const result = await rpc<Record<string, number>>("sh_admin_queue_counts");
      setQueueCounts(result || {});
    } catch {
      setQueueCounts({});
    }
  }, []);

  useEffect(() => {
    if (!nav.some((item) => item.id === section) && nav[0]) setSection(nav[0].id);
  }, [nav, section]);

  useEffect(() => {
    void refreshQueueCounts();
    const timer = window.setInterval(() => void refreshQueueCounts(), 30_000);
    return () => window.clearInterval(timer);
  }, [refreshQueueCounts]);

  return (
    <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 lg:grid-cols-[200px_minmax(0,1fr)]">
      <nav className="flex gap-2 overflow-x-auto lg:flex-col lg:overflow-visible" aria-label="Staff sections">
        {nav.map((item) => {
          const on = item.id === section;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`shrink-0 border-b-2 px-2 py-2 text-left text-sm lg:border-b-0 lg:border-l-2 ${
                on ? "border-primary font-semibold text-fg" : "border-transparent text-muted"
              }`}
            >
              <span>{item.id === "withdraw" ? "Withdrawals / Deposits" : item.label}</span>
              {(queueCounts[item.id] || 0) > 0 ? (
                <span
                  className="ml-2 inline-flex min-w-5 items-center justify-center rounded-full border border-border bg-card px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-muted"
                  aria-label={`${queueCounts[item.id]} items need attention`}
                >
                  {queueCounts[item.id] > 99 ? "99+" : queueCounts[item.id]}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      <div className="min-w-0">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4">
          <div>
            <p className="text-xs uppercase tracking-[0.14em] text-muted">
              {status.super ? "Super admin" : "Staff"} · {status.email}
            </p>
            <p className="text-lg font-semibold">{status.name}</p>
          </div>
          <button type="button" className="text-sm font-semibold text-primary" onClick={onSignOut}>
            Sign out
          </button>
        </div>

        <div key={section} className="tab-in">
          {section === "analytics" ? <AnalyticsPane /> : null}
          {section === "withdraw" ? <MoneyPane onChanged={refreshQueueCounts} /> : null}
          {section === "visit" ? <QueuePane kind={section} onChanged={refreshQueueCounts} /> : null}
          {section === "card" || section === "enquiry" || section === "deletion" ? (
            <QueuePane kind={section} onChanged={refreshQueueCounts} />
          ) : null}
          {section === "pharmacy" ? <PharmacyOrdersPane /> : null}
          {section === "reception" ? <ReceptionPane /> : null}
          {section === "patients" ? <PatientsPane /> : null}
          {section === "roles" ? <RolesPane superAdmin={Boolean(status.super)} /> : null}
          {section === "notifications" ? <NotificationsPane /> : null}
          {section === "logo" ? <LogoPane /> : null}
          {section === "audit" ? <AuditPane /> : null}
        </div>
      </div>
    </div>
  );
}

function NotificationsPane() {
  const { toast } = useToast();
  const [events, setEvents] = useState<NotificationEventSetting[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const rows = await rpc<NotificationEventSetting[]>("sh_admin_notification_settings");
      setEvents(Array.isArray(rows) ? rows : []);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not load notification settings");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // Load once when the Notifications tab opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save(
    row: NotificationEventSetting,
    patch: Partial<Pick<NotificationEventSetting, "in_app_enabled" | "email_enabled" | "browser_enabled">>,
  ) {
    const next = { ...row, ...patch };
    setSavingKey(row.event_key);
    try {
      await rpc("sh_admin_set_notification_event", {
        p_event_key: row.event_key,
        p_in_app_enabled: next.in_app_enabled,
        p_email_enabled: next.email_enabled,
        p_browser_enabled: next.browser_enabled,
      });
      setEvents((current) => current.map((item) => item.event_key === row.event_key ? next : item));
      toast("Notification setting saved");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save this setting");
    } finally {
      setSavingKey(null);
    }
  }

  const categories = [...new Set(events.map((event) => event.category))];

  return (
    <section className="grid gap-6">
      <div>
        <h1 className="text-3xl">Notifications</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Choose which account events create an in-app alert, email queue item or browser push. Members must separately allow browser notifications on each device. Email choices are queued until a delivery service is connected.
        </p>
      </div>

      <div className="grid gap-2 border border-border p-4 text-sm">
        <p className="font-semibold">Email delivery status</p>
        <p className="text-muted">
          Email choices are queued only. Actual sending is not active until a verified sender, email provider key and delivery worker are configured. Browser push requires the member’s device permission.
        </p>
      </div>

      {loading ? <HeartbeatLoader label="Loading notification events" /> : null}
      {!loading && events.length === 0 ? <p className="text-sm text-muted">No notification events were returned.</p> : null}

      {categories.map((category) => (
        <div key={category} className="grid gap-2">
          <h2 className="text-lg font-semibold">{category}</h2>
          {events.filter((event) => event.category === category).map((event) => (
            <article key={event.event_key} className="grid gap-3 border-b border-border py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">{event.label}</h3>
                <p className="mt-1 text-xs leading-relaxed text-muted">{event.description}</p>
              </div>
              <div className="flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={event.in_app_enabled}
                    disabled={savingKey === event.event_key}
                    onChange={(e) => void save(event, { in_app_enabled: e.target.checked })}
                  />
                  In-app
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={event.email_enabled}
                    disabled={savingKey === event.event_key}
                    onChange={(e) => void save(event, { email_enabled: e.target.checked })}
                  />
                  Email queue
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={event.browser_enabled}
                    disabled={savingKey === event.event_key}
                    onChange={(e) => void save(event, { browser_enabled: e.target.checked })}
                  />
                  Browser push
                </label>
              </div>
            </article>
          ))}
        </div>
      ))}
    </section>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{label}</p>
      <p className="mt-1 font-serif text-3xl tabular-nums">{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

function AnalyticsPane() {
  const { toast } = useToast();
  const [from, setFrom] = useState(() => new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10));
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<Analytics | null>(null);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);

  async function load(start = from, end = to) {
    setBusy(true);
    setFailed(null);
    try {
      setData(await rpc<Analytics>("sh_admin_analytics", { p_from: start, p_to: end }));
    } catch (err) {
      const message = err instanceof Error ? err.message : "Analytics failed";
      setData(null);
      setFailed(message);
      toast(message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void load();
    // initial range only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const peak = Math.max(1, ...(data?.days || []).map((d) => Number(d.revenue) || 0));

  return (
    <section className="grid gap-6">
      <div>
        <h1 className="text-3xl">Analytics</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Revenue is Health spent on plans, pharmacy, cards, and visits. Deposits are wallet funding, including the test credits while you are still in test mode. DAU and MAU count members who actually opened the site.
        </p>
      </div>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
      >
        <label className="grid gap-1 text-xs text-muted">
          From
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded-lg border border-border bg-bg px-2 py-1.5 text-sm text-fg" />
        </label>
        <label className="grid gap-1 text-xs text-muted">
          To
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded-lg border border-border bg-bg px-2 py-1.5 text-sm text-fg" />
        </label>
        <button type="submit" className="btn-press rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-fg">
          Apply range
        </button>
      </form>
      {busy ? (
        <HeartbeatLoader label="Reading the books" />
      ) : failed ? (
        <p className="max-w-xl text-sm text-muted">
          The books did not open. {failed}. Run `supabase/10a-analytics.sql` in the Supabase SQL editor, then apply the range again.
        </p>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 gap-x-6 gap-y-6 md:grid-cols-4">
            <Stat label="People" value={String(data.total_users)} hint={`${data.new_users} new in range`} />
            <Stat label="DAU" value={String(data.dau)} hint="Opened the site today" />
            <Stat label="MAU" value={String(data.mau)} hint="Distinct members, last 30 days" />
            <Stat label="Active in range" value={String(data.active_in_range)} />
            <Stat label="Page views" value={String(data.views)} hint={`${data.unique_members} signed-in viewers`} />
            <Stat label="Revenue" value={formatHealth(Number(data.revenue_health))} hint={formatNaira(Number(data.revenue_health) * HEALTH_TO_NAIRA)} />
            <Stat label="Sales" value={String(data.sales_count)} hint="Plans, pharmacy, cards, visits" />
            <Stat label="Deposits" value={formatHealth(Number(data.deposits_health))} hint={`Withdrawals ${formatHealth(Number(data.withdraw_health))}`} />
          </div>
          <div className="flex flex-wrap gap-4 text-sm text-muted">
            <span>Base {data.tiers?.base || 0}</span>
            <span>Plus {data.tiers?.plus || 0}</span>
            <span>Prime {data.tiers?.prime || 0}</span>
            <span>Open withdrawals {data.open_withdrawals}</span>
            <span>Pharmacy {data.open_pharmacy}</span>
            <span>Visits {data.open_visits}</span>
            <span>Cards {data.open_cards}</span>
            <span>Enquiries {data.open_enquiries}</span>
          </div>
          <div className="grid gap-1">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Revenue by day</p>
            {(data.days || []).map((day) => (
              <div key={day.day} className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-3 text-xs">
                <span className="text-muted">{day.day.slice(5)}</span>
                <span className="h-1.5 rounded-full bg-border">
                  <span
                    className="block h-1.5 rounded-full bg-primary"
                    style={{ width: Number(day.revenue) > 0 ? `${Math.max(4, (Number(day.revenue) / peak) * 100)}%` : "0%" }}
                  />
                </span>
                <span className="tabular-nums text-muted">
                  {Number(day.revenue)} · {day.sales} sales · {day.views} views
                </span>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
}

function moneyStatusLabel(record: MoneyRecord) {
  if (record.record_type === "deposit" && record.display_status === "test") {
    return <span className="font-bold text-amber-600 dark:text-amber-400">TEST CREDIT</span>;
  }
  if (record.display_status === "successful" || record.raw_status === "done") {
    return <span className="font-bold text-emerald-700 dark:text-emerald-400">SUCCESSFUL</span>;
  }
  if (record.display_status === "rejected" || record.raw_status === "rejected") {
    return <span className="font-bold text-red-700 dark:text-red-400">REJECTED</span>;
  }
  return <span className="font-semibold text-muted">PROCESSING</span>;
}

function MoneyPane({ onChanged }: { onChanged: () => void }) {
  const { toast } = useToast();
  const [rows, setRows] = useState<MoneyRecord[]>([]);
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [filter, setFilter] = useState("all");
  const [busy, setBusy] = useState(true);
  const [selected, setSelected] = useState<MoneyRecord | null>(null);
  const [working, setWorking] = useState(false);

  async function load(search = query, start = from, end = to, status = filter) {
    setBusy(true);
    try {
      const result = await rpc<MoneyRecord[]>("sh_admin_money_history", {
        p_query: search.trim(),
        p_from: start || null,
        p_to: end || null,
        p_status: status,
      });
      setRows(Array.isArray(result) ? result : []);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not load money history");
      setRows([]);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void load("", "", "", "all");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selected) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setSelected(null);
    }
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [selected]);

  const selectedRows: SlipRow[] = selected ? [
    { label: "Record type", value: selected.record_type === "withdrawal" ? "Withdrawal" : selected.source },
    { label: "Reference ID", value: selected.public_reference || "-" },
    { label: "Member", value: selected.member },
    { label: "Email", value: selected.email || "-" },
    { label: "Phone", value: selected.phone || "-" },
    { label: "Member account ID", value: selected.account_number || "-" },
    { label: "Member account UUID", value: selected.user_id },
    { label: "Amount", value: money(Number(selected.amount)) },
    { label: "Status", value: selected.record_type === "withdrawal" ? selected.display_status : selected.display_status === "test" ? "TEST CREDIT" : "Successful" },
    { label: "Created", value: when(selected.created_at) },
    { label: "Processed", value: selected.handled_at ? when(selected.handled_at) : "-" },
    { label: "Handled by", value: selected.handled_by || "-" },
    { label: "Bank", value: selected.bank_name || "-" },
    { label: "Bank account name", value: selected.bank_account_name || "-" },
    { label: "Bank account number", value: selected.bank_account || "-" },
    { label: "Request details", value: selected.detail || "-" },
    { label: "Ledger note", value: selected.note || "-" },
    { label: "Refund", value: selected.refund_amount == null ? "-" : money(Number(selected.refund_amount)) },
    { label: "Refund date", value: selected.refund_at ? when(selected.refund_at) : "-" },
    { label: "Wallet transaction ID", value: selected.wallet_tx_id ? String(selected.wallet_tx_id) : "-" },
  ] : [];

  async function setWithdrawalStatus(status: "done" | "rejected") {
    if (!selected?.desk_id || selected.record_type !== "withdrawal") return;
    setWorking(true);
    try {
      await rpc("sh_admin_act", {
        p_id: selected.desk_id,
        p_status: status,
        p_reply: "",
      });
      toast(status === "done" ? "Withdrawal marked successful" : "Withdrawal rejected and refunded");
      setSelected(null);
      await load();
      onChanged();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not update withdrawal");
    } finally {
      setWorking(false);
    }
  }

  const table = selected ? {
    head: ["Type", "Reference", "Member", "Amount", "Status", "Date"],
    body: [[
      selected.record_type === "withdrawal" ? "Withdrawal" : selected.source,
      selected.public_reference,
      selected.member,
      money(Number(selected.amount)),
      selected.display_status,
      when(selected.created_at),
    ]],
  } : undefined;

  return (
    <section className="grid gap-5">
      <header>
        <h1 className="text-3xl">Withdrawals / Deposits</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Search wallet outflows and incoming credits by record ID, member funding account, bank account or member details. Open a row for its full record.
        </p>
      </header>

      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void load();
        }}
      >
        <label className="grid gap-1 text-xs text-muted">
          Search records
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="SHW / SHD ID, funding account, bank account, member or email"
            className="min-w-0 rounded-xl border border-border bg-bg px-3 py-2.5 text-sm"
          />
        </label>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_1fr_180px_auto] sm:items-end">
          <label className="grid gap-1 text-xs text-muted">
            From
            <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="min-w-0 rounded-lg border border-border bg-bg px-3 py-2 text-sm text-fg" />
          </label>
          <label className="grid gap-1 text-xs text-muted">
            To
            <input type="date" value={to} onChange={(event) => setTo(event.target.value)} className="min-w-0 rounded-lg border border-border bg-bg px-3 py-2 text-sm text-fg" />
          </label>
          <label className="col-span-2 grid gap-1 text-xs text-muted sm:col-span-1">
            Status
            <select value={filter} onChange={(event) => setFilter(event.target.value)} className="rounded-lg border border-border bg-bg px-3 py-2 text-sm text-fg">
              <option value="all">All records</option>
              <option value="processing">Processing</option>
              <option value="successful">Successful</option>
              <option value="rejected">Rejected</option>
              <option value="test">Test credits</option>
            </select>
          </label>
          <button type="submit" className="col-span-2 rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-fg sm:col-span-1">
            Search
          </button>
        </div>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2 text-xs text-muted">
        <span>{rows.length} record(s)</span>
        <span>Withdrawals are processed by staff. Deposits are history-only.</span>
      </div>
      {busy ? <HeartbeatLoader label="Loading money history" /> : null}
      {!busy && rows.length === 0 ? <p className="py-6 text-sm text-muted">No matching withdrawals or deposits.</p> : null}
      <ul className="grid">
        {rows.map((row) => (
          <li key={row.public_reference || `${row.record_type}-${row.wallet_tx_id}`} className="border-b border-border">
            <button type="button" className="grid w-full gap-2 py-4 text-left hover:bg-card/40 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto] sm:items-center" onClick={() => setSelected(row)}>
              <span className="min-w-0">
                <span className="block font-mono text-sm font-semibold">{row.public_reference || "Reference pending"}</span>
                <span className="mt-1 block text-sm">{row.member} · {row.record_type === "withdrawal" ? "Withdrawal" : row.source}</span>
                <span className="mt-1 block text-xs text-muted">{row.account_number || row.email}</span>
              </span>
              <span className="text-xs text-muted">{when(row.created_at)}</span>
              <span className="flex items-center justify-between gap-3 sm:justify-end">
                <span className="text-sm font-semibold tabular-nums">{money(Number(row.amount))}</span>
                {moneyStatusLabel(row)}
              </span>
            </button>
          </li>
        ))}
      </ul>

      {selected ? (
        <div
          className="fixed inset-0 z-[90] grid place-items-center p-3 sm:p-6"
          style={{ background: "rgba(0,0,0,.70)", backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)" }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelected(null);
          }}
          role="presentation"
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="money-record-title"
            className="max-h-[92dvh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-border bg-bg p-4 shadow-2xl sm:p-6"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-border pb-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Complete transaction record</p>
                <h2 id="money-record-title" className="mt-1 text-xl font-semibold">{selected.record_type === "withdrawal" ? "Withdrawal" : selected.source}</h2>
                <div className="mt-2">{moneyStatusLabel(selected)}</div>
              </div>
              <button type="button" className="rounded-full border border-border px-3 py-1.5 text-sm" onClick={() => setSelected(null)}>
                Close
              </button>
            </div>

            <div className="grid gap-4 py-5 sm:grid-cols-[minmax(0,1fr)_auto]">
              <div className="grid content-start gap-3">
                <ScannableRecordId value={selected.public_reference} label={selected.record_type === "withdrawal" ? "Withdrawal ID" : "Deposit ID"} />
                <div className="grid gap-2 text-sm sm:grid-cols-2">
                  {[
                    ["Member", selected.member],
                    ["Email", selected.email || "-"],
                    ["Phone", selected.phone || "-"],
                    ["Funding account ID", selected.account_number || "-"],
                    ["Account UUID", selected.user_id],
                    ["Amount", money(Number(selected.amount))],
                    ["Created", when(selected.created_at)],
                    ["Processed", selected.handled_at ? when(selected.handled_at) : "Not processed"],
                    ["Handled by", selected.handled_by || "-"],
                    ["Wallet transaction", selected.wallet_tx_id ? String(selected.wallet_tx_id) : "-"],
                    ["Source", selected.source],
                    ["Bank", selected.bank_name || "-"],
                    ["Account name", selected.bank_account_name || "-"],
                    ["Bank account number", selected.bank_account || "-"],
                    ["Refund amount", selected.refund_amount == null ? "-" : money(Number(selected.refund_amount))],
                    ["Refund date", selected.refund_at ? when(selected.refund_at) : "-"],
                  ].map(([label, value]) => (
                    <div key={label} className="border-b border-border py-2">
                      <p className="text-xs text-muted">{label}</p>
                      <p className="mt-1 break-words font-medium">{value}</p>
                    </div>
                  ))}
                </div>
                {selected.detail ? <div><p className="text-xs text-muted">Request detail</p><p className="mt-1 whitespace-pre-wrap text-sm">{selected.detail}</p></div> : null}
                {selected.note ? <div><p className="text-xs text-muted">Ledger note</p><p className="mt-1 whitespace-pre-wrap text-sm">{selected.note}</p></div> : null}
              </div>
              <aside className="grid content-start gap-2 sm:min-w-48">
                <button type="button" className="rounded-lg border border-border px-3 py-2 text-sm font-semibold" onClick={() => printSlip("Withdrawal / Deposit record", selectedRows, table)}>
                  Print record
                </button>
                <button type="button" className="rounded-lg border border-border px-3 py-2 text-sm font-semibold" onClick={() => void downloadSlip(`${selected.public_reference || "money-record"}.pdf`, "Withdrawal / Deposit record", selectedRows, table)}>
                  Download PDF
                </button>
                {selected.record_type === "withdrawal" && selected.raw_status === "open" ? (
                  <>
                    <button type="button" disabled={working} className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-fg disabled:opacity-50" onClick={() => void setWithdrawalStatus("done")}>
                      {working ? "Saving" : "Mark successful"}
                    </button>
                    <button type="button" disabled={working} className="rounded-lg border border-red-500/40 px-3 py-2 text-sm font-semibold text-red-700 dark:text-red-400 disabled:opacity-50" onClick={() => void setWithdrawalStatus("rejected")}>
                      Reject and refund
                    </button>
                  </>
                ) : null}
                {selected.record_type === "deposit" ? <p className="text-xs text-muted">Deposits are automatically recorded from wallet credits. No manual approval is required here.</p> : null}
              </aside>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  );
}

function QueuePane({ kind, onChanged }: { kind: string; onChanged?: () => void }) {
  const { toast } = useToast();
  const copy = QUEUE_COPY[kind];
  const [rows, setRows] = useState<QueueRow[]>([]);
  const [filter, setFilter] = useState("open");
  const [busy, setBusy] = useState(true);
  const [reply, setReply] = useState<Record<number, string>>({});
  const [carrier, setCarrier] = useState<Record<number, string>>({});
  const [tracking, setTracking] = useState<Record<number, string>>({});
  const [visitSearch, setVisitSearch] = useState("");

  async function load(status = filter, search = visitSearch) {
    setBusy(true);
    try {
      if (kind === "visit") {
        const result = await rpc<Array<Record<string, unknown>>>("sh_admin_visit_search", {
          p_query: search.trim(),
          p_status: status,
        });
        setRows((Array.isArray(result) ? result : []).map((item) => ({
          id: Number(item.desk_id || 0),
          kind: "visit",
          user_id: String(item.user_id || ""),
          member: String(item.member || "Member"),
          email: String(item.email || ""),
          phone: String(item.phone || ""),
          tier: String(item.tier || "none"),
          title: `${item.kind === "audio" ? "Audio call" : "Physical visit"} · ${item.duration_min} min`,
          detail: String(item.detail || item.notes || ""),
          amount: Number(item.health_cost || 0),
          status: String(item.status || "scheduled"),
          reply: null,
          created_at: String(item.created_at || item.scheduled_at || new Date().toISOString()),
          public_reference: String(item.public_reference || ""),
          account_number: String(item.account_number || ""),
          appointment_id: Number(item.appointment_id || 0),
          scheduled_at: String(item.scheduled_at || ""),
        } as QueueRow)));
      } else {
        const data = await rpc<QueueRow[]>("sh_admin_queue", { p_kind: kind, p_status: status });
        setRows(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not load the queue");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    setFilter("open");
    void load("open");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  async function act(id: number, status: string) {
    try {
      await rpc("sh_admin_act", { p_id: id, p_status: status, p_reply: reply[id] || "" });
      toast(status === "rejected" ? "Returned to the wallet" : "Saved");
      await load();
      onChanged?.();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update");
    }
  }

  async function fulfill(id: number, status: string) {
    try {
      await rpc("sh_admin_fulfill", {
        p_id: id,
        p_status: status,
        p_carrier: carrier[id] || "",
        p_tracking: tracking[id] || "",
      });
      toast("The member can see this step");
      await load();
      onChanged?.();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update the order");
    }
  }

  return (
    <section className="grid gap-4">
      <div>
        <h1 className="text-3xl">{copy.title}</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">{copy.lead}</p>
      </div>
      {kind === "visit" ? (
        <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void load(filter); }}>
          <input
            value={visitSearch}
            onChange={(event) => setVisitSearch(event.target.value)}
            placeholder="Search by Visit ID, funding account, email or phone"
            className="min-w-0 flex-1 rounded-xl border border-border bg-bg px-3 py-2.5 text-sm"
          />
          <button type="submit" className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-fg">Search visits</button>
        </form>
      ) : null}
      <div className="flex gap-3 text-sm">
        {["open", "done", "all"].map((id) => (
          <button
            key={id}
            type="button"
            className={filter === id ? "font-semibold text-fg" : "text-muted"}
            onClick={() => {
              setFilter(id);
              void load(id);
            }}
          >
            {id === "all" ? "All" : id === "open" ? "Waiting" : "Closed"}
          </button>
        ))}
      </div>
      {busy ? <HeartbeatLoader label="Loading the queue" /> : null}
      {!busy && rows.length === 0 ? <p className="text-sm text-muted">Nothing in this list.</p> : null}
      <ul className="grid">
        {rows.map((row) => (
          <li key={row.id} className="grid gap-2 border-b border-border py-4">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-semibold">{row.member}</p>
              <StatusChip label={row.tier} tone={row.tier === "prime" ? "ok" : "muted"} />
              <StatusChip label={row.status} tone={statusTone(row.status)} />
              <span className="text-xs text-muted">{when(row.created_at)}</span>
            </div>
            {kind === "visit" ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                {row.public_reference ? <ScannableRecordId value={row.public_reference} label="Visit ID" /> : null}
                {row.account_number ? <span className="text-xs text-muted">Funding account: <strong className="font-mono">{row.account_number}</strong></span> : null}
              </div>
            ) : null}
            <p className="text-sm">{row.title}</p>
            {row.detail ? <p className="whitespace-pre-wrap text-sm text-muted">{row.detail}</p> : null}
            {kind === "pharmacy" ? (
              <p className="text-sm text-muted">
                {row.fulfill === "delivery" ? "Delivery" : "Pickup"}
                {row.ship_phone ? ` · ${row.ship_phone}` : ""}
                {row.ship_state ? ` · ${row.ship_state}` : ""}
                {row.ship_address ? ` · ${row.ship_address}` : ""}
                {row.ship_landmark ? ` · ${row.ship_landmark}` : ""}
                {row.member_status ? ` · step ${row.member_status}` : ""}
                {row.carrier ? ` · ${row.carrier}` : ""}
                {row.tracking_ref ? ` · ${row.tracking_ref}` : ""}
              </p>
            ) : null}
            <p className="text-xs text-muted">
              {row.email} {row.phone ? `· ${row.phone}` : ""} {row.amount != null ? `· ${money(row.amount)}` : ""}
            </p>
            {row.reply ? <p className="text-sm">Reply: {row.reply}</p> : null}
            {row.status === "open" || row.status === "confirmed" ? (
              <div className="flex flex-wrap items-center gap-2">
                {kind === "enquiry" ? (
                  <input
                    value={reply[row.id] || ""}
                    onChange={(e) => setReply((m) => ({ ...m, [row.id]: e.target.value }))}
                    placeholder="Reply for the record"
                    className="min-w-[16rem] flex-1 rounded-lg border border-border bg-bg px-3 py-2 text-sm"
                  />
                ) : null}
                {kind === "visit" && row.status === "open" && row.id > 0 ? (
                  <button type="button" className="text-sm font-semibold text-primary" onClick={() => void act(row.id, "confirmed")}>
                    Confirm
                  </button>
                ) : null}
                {kind === "pharmacy" ? (
                  <>
                    {row.fulfill === "delivery" ? (
                      <>
                        <input
                          value={carrier[row.id] || row.carrier || ""}
                          onChange={(e) => setCarrier((m) => ({ ...m, [row.id]: e.target.value }))}
                          placeholder="Courier"
                          className="w-32 rounded-lg border border-border bg-bg px-3 py-2 text-sm"
                        />
                        <input
                          value={tracking[row.id] || row.tracking_ref || ""}
                          onChange={(e) => setTracking((m) => ({ ...m, [row.id]: e.target.value }))}
                          placeholder="Waybill"
                          className="w-40 rounded-lg border border-border bg-bg px-3 py-2 text-sm"
                        />
                      </>
                    ) : null}
                    <button type="button" className="text-sm font-semibold text-primary" onClick={() => void fulfill(row.id, "preparing")}>
                      Preparing
                    </button>
                    {row.fulfill === "delivery" ? (
                      <button type="button" className="text-sm font-semibold text-primary" onClick={() => void fulfill(row.id, "dispatched")}>
                        On the way
                      </button>
                    ) : (
                      <button type="button" className="text-sm font-semibold text-primary" onClick={() => void fulfill(row.id, "ready")}>
                        Ready for pickup
                      </button>
                    )}
                    <button type="button" className="text-sm font-semibold text-primary" onClick={() => void fulfill(row.id, "delivered")}>
                      {row.fulfill === "delivery" ? "Delivered" : "Collected"}
                    </button>
                  </>
                ) : kind === "visit" ? (
                  row.id > 0 && row.status === "confirmed" ? (
                    <button type="button" className="text-sm font-semibold text-primary" onClick={() => void act(row.id, "done")}>
                      Mark completed
                    </button>
                  ) : null
                ) : (
                  <button type="button" className="text-sm font-semibold text-primary" onClick={() => void act(row.id, kind === "enquiry" ? "replied" : "done")}>
                    {copy.done}
                  </button>
                )}
                {kind === "withdraw" ? (
                  <button type="button" className="text-sm font-semibold text-danger" onClick={() => void act(row.id, "rejected")}>
                    Reject and refund
                  </button>
                ) : null}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function PharmacyOrdersPane() {
  const { toast } = useToast();
  const [rows, setRows] = useState<PharmacyOrderRow[]>([]);
  const [filter, setFilter] = useState("open");
  const [busy, setBusy] = useState(true);
  const [carrier, setCarrier] = useState<Record<number, string>>({});
  const [tracking, setTracking] = useState<Record<number, string>>({});

  async function load(status = filter) {
    setBusy(true);
    try {
      const result = await rpc<PharmacyOrderRow[]>("sh_admin_pharmacy_orders", { p_status: status });
      setRows(Array.isArray(result) ? result : []);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not load pharmacy orders");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void load("open");
    // Load the waiting queue once on entry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function fulfil(order: PharmacyOrderRow, status: string) {
    const courier = carrier[order.id] || order.carrier || "";
    const waybill = tracking[order.id] || order.tracking_ref || "";
    if (status === "dispatched" && (!courier.trim() || !waybill.trim())) {
      toast("Add the courier and waybill before dispatching this order.");
      return;
    }
    try {
      await rpc("sh_admin_fulfill_order", {
        p_order_id: order.id,
        p_status: status,
        p_carrier: courier,
        p_tracking: waybill,
      });
      toast(`Order ${order.order_number} updated`);
      await load();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not update this order");
    }
  }

  return (
    <section className="grid gap-4">
      <div>
        <h1 className="text-3xl">Pharmacy orders</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          One record per paid checkout. Open an order to review all products, quantities and delivery details before updating its progress.
        </p>
      </div>

      <div className="flex gap-4 text-sm">
        {(["open", "done", "all"] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            className={filter === value ? "font-semibold text-fg" : "text-muted"}
            onClick={() => {
              setFilter(value);
              void load(value);
            }}
          >
            {value === "open" ? "Waiting" : value === "done" ? "Completed" : "All orders"}
          </button>
        ))}
      </div>

      {busy ? <HeartbeatLoader label="Loading pharmacy orders" /> : null}
      {!busy && rows.length === 0 ? <p className="text-sm text-muted">No orders in this view.</p> : null}

      <ul className="grid gap-3">
        {rows.map((order) => {
          const nextStep = order.member_status === "paid"
            ? { status: "preparing", label: "Start preparing" }
            : order.member_status === "preparing"
              ? order.fulfill === "pickup"
                ? { status: "ready", label: "Ready for pickup" }
                : { status: "dispatched", label: "Dispatch order" }
              : order.member_status === "ready" || order.member_status === "dispatched"
                ? { status: "delivered", label: order.fulfill === "pickup" ? "Mark collected" : "Mark delivered" }
                : null;

          return (
            <li key={order.id} className="grid gap-3 rounded-xl border border-border p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-sm font-semibold">{order.order_number}</p>
                  {order.transaction_id ? (
                    <p className="mt-1 break-all font-mono text-xs text-muted">Trans ID: {order.transaction_id}</p>
                  ) : null}
                  <p className="mt-1 font-semibold">{order.member}</p>
                  <p className="text-xs text-muted">{order.email} {order.phone ? `· ${order.phone}` : ""}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <StatusChip label={order.tier} tone={order.tier === "prime" ? "ok" : "muted"} />
                  <StatusChip label={order.member_status} tone={statusTone(order.member_status)} />
                </div>
              </div>

              <div className="grid gap-2 text-sm">
                {order.items.map((item, index) => (
                  <div key={item.sku || `${item.name}-${index}`} className="flex justify-between gap-3">
                    <span>{item.name} × {item.quantity}</span>
                    <span className="tabular-nums text-muted">{money(Number(item.line_total))}</span>
                  </div>
                ))}
                <div className="mt-1 flex justify-between border-t border-border pt-2 font-semibold">
                  <span>{order.item_count} units · {order.fulfill === "delivery" ? "Delivery" : "Pickup"}</span>
                  <span className="tabular-nums">{money(Number(order.amount))}</span>
                </div>
              </div>

              {order.fulfill === "delivery" ? (
                <div className="grid gap-2 text-sm text-muted">
                  <p>{[order.ship_phone,order.ship_state,order.ship_address,order.ship_landmark].filter(Boolean).join(" · ") || "No delivery details supplied"}</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      value={carrier[order.id] ?? order.carrier ?? ""}
                      onChange={(event) => setCarrier((current) => ({ ...current, [order.id]: event.target.value }))}
                      placeholder="Courier name"
                      className="rounded-lg border border-border bg-bg px-3 py-2 text-sm text-fg"
                      disabled={order.status === "done"}
                    />
                    <input
                      value={tracking[order.id] ?? order.tracking_ref ?? ""}
                      onChange={(event) => setTracking((current) => ({ ...current, [order.id]: event.target.value }))}
                      placeholder="Waybill / tracking reference"
                      className="rounded-lg border border-border bg-bg px-3 py-2 text-sm text-fg"
                      disabled={order.status === "done"}
                    />
                  </div>
                </div>
              ) : null}

              <p className="text-xs text-muted">Placed {when(order.created_at)}{order.carrier ? ` · ${order.carrier}` : ""}{order.tracking_ref ? ` · waybill ${order.tracking_ref}` : ""}</p>

              {nextStep && order.status !== "done" ? (
                <button
                  type="button"
                  className="w-fit rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-fg"
                  onClick={() => void fulfil(order,nextStep.status)}
                >
                  {nextStep.label}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function infoRows(hit: CodeHit): SlipRow[] {
  return [
    { label: "Member", value: hit.member },
    { label: "Email", value: hit.email || "-" },
    { label: "Phone", value: hit.phone || "-" },
    { label: "Plan", value: hit.tier },
    { label: "Plan quota left", value: hit.plan_quota == null ? "None" : `${hit.plan_quota}%` },
    { label: "Care Quota code", value: hit.code },
    { label: "Allocated", value: `${hit.allocated}%` },
    { label: "Remaining", value: `${hit.remaining}%` },
    { label: "Code status", value: hit.status },
    { label: "Issued", value: when(hit.issued_at) },
    { label: "Funding account", value: hit.account_number || "None" },
  ];
}

function ReceptionPane() {
  const { toast } = useToast();
  const [code, setCode] = useState("");
  const [hit, setHit] = useState<CodeHit | null>(null);
  const [uses, setUses] = useState<CodeUse[]>([]);
  const [used, setUsed] = useState("5");
  const [note, setNote] = useState("");
  const [cardCode, setCardCode] = useState("");
  const [card, setCard] = useState<CardHit | null>(null);
  const [orderNumber, setOrderNumber] = useState("");
  const [orderHit, setOrderHit] = useState<PharmacyOrderHit | null>(null);
  const [moneyHit, setMoneyHit] = useState<MoneyRecord | null>(null);
  const [visitHit, setVisitHit] = useState<AdminVisitHit | null>(null);
  const [orderBusy, setOrderBusy] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const [scannerStatus, setScannerStatus] = useState("Camera scanner is closed.");
  const [imageScanBusy, setImageScanBusy] = useState(false);
  const orderVideoRef = useRef<HTMLVideoElement | null>(null);

  async function loadUses(value: string) {
    try {
      const data = await rpc<CodeUse[]>("sh_admin_code_uses", { p_code: value });
      setUses(Array.isArray(data) ? data : []);
    } catch {
      setUses([]);
    }
  }

  async function lookup(e?: FormEvent) {
    e?.preventDefault();
    try {
      const next = await rpc<CodeHit>("sh_admin_lookup_code", { p_code: code });
      setHit(next);
      await loadUses(next.code || code);
    } catch (err) {
      setHit(null);
      setUses([]);
      toast(err instanceof Error ? err.message : "No code");
    }
  }

  async function redeem(e: FormEvent) {
    e.preventDefault();
    try {
      const next = await rpc<CodeHit>("sh_admin_use_code", {
        p_code: code,
        p_percent: Number(used),
        p_note: note,
      });
      setHit(next);
      setNote("");
      await loadUses(next.code || code);
      toast("Code updated");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update the code");
    }
  }

  function buildusageTable() {
    return {
      head: ["When", "Used", "Covered", "Staff"],
      body: uses.map((row) => [
        when(row.at),
        `${row.percent}%`,
        row.note || "-",
        row.staff || "-",
      ]),
    };
  }

  const lookupOrder = useCallback(async (value: string) => {
    const raw = value.trim().toUpperCase();
    const input = raw.replace(/\s+/g, "");
    if (!input) {
      toast("Enter or scan a desk record ID.");
      return;
    }
    setOrderNumber(input);
    setOrderBusy(true);
    setScannerError(null);
    setOrderHit(null);
    setMoneyHit(null);
    setVisitHit(null);
    try {
      if (/^SHW-[0-9]{6}-[A-F0-9]{10}$/.test(input) || /^SHD-[0-9]{6}-[A-F0-9]{10}$/.test(input)) {
        const result = await rpc<MoneyRecord>("sh_admin_money_lookup", { p_reference: input });
        setMoneyHit(result);
        setScannerStatus("Withdrawal or deposit ID recognised.");
      } else if (/^SHV-[0-9]{6}-[A-F0-9]{10}$/.test(input)) {
        const result = await rpc<AdminVisitHit>("sh_admin_visit_lookup", { p_reference: input });
        setVisitHit(result);
        setScannerStatus("Visit ID recognised.");
      } else if (/^SHO-[0-9]{6}-[A-F0-9]{8}$/.test(input)) {
        const result = await rpc<PharmacyOrderHit>("sh_admin_lookup_order", { p_order_number: input });
        setOrderHit(result);
        setScannerStatus("Pharmacy order recognised.");
      } else {
        throw new Error("Use a Care Quota code, pharmacy order ID, withdrawal/deposit ID or Visit ID.");
      }
    } catch (error) {
      setOrderHit(null);
      setMoneyHit(null);
      setVisitHit(null);
      setScannerError(error instanceof Error ? error.message : "No desk record matched that ID");
    } finally {
      setOrderBusy(false);
    }
  }, [toast]);

  useEffect(() => {
    if (!scannerOpen) return;

    let disposed = false;
    let stopAfterStart = false;
    let controls: { stop(): void } | null = null;

    async function startCamera() {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        throw new Error("Camera scanning requires a secure HTTPS connection. Enter the order number or upload a QR image instead.");
      }
      setScannerStatus("Loading QR scanner...");
      const { BrowserQRCodeReader } = await loadZXingBrowser();
      if (disposed) return;

      const video = orderVideoRef.current;
      if (!video) throw new Error("Camera preview could not be opened.");

      setScannerStatus("Requesting camera access...");
      const reader = new BrowserQRCodeReader();
      const pendingControls = await reader.decodeFromVideoDevice(
        undefined,
        video,
        (result) => {
          if (disposed || !result || stopAfterStart) return;
          stopAfterStart = true;
          controls?.stop();
          setScannerStatus("Order number detected.");
          setScannerOpen(false);
          void lookupOrder(result.getText());
        },
      );
      controls = pendingControls;

      if (disposed || stopAfterStart) {
        controls.stop();
        return;
      }
      setScannerStatus("Camera ready. Hold the order QR code in view.");
    }

    void startCamera().catch((error: unknown) => {
      if (disposed) return;
      setScannerError(error instanceof Error ? error.message : "The camera could not be opened.");
      setScannerStatus("Camera scanner unavailable.");
    });

    return () => {
      disposed = true;
      controls?.stop();
    };
  }, [scannerOpen, lookupOrder]);

  async function scanOrderImage(file: File) {
    if (!file) return;
    setImageScanBusy(true);
    setScannerError(null);
    setScannerStatus("Reading QR image...");
    const imageUrl = URL.createObjectURL(file);
    try {
      const { BrowserQRCodeReader } = await loadZXingBrowser();
      const reader = new BrowserQRCodeReader();
      const result = await reader.decodeFromImageUrl(imageUrl);
      setScannerStatus("Order number detected.");
      await lookupOrder(result.getText());
    } catch (error) {
      setScannerError(error instanceof Error
        ? error.message
        : "No readable QR code was found. Try a clearer image or enter the order number.");
      setScannerStatus("QR image could not be read.");
    } finally {
      URL.revokeObjectURL(imageUrl);
      setImageScanBusy(false);
    }
  }

  async function lookupCard(e: FormEvent) {
    e.preventDefault();
    try {
      setCard(await rpc<CardHit>("sh_admin_lookup_card", { p_code: cardCode }));
    } catch (err) {
      setCard(null);
      toast(err instanceof Error ? err.message : "No card");
    }
  }

  function cardRows(hitCard: CardHit): SlipRow[] {
    return [
      { label: "Card code", value: hitCard.code },
      { label: "Card type", value: hitCard.type },
      { label: "Paid", value: money(hitCard.cost) },
      { label: "Status", value: hitCard.status },
      { label: "Issued", value: when(hitCard.issued_at) },
      { label: "Member", value: hitCard.member },
      { label: "Email", value: hitCard.email || "-" },
      { label: "Phone", value: hitCard.phone || "-" },
      { label: "Plan", value: hitCard.tier },
    ];
  }

  return (
    <section className="grid max-w-xl gap-8">
      <div>
        <h1 className="text-3xl">Reception</h1>
        <p className="mt-2 text-sm text-muted">
          Check Care Quota codes, appointment cards and pharmacy order numbers. Order numbers can be typed, scanned from the member’s QR code or read by a handheld scanner.
        </p>
      </div>
      <form className="flex gap-2" onSubmit={lookup}>
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="SH- code"
          className="flex-1 rounded-xl border border-border bg-bg px-3 py-2.5 font-mono"
        />
        <button type="submit" className="btn-press rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-fg">
          Check
        </button>
      </form>
      {hit ? (
        <div className="grid gap-2 border-b border-border pb-4 text-sm">
          <p className="font-semibold">{hit.member}</p>
          <p className="text-muted">{hit.email} {hit.phone ? `· ${hit.phone}` : ""}</p>
          <p>Plan {hit.tier} · plan quota left {hit.plan_quota ?? "none"}%</p>
          <p>Code {hit.code} · {hit.remaining}% left of {hit.allocated}% · {hit.status === "active" ? <span className="font-bold text-emerald-700 dark:text-emerald-400">ACTIVE</span> : <span className="font-bold text-red-700 dark:text-red-400">{hit.status === "used" ? "USED" : hit.status === "cancelled" ? "CANCELLED" : hit.status === "expired" ? "EXPIRED" : "ERROR"}</span>}</p>
          <p className="text-muted">Funding account {hit.account_number || "none"} · issued {when(hit.issued_at)}</p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
            <button type="button" className="text-sm font-semibold text-primary" onClick={() => printSlip("Care Quota information", infoRows(hit))}>
              Print information
            </button>
            <button type="button" className="text-sm font-semibold text-primary" onClick={() => void downloadSlip(`care-quota-${hit.code}.pdf`, "Care Quota information", infoRows(hit))}>
              Download information
            </button>
            <button type="button" className="text-sm font-semibold text-primary" onClick={() => printSlip("Care Quota usage history", infoRows(hit).slice(0, 6), uses.length ? buildusageTable() : undefined)}>
              Print usage history
            </button>
            <button type="button" className="text-sm font-semibold text-primary" onClick={() => void downloadSlip(`care-usage-${hit.code}.pdf`, "Care Quota usage history", infoRows(hit).slice(0, 6), uses.length ? buildusageTable() : undefined)}>
              Download usage history
            </button>
          </div>
          <h2 className="pt-3 text-sm font-semibold">Uses of this code</h2>
          {uses.length === 0 ? <p className="text-muted">No desk use recorded yet.</p> : null}
          {uses.map((row, i) => (
            <p key={`${row.at}-${i}`} className="text-muted">
              {when(row.at)} · {row.percent}% · {row.note || "No note"} · {row.staff || "Desk"}
            </p>
          ))}
          <form className="mt-2 grid gap-2" onSubmit={redeem}>
            <label className="grid gap-1 text-xs text-muted">
              Percent used at the desk
              <input value={used} onChange={(e) => setUsed(e.target.value)} inputMode="decimal" className="rounded-lg border border-border bg-bg px-3 py-2 text-sm text-fg" />
            </label>
            <label className="grid gap-1 text-xs text-muted">
              What it covered
              <input value={note} onChange={(e) => setNote(e.target.value)} className="rounded-lg border border-border bg-bg px-3 py-2 text-sm text-fg" />
            </label>
            <button type="submit" className="btn-press w-fit text-sm font-semibold text-primary">
              Record use
            </button>
          </form>
        </div>
      ) : null}

      <div className="grid gap-3 border-b border-border pb-6">
        <div>
          <h2 className="text-xl">Desk record lookup</h2>
          <p className="mt-1 text-sm text-muted">Enter or scan a Care Quota, pharmacy, withdrawal, deposit or visit ID.</p>
        </div>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void lookupOrder(orderNumber);
          }}
        >
          <input
            value={orderNumber}
            onChange={(event) => setOrderNumber(event.target.value.toUpperCase())}
            placeholder="SHW / SHD / SHV / SHO record ID"
            autoComplete="off"
            className="min-w-0 flex-1 rounded-xl border border-border bg-bg px-3 py-2.5 font-mono text-sm"
          />
          <button type="submit" disabled={orderBusy} className="btn-press rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-fg disabled:opacity-50">
            {orderBusy ? "Checking" : "Find order"}
          </button>
          <button
            type="button"
            className="rounded-lg border border-border px-4 py-2 text-sm font-semibold"
            onClick={() => {
              setScannerError(null);
              setScannerOpen((open) => !open);
            }}
          >
            {scannerOpen ? "Close camera" : "Scan with camera"}
          </button>
        </form>
        {scannerOpen ? (
          <div className="grid gap-2">
            <video
              ref={orderVideoRef}
              muted
              playsInline
              autoPlay
              className="max-h-72 w-full rounded-lg bg-black object-cover"
              aria-label="Camera view for scanning a Sure Health desk record QR code"
            />
            <p className="text-sm text-muted" role="status">{scannerStatus}</p>
            <p className="text-xs text-muted">Allow camera access when your browser asks, then hold the order QR code steady in the frame.</p>
          </div>
        ) : null}
        <label className="grid w-fit gap-1 text-sm">
          <span className="font-medium">Or upload a QR image</span>
          <input
            type="file"
            accept="image/*"
            disabled={imageScanBusy}
            className="max-w-full text-xs text-muted file:mr-3 file:rounded-lg file:border file:border-border file:bg-bg file:px-3 file:py-2 file:text-sm file:font-semibold file:text-fg"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void scanOrderImage(file);
            }}
          />
        </label>
        {imageScanBusy ? <p className="text-xs text-muted" role="status">Reading QR image...</p> : null}
        {scannerError ? <p className="text-sm text-danger" role="alert">{scannerError}</p> : null}
        <p className="text-xs text-muted">A handheld scanner can also type the order number into the field above.</p>

        {moneyHit ? (
          <div className="grid gap-3 rounded-xl border border-border p-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-mono font-semibold">{moneyHit.public_reference}</p>
                <p className="mt-1 font-semibold">{moneyHit.member}</p>
                <p className="text-xs text-muted">{moneyHit.email} · {moneyHit.phone}</p>
              </div>
              {moneyStatusLabel(moneyHit)}
            </div>
            <ScannableRecordId value={moneyHit.public_reference} label={moneyHit.record_type === "withdrawal" ? "Withdrawal ID" : "Deposit ID"} />
            <p>Type: {moneyHit.record_type === "withdrawal" ? "Withdrawal" : moneyHit.source}</p>
            <p>Amount: <strong>{money(Number(moneyHit.amount))}</strong></p>
            <p>Funding account: <strong className="font-mono">{moneyHit.account_number || "None"}</strong></p>
            {moneyHit.record_type === "withdrawal" ? (
              <>
                <p>Bank: {moneyHit.bank_name || "-"}</p>
                <p>Account name: {moneyHit.bank_account_name || "-"}</p>
                <p>Bank account: {moneyHit.bank_account || "-"}</p>
                <p className="text-muted">Created {when(moneyHit.created_at)} · {moneyHit.handled_at ? `Processed ${when(moneyHit.handled_at)}` : "Not processed"}</p>
                {moneyHit.detail ? <p className="whitespace-pre-wrap text-muted">{moneyHit.detail}</p> : null}
                {moneyHit.raw_status === "open" && moneyHit.desk_id ? (
                  <div className="flex flex-wrap gap-4">
                    <button type="button" className="font-semibold text-primary" onClick={() => void rpc("sh_admin_act", { p_id: moneyHit.desk_id, p_status: "done", p_reply: "" }).then(() => lookupOrder(moneyHit.public_reference)).catch((err) => toast(err.message))}>Mark successful</button>
                    <button type="button" className="font-semibold text-danger" onClick={() => void rpc("sh_admin_act", { p_id: moneyHit.desk_id, p_status: "rejected", p_reply: "" }).then(() => lookupOrder(moneyHit.public_reference)).catch((err) => toast(err.message))}>Reject and refund</button>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="text-muted">{moneyHit.source === "Test credit" ? "Test-mode wallet credit. This is not a bank deposit." : "Automatically recorded wallet deposit."}</p>
            )}
            <div className="flex flex-wrap gap-4 border-t border-border pt-3">
              <button type="button" className="font-semibold text-primary" onClick={() => printSlip("Withdrawal / Deposit information", [
                { label: "Reference", value: moneyHit.public_reference },
                { label: "Type", value: moneyHit.record_type },
                { label: "Member", value: moneyHit.member },
                { label: "Funding account", value: moneyHit.account_number || "-" },
                { label: "Amount", value: money(Number(moneyHit.amount)) },
                { label: "Status", value: moneyHit.display_status },
                { label: "Created", value: when(moneyHit.created_at) },
                { label: "Details", value: moneyHit.detail || moneyHit.note || "-" },
              ])}>Print record</button>
              <button type="button" className="font-semibold text-primary" onClick={() => void downloadSlip(`${moneyHit.public_reference}.pdf`, "Withdrawal / Deposit information", [
                { label: "Reference", value: moneyHit.public_reference },
                { label: "Type", value: moneyHit.record_type },
                { label: "Member", value: moneyHit.member },
                { label: "Funding account", value: moneyHit.account_number || "-" },
                { label: "Amount", value: money(Number(moneyHit.amount)) },
                { label: "Status", value: moneyHit.display_status },
                { label: "Created", value: when(moneyHit.created_at) },
                { label: "Details", value: moneyHit.detail || moneyHit.note || "-" },
              ])}>Download record</button>
            </div>
          </div>
        ) : null}

        {visitHit ? (
          <div className="grid gap-2 rounded-xl border border-border p-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-mono font-semibold">{visitHit.public_reference}</p>
                <p className="mt-1 font-semibold">{visitHit.member}</p>
                <p className="text-xs text-muted">{visitHit.email} · {visitHit.phone}</p>
              </div>
              <span className={visitHit.status === "done" ? "font-bold text-emerald-700 dark:text-emerald-400" : ["cancelled","rejected"].includes(visitHit.status) ? "font-bold text-red-700 dark:text-red-400" : "font-semibold text-muted"}>
                {visitHit.status === "done" ? "SUCCESSFUL" : ["cancelled","rejected"].includes(visitHit.status) ? "ERROR" : visitHit.status.toUpperCase()}
              </span>
            </div>
            <ScannableRecordId value={visitHit.public_reference} label="Visit ID" />
            <p>Funding account: <strong className="font-mono">{visitHit.account_number || "None"}</strong></p>
            <p>{visitHit.kind === "audio" ? "Audio consultation" : "Physical consultation"} · {visitHit.duration_min} min</p>
            <p>Scheduled: {when(visitHit.scheduled_at)}</p>
            <p>Cost: {money(Number(visitHit.health_cost))} · {visitHit.tier} plan</p>
            {visitHit.detail || visitHit.notes ? <p className="whitespace-pre-wrap text-muted">{visitHit.detail || visitHit.notes}</p> : null}
          </div>
        ) : null}

        {orderHit ? (
          <div className="grid gap-3 rounded-xl border border-border p-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-mono text-sm font-semibold">{orderHit.order_number}</p>
                <p className="mt-1 font-semibold">{orderHit.member}</p>
                <p className="text-xs text-muted">{orderHit.email} {orderHit.phone ? `· ${orderHit.phone}` : ""}</p>
                {orderHit.transaction_id ? (
                  <p className="mt-1 font-mono text-xs text-muted">Transaction ID: {orderHit.transaction_id}</p>
                ) : null}
              </div>
              <StatusChip label={orderHit.member_status} tone={statusTone(orderHit.member_status)} />
            </div>

            <div className="grid gap-2">
              {orderHit.items.map((item,index) => (
                <div key={item.sku || `${item.name}-${index}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-b border-border pb-2 last:border-0">
                  <div>
                    <p className="font-medium">{item.name} × {item.quantity}</p>
                    <p className="text-xs text-muted">{item.sku || "No SKU"} · {money(Number(item.unit_price))} each</p>
                  </div>
                  <p className="font-semibold tabular-nums">{money(Number(item.line_total))}</p>
                </div>
              ))}
            </div>

            <div className="grid gap-1 border-t border-border pt-3">
              <p className="font-semibold">Total · {money(Number(orderHit.amount))}</p>
              <p className="text-muted">{orderHit.fulfill === "pickup" ? "Pickup at the dispensary" : "Delivery"}</p>
              {orderHit.ship_phone ? <p className="text-muted">Courier phone: {orderHit.ship_phone}</p> : null}
              {orderHit.ship_address ? <p className="text-muted">{orderHit.ship_address}</p> : null}
              {orderHit.ship_landmark ? <p className="text-muted">{orderHit.ship_landmark}</p> : null}
              {orderHit.ship_state ? <p className="text-muted">{orderHit.ship_state}</p> : null}
              {orderHit.carrier ? <p className="text-muted">Courier: {orderHit.carrier}</p> : null}
              {orderHit.tracking_ref ? <p className="text-muted">Waybill: {orderHit.tracking_ref}</p> : null}
              {orderHit.note ? <p className="text-muted">Note: {orderHit.note}</p> : null}
              <p className="text-xs text-muted">Placed {when(orderHit.created_at)} · {orderHit.tier} member</p>
            </div>

            <PharmacyOrderReceiptActions
              order={{
                orderNumber: orderHit.order_number,
                transactionId: orderHit.transaction_id,
                createdAt: orderHit.created_at,
                totalHealth: Number(orderHit.amount),
                fulfilment: orderHit.fulfill,
                status: orderHit.member_status,
                memberName: orderHit.member,
                memberEmail: orderHit.email,
                memberPhone: orderHit.phone,
                memberTier: orderHit.tier,
                deliveryPhone: orderHit.ship_phone,
                deliveryAddress: orderHit.ship_address,
                deliveryState: orderHit.ship_state,
                deliveryLandmark: orderHit.ship_landmark,
                courier: orderHit.carrier,
                trackingReference: orderHit.tracking_ref,
                note: orderHit.note,
                items: orderHit.items.map((item) => ({
                  sku: item.sku,
                  name: item.name,
                  quantity: Number(item.quantity),
                  unitPriceHealth: Number(item.unit_price),
                  lineTotalHealth: Number(item.line_total),
                })),
              }}
            />
          </div>
        ) : null}
      </div>

      <div className="grid gap-3">
        <h2 className="text-xl">Appointment card</h2>
        <p className="text-sm text-muted">The member shows an SC- code. Confirm the card type, then print or download the slip.</p>
        <form className="flex gap-2" onSubmit={lookupCard}>
          <input
            value={cardCode}
            onChange={(e) => setCardCode(e.target.value.toUpperCase())}
            placeholder="SC- code"
            className="flex-1 rounded-xl border border-border bg-bg px-3 py-2.5 font-mono"
          />
          <button type="submit" className="btn-press rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-fg">
            Check card
          </button>
        </form>
        {card ? (
          <div className="grid gap-2 text-sm">
            <p className="font-semibold">{card.member} · {card.type} card</p>
            <p>Code {card.code} · {card.status} · {money(card.cost)}</p>
            <p className="text-muted">{card.email} {card.phone ? `· ${card.phone}` : ""} · plan {card.tier}</p>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              <button type="button" className="text-sm font-semibold text-primary" onClick={() => printSlip("Appointment card", cardRows(card))}>
                Print card slip
              </button>
              <button type="button" className="text-sm font-semibold text-primary" onClick={() => void downloadSlip(`appointment-${card.code}.pdf`, "Appointment card", cardRows(card))}>
                Download card slip
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

const CHART_KINDS = [
  { id: "complaint", label: "Complaint" },
  { id: "diagnosis", label: "Diagnosis" },
  { id: "medication", label: "Medication" },
  { id: "progress", label: "Progress" },
  { id: "plan", label: "Plan" },
  { id: "next_visit", label: "Next visit" },
];

function PatientsPane() {
  const { toast } = useToast();
  const [q, setQ] = useState("");
  const [list, setList] = useState<PatientSum[]>([]);
  const [folder, setFolder] = useState<PatientFolder | null>(null);
  const [notes, setNotes] = useState<ChartNote[]>([]);
  const [tab, setTab] = useState<"info" | "chart" | "codes" | "visits" | "wallet">("info");
  const [kind, setKind] = useState("complaint");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(true);

  async function search(query = q) {
    setBusy(true);
    try {
      const data = await rpc<PatientSum[]>("sh_admin_patients", { p_query: query });
      setList(Array.isArray(data) ? data : []);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Search failed");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void search("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function open(id: string) {
    try {
      setFolder(await rpc<PatientFolder>("sh_admin_patient", { p_id: id }));
      setTab("info");
      try {
        const rows = await rpc<ChartNote[]>("sh_admin_records", { p_user: id });
        setNotes(Array.isArray(rows) ? rows : []);
      } catch {
        setNotes([]);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not open the folder");
    }
  }

  async function saveNote(e: FormEvent) {
    e.preventDefault();
    if (!folder) return;
    try {
      await rpc("sh_admin_add_record", { p_user: folder.id, p_kind: kind, p_body: body });
      setBody("");
      const rows = await rpc<ChartNote[]>("sh_admin_records", { p_user: folder.id });
      setNotes(Array.isArray(rows) ? rows : []);
      toast("Saved on the chart");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save the note");
    }
  }

  const tabs = [
    { id: "info" as const, label: "Information" },
    { id: "chart" as const, label: "Medical history" },
    { id: "codes" as const, label: "Codes" },
    { id: "visits" as const, label: "Visits" },
    { id: "wallet" as const, label: "Wallet" },
  ];

  return (
    <section className="grid gap-4">
      <div>
        <h1 className="text-3xl">Patients</h1>
        <p className="mt-2 text-sm text-muted">
          Search by name, email, phone, funding account, or Care Quota code. Open a folder, then use the tabs for the file, the chart, and the codes.
        </p>
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} className="flex-1 rounded-xl border border-border bg-bg px-3 py-2.5 text-sm" placeholder="Search" />
        <button type="submit" className="btn-press rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-fg">Search</button>
      </form>
      {busy ? <HeartbeatLoader label="Finding members" /> : null}
      <ul>
        {list.map((p) => (
          <li key={p.id} className="border-b border-border">
            <button type="button" className="flex w-full items-center justify-between gap-3 py-3 text-left" onClick={() => void open(p.id)}>
              <span>
                <span className="block font-semibold">{p.member}</span>
                <span className="text-xs text-muted">{p.email || p.phone || "No contact yet"}</span>
              </span>
              <span className="text-xs text-muted">{p.tier} · {formatHealth(Number(p.balance))}</span>
            </button>
          </li>
        ))}
      </ul>
      {folder ? (
        <div className="grid gap-4 border-t border-border pt-4 text-sm">
          <h2 className="text-2xl">{folder.member}</h2>
          <div role="tablist" aria-label="Patient folder" className="flex gap-1 overflow-x-auto border-b border-border">
            {tabs.map((item) => {
              const on = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setTab(item.id)}
                  className={`relative min-h-10 shrink-0 px-3 text-sm font-semibold ${on ? "text-primary" : "text-muted"}`}
                >
                  {item.label}
                  {on ? <span className="tab-mark" /> : null}
                </button>
              );
            })}
          </div>
          {tab === "info" ? (
            <div key="info" className="tab-in grid gap-1">
              <p className="text-muted">{folder.email} · {folder.phone || "no phone"} · {folder.username || "no username"}</p>
              <p>Plan {folder.tier || "none"} · quota left {folder.quota ?? "none"}% {folder.expires ? `· plan ends ${when(folder.expires)}` : ""}</p>
              <p>{[folder.gender, folder.dob, folder.nationality, folder.state, folder.address].filter(Boolean).join(" · ") || "Profile still thin"}</p>
              <p>Blood {folder.blood_group || "unknown"} · genotype {folder.genotype || "unknown"}</p>
              <p>Next of kin {folder.kin || "not set"} {folder.kin_phone || ""}</p>
            </div>
          ) : null}
          {tab === "chart" ? (
            <div key="chart" className="tab-in grid gap-3">
              <p className="text-muted">What the clinician writes while the person is under care. Members do not see this chart.</p>
              <form className="grid gap-2" onSubmit={saveNote}>
                <select value={kind} onChange={(e) => setKind(e.target.value)} className="rounded-xl border border-border bg-bg px-3 py-2 text-sm">
                  {CHART_KINDS.map((item) => (
                    <option key={item.id} value={item.id}>{item.label}</option>
                  ))}
                </select>
                <textarea
                  required
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={4}
                  placeholder="Sickness, medicine given, progress, or the next visit"
                  className="rounded-xl border border-border bg-bg px-3 py-2 text-sm"
                />
                <button type="submit" className="btn-press w-fit text-sm font-semibold text-primary">Save on the chart</button>
              </form>
              {notes.length === 0 ? <p className="text-muted">No clinical notes yet.</p> : null}
              {notes.map((note) => (
                <p key={note.id}>
                  <span className="font-semibold">{CHART_KINDS.find((k) => k.id === note.kind)?.label || note.kind}</span>
                  <span className="text-muted"> · {when(note.at)} · {note.author || "Desk"}</span>
                  <span className="mt-1 block whitespace-pre-wrap">{note.body}</span>
                </p>
              ))}
            </div>
          ) : null}
          {tab === "codes" ? (
            <div key="codes" className="tab-in grid gap-1">
              {(folder.codes || []).length === 0 ? <p className="text-muted">No codes.</p> : null}
              {(folder.codes || []).map((c) => (
                <p key={c.code}>{c.code} · {c.remaining}/{c.allocated}% · {c.status} · {when(c.issued_at)}</p>
              ))}
            </div>
          ) : null}
          {tab === "visits" ? (
            <div key="visits" className="tab-in grid gap-1">
              {(folder.visits || []).length === 0 ? <p className="text-muted">No visits.</p> : null}
              {(folder.visits || []).map((v, i) => (
                <p key={`${v.when}-${i}`}>{v.kind} · {when(v.when)} · {v.minutes} min · {v.status} · {v.notes || ""}</p>
              ))}
            </div>
          ) : null}
          {tab === "wallet" ? (
            <div key="wallet" className="tab-in grid gap-1">
              <p>Wallet {money(folder.balance)} · account {folder.account_number}</p>
              <p>Bank {folder.bank_name || "not set"} · {folder.bank_account_name || ""} · {folder.bank_account || ""}</p>
              {(folder.tx || []).map((t, i) => (
                <p key={`${t.at}-${i}`} className="text-muted">{when(t.at)} · {t.kind} · {t.amount} · {t.note}</p>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function RolesPane({ superAdmin }: { superAdmin: boolean }) {
  const { toast } = useToast();
  const [data, setData] = useState<RolesPayload | null>(null);
  const [name, setName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<number | "">("");
  const [invitePassword, setInvitePassword] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [sheet, setSheet] = useState<StaffAction[]>([]);
  const [editRole, setEditRole] = useState<number | "">("");
  const [editPassword, setEditPassword] = useState("");
  const [showInvitePassword, setShowInvitePassword] = useState(false);
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [createdAccess, setCreatedAccess] = useState<{ email: string; password: string } | null>(null);

  async function load() {
    try {
      setData(await rpc<RolesPayload>("sh_admin_roles"));
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not load roles");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function createRole(e: FormEvent) {
    e.preventDefault();
    try {
      await rpc("sh_admin_create_role", { p_name: name });
      setName("");
      toast("Role created");
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create the role");
    }
  }

  async function deleteRole(role: RoleRow) {
    if (!window.confirm(`Delete the custom role "${role.name}"? Reassign all staff and remove pending invites first.`)) return;
    try {
      await rpc("sh_admin_delete_role", { p_role_id: role.id });
      toast("Custom role deleted");
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not delete that role");
    }
  }

  function generatePassword(target: "invite" | "edit") {
    const bytes = new Uint8Array(20);
    window.crypto.getRandomValues(bytes);
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
    const password = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
    if (target === "invite") {
      setInvitePassword(password);
      setShowInvitePassword(true);
    } else {
      setEditPassword(password);
      setShowEditPassword(true);
    }
  }

  async function copyCredentials() {
    if (!createdAccess) return;
    try {
      await navigator.clipboard.writeText(`Email: ${createdAccess.email}\nTemporary password: ${createdAccess.password}\nSign in: /admin`);
      toast("Login details copied. Share them through your approved private channel.");
    } catch {
      toast("Clipboard unavailable. Copy the details from this screen.");
    }
  }

  async function toggle(roleId: number, perm: string, on: boolean) {
    try {
      await rpc("sh_admin_set_permission", { p_role_id: roleId, p_permission: perm, p_on: on });
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not change that");
    }
  }

  async function invite(e: FormEvent) {
    e.preventDefault();
    if (inviteRole === "") return;
    try {
      await rpc("sh_admin_provision", {
        p_email: inviteEmail,
        p_password: invitePassword,
        p_role_id: inviteRole,
      });
      setCreatedAccess({ email: inviteEmail.trim(), password: invitePassword });
      setInviteEmail("");
      setInvitePassword("");
      toast("Staff account created. Share the temporary login details securely.");
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not create that access");
    }
  }

  async function openPerson(email: string, roleId?: number) {
    setPicked(email);
    setEditPassword("");
    setEditRole(roleId ?? "");
    try {
      const data = await rpc<{ actions: StaffAction[] }>("sh_admin_staff_sheet", { p_email: email });
      setSheet(Array.isArray(data?.actions) ? data.actions : []);
    } catch (err) {
      setSheet([]);
      toast(err instanceof Error ? err.message : "Could not open that person");
    }
  }

  async function saveAccess(e: FormEvent) {
    e.preventDefault();
    if (!picked || editRole === "") return;
    try {
      await rpc("sh_admin_provision", {
        p_email: picked,
        p_password: editPassword,
        p_role_id: editRole,
      });
      if (editPassword) setCreatedAccess({ email: picked, password: editPassword });
      setEditPassword("");
      toast(editPassword ? "Password reissued and role saved" : "Role saved");
      await load();
      await openPerson(picked, Number(editRole));
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save that access");
    }
  }

  async function removePerson(email: string) {
    try {
      await rpc("sh_admin_drop_staff", { p_email: email });
      if (picked === email) {
        setPicked(null);
        setSheet([]);
      }
      toast("Staff access removed");
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not remove that access");
    }
  }

  return (
    <section className="grid gap-6">
      <div>
        <h1 className="text-3xl">Roles</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Configure permissions by role, then provision each staff login. The system creates the account; the staff member signs in at /admin and enrols their own authenticator. Login details are not emailed automatically, so share the temporary password through your approved private channel.
        </p>
      </div>
      {!data ? <HeartbeatLoader label="Loading roles" /> : null}
      {(data?.roles || []).map((role) => {
        const builtIn = ["reception", "pharmacy", "clinician", "finance"].includes(role.name.toLowerCase());
        return (
        <div key={role.id} className="grid gap-2 border-b border-border pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{role.name}</h2>
            <div className="flex items-center gap-3">
              <span className="text-xs text-muted">{builtIn ? "Built-in role" : "Custom role"}</span>
              {superAdmin && !builtIn ? (
                <button type="button" className="text-xs font-semibold text-danger hover:underline" onClick={() => void deleteRole(role)}>
                  Delete role
                </button>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {ADMIN_PERMISSIONS.map((perm) => {
              const on = role.permissions.includes(perm.id);
              return (
                <label key={perm.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={(e) => void toggle(role.id, perm.id, e.target.checked)}
                  />
                  {perm.label}
                </label>
              );
            })}
          </div>
        </div>
        );
      })}
      <form className="flex flex-wrap gap-2" onSubmit={createRole}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New role name" className="rounded-xl border border-border bg-bg px-3 py-2 text-sm" />
        <button type="submit" className="text-sm font-semibold text-primary">Create role</button>
      </form>
      {superAdmin ? (
      <form className="grid max-w-md gap-2" onSubmit={invite}>
        <p className="text-sm font-semibold">Provision staff access</p>
        <input type="email" required value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="Staff email" className="rounded-xl border border-border bg-bg px-3 py-2 text-sm" />
        <div className="flex gap-2">
          <input type={showInvitePassword ? "text" : "password"} required minLength={8} value={invitePassword} onChange={(e) => setInvitePassword(e.target.value)} placeholder="Temporary login password" autoComplete="new-password" className="min-w-0 flex-1 rounded-xl border border-border bg-bg px-3 py-2 text-sm" />
          <button type="button" className="rounded-lg border border-border px-3 text-xs" onClick={() => setShowInvitePassword((v) => !v)}>{showInvitePassword ? "Hide" : "Show"}</button>
        </div>
        <button type="button" className="w-fit text-xs font-semibold text-primary" onClick={() => generatePassword("invite")}>Generate secure password</button>
        <select
          required
          value={inviteRole}
          onChange={(e) => setInviteRole(Number(e.target.value))}
          className="rounded-xl border border-border bg-bg px-3 py-2 text-sm"
        >
          <option value="">Role</option>
          {(data?.roles || []).map((r) => (
            <option key={r.id} value={r.id}>{r.name}</option>
          ))}
        </select>
        <button type="submit" className="btn-press w-fit rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-fg">
          Create staff login
        </button>
      </form>
      ) : (
        <p className="text-sm text-muted">Only the super admin can create a password or change one.</p>
      )}
      {createdAccess && superAdmin ? (
        <section className="grid max-w-md gap-2 border-y border-border py-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">New login details</h2>
            <button type="button" className="text-xs text-muted hover:underline" onClick={() => setCreatedAccess(null)}>Dismiss</button>
          </div>
          <p className="text-xs text-muted">This password is shown only in this session. Copy it now and share it through your approved private channel.</p>
          <p className="text-sm">Email: <strong>{createdAccess.email}</strong></p>
          <p className="break-all font-mono text-sm">Temporary password: <strong>{createdAccess.password}</strong></p>
          <button type="button" className="w-fit text-sm font-semibold text-primary" onClick={() => void copyCredentials()}>Copy login details</button>
        </section>
      ) : null}
      <section className="grid max-w-2xl gap-2 border-b border-border pb-4">
        <h2 className="font-semibold">Staff onboarding sequence</h2>
        <ol className="grid gap-1 text-sm text-muted">
          <li>1. Super admin creates the login and assigns a role.</li>
          <li>2. Share the temporary email/password through your approved private channel. The app does not email passwords.</li>
          <li>3. Staff member opens <strong>/admin</strong> and signs in. They do not need to register a public member account.</li>
          <li>4. On first access, they enrol their own authenticator and verify a six-digit code.</li>
          <li>5. Their visible admin tabs and actions follow the assigned role permissions.</li>
        </ol>
      </section>
      <div className="grid gap-2">
        <h2 className="text-lg font-semibold">People holding a role</h2>
        {(data?.staff || []).length === 0 ? <p className="text-sm text-muted">No one assigned yet.</p> : null}
        {(data?.staff || []).map((s) => (
          <div key={s.user_id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 text-sm">
            <button type="button" className="text-left" onClick={() => void openPerson(s.email, s.role_id)}>
              <span className="font-semibold">{s.name}</span>
              <span className="text-muted"> · {s.email} · {s.role_name} · {s.active ? "active" : "paused"}</span>
              <span className={s.totp_enabled ? "text-xs font-semibold text-emerald-700 dark:text-emerald-400" : "text-xs font-semibold text-red-700 dark:text-red-400"}> · 2FA {s.totp_enabled ? "enrolled" : "not set up"}</span>
            </button>
            <span className="flex gap-3">
              <button
                type="button"
                className="font-semibold text-primary"
                onClick={() => void rpc("sh_admin_set_staff", { p_user_id: s.user_id, p_active: !s.active }).then(load).catch((err) => toast(err.message))}
              >
                {s.active ? "Pause" : "Restore"}
              </button>
              {superAdmin ? (
                <button
                  type="button"
                  className="font-semibold text-primary"
                  onClick={() => void rpc("sh_admin_reset_totp", { p_user_id: s.user_id }).then(() => toast("Authenticator reset")).catch((err) => toast(err.message))}
                >
                  Reset 2FA
                </button>
              ) : null}
            </span>
          </div>
        ))}
      </div>
      <div className="grid gap-1 text-sm">
        <h2 className="text-lg font-semibold">People with access</h2>
        {(data?.invites || []).length === 0 && (data?.staff || []).length === 0 ? (
          <p className="text-muted">No one yet.</p>
        ) : null}
        {(data?.invites || []).map((item) => (
            <button
              key={item.id}
              type="button"
              className="border-b border-border py-2 text-left text-muted"
              onClick={() => void openPerson(item.email)}
            >
              {item.email} · {item.role_name} · {item.accepted ? "accepted" : "waiting"} · {when(item.created_at)}
            </button>
        ))}
      </div>
      {picked ? (
        <div className="grid gap-3 border-t border-border pt-4 text-sm">
          <h2 className="text-lg font-semibold">{picked}</h2>
          {superAdmin ? (
          <form className="grid max-w-md gap-2" onSubmit={saveAccess}>
            <select
              required
              value={editRole}
              onChange={(e) => setEditRole(Number(e.target.value))}
              className="rounded-xl border border-border bg-bg px-3 py-2 text-sm"
            >
              <option value="">Role</option>
              {(data?.roles || []).map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
            <p className="text-xs text-muted">Existing passwords cannot be viewed because only one-way password hashes are stored. Set a new password here to reissue access; this action requires verified super-admin 2FA.</p>
            <div className="flex gap-2">
              <input
                type={showEditPassword ? "text" : "password"}
                value={editPassword}
                onChange={(e) => setEditPassword(e.target.value)}
                placeholder="New password, blank keeps current"
                autoComplete="new-password"
                className="min-w-0 flex-1 rounded-xl border border-border bg-bg px-3 py-2 text-sm"
              />
              <button type="button" className="rounded-lg border border-border px-3 text-xs" onClick={() => setShowEditPassword((v) => !v)}>{showEditPassword ? "Hide" : "Show"}</button>
            </div>
            <button type="button" className="w-fit text-xs font-semibold text-primary" onClick={() => generatePassword("edit")}>Generate replacement password</button>
            <div className="flex flex-wrap gap-4">
              <button type="submit" className="font-semibold text-primary">Save access</button>
              <button type="button" className="font-semibold text-danger" onClick={() => void removePerson(picked)}>
                Revoke staff access
              </button>
              <p className="basis-full text-xs text-muted">Revoking access disables their admin assignment and removes the invite. The member account and its financial/clinical history are retained.</p>
            </div>
          </form>
          ) : null}
          <h3 className="font-semibold">What they did</h3>
          {sheet.length === 0 ? <p className="text-muted">No desk actions under this email yet.</p> : null}
          {sheet.map((row, i) => (
            <p key={`${row.at}-${i}`} className="text-muted">
              {when(row.at)} · {row.action} · {row.details}
            </p>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function LogoPane() {
  const { toast } = useToast();
  const [url, setUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    rpc<{ logo_url: string | null }>("sh_public_brand")
      .then((d) => setUrl(d?.logo_url || null))
      .catch(() => undefined);
  }, []);

  async function upload(file: File) {
    const supabase = createClient();
    if (!supabase) return;

    const extensions: Record<string, string> = {
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
      "image/svg+xml": "svg",
      "image/avif": "avif",
    };
    const acceptedExtensions = new Set(["jpg", "jpeg", "png", "webp", "svg", "avif"]);
    const extension = file.name.split(".").pop()?.toLowerCase() || "";
    const contentType = extensions[file.type] || (
      extension === "jpg" || extension === "jpeg" ? "image/jpeg" :
      extension === "png" ? "image/png" :
      extension === "webp" ? "image/webp" :
      extension === "svg" ? "image/svg+xml" :
      extension === "avif" ? "image/avif" : ""
    );

    if (!contentType || !acceptedExtensions.has(extension || extensions[file.type] || "")) {
      toast("Use a JPG, PNG, WebP, SVG or AVIF logo.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast("Logo must be 5 MB or smaller.");
      return;
    }

    setUploading(true);
    const safeExtension = extensions[contentType] || "jpg";
    const path = `logo/official-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${safeExtension}`;
    const { error } = await supabase.storage.from("branding").upload(path, file, {
      upsert: false,
      contentType,
      cacheControl: "3600",
    });

    if (error) {
      setUploading(false);
      toast(error.message);
      return;
    }

    const { data } = supabase.storage.from("branding").getPublicUrl(path);
    try {
      await rpc("sh_admin_set_logo", { p_url: data.publicUrl });
      setUrl(data.publicUrl);
      toast("Logo saved. It will appear on the public site.");
    } catch (err) {
      toast(err instanceof Error ? err.message : "The file uploaded but the logo could not be saved.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <section className="grid max-w-lg gap-4">
      <div>
        <h1 className="text-3xl">Logo</h1>
        <p className="mt-2 text-sm text-muted">
          Upload the official company mark. JPG, PNG, WebP, SVG and AVIF are supported, up to 5 MB.
        </p>
      </div>
      {url ? (
        <div className="flex items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt="Current hospital logo" className="size-24 rounded-xl border border-border bg-white p-2 object-contain" />
          <div className="min-w-0">
            <p className="font-semibold">Current logo</p>
            <p className="text-xs text-muted">Used across the public site and member desk.</p>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted">No logo yet. The site still shows the SH mark.</p>
      )}
      <label className="grid gap-2 text-sm">
        <span className="font-semibold">{uploading ? "Uploading logo…" : "Choose official logo"}</span>
        <input
          type="file"
          accept=".jpg,.jpeg,.png,.webp,.svg,.avif,image/jpeg,image/png,image/webp,image/svg+xml,image/avif"
          disabled={uploading}
          className="max-w-full rounded-lg border border-border bg-bg p-2 text-xs text-muted file:mr-3 file:rounded-lg file:border file:border-border file:bg-card file:px-3 file:py-2 file:text-sm file:font-semibold file:text-fg"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) void upload(file);
          }}
        />
      </label>
      {uploading ? <HeartbeatLoader label="Saving the official logo" /> : null}
      {url ? (
        <button
          type="button"
          disabled={uploading}
          className="w-fit text-sm font-semibold text-danger disabled:opacity-50"
          onClick={() => void rpc("sh_admin_set_logo", { p_url: "" }).then(() => { setUrl(null); toast("Logo cleared"); }).catch((err) => toast(err.message))}
        >
          Remove logo
        </button>
      ) : null}
    </section>
  );
}

function AuditPane() {
  const { toast } = useToast();
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    rpc<AuditRow[]>("sh_admin_audit_list")
      .then((d) => setRows(Array.isArray(d) ? d : []))
      .catch((err) => toast(err.message))
      .finally(() => setBusy(false));
  }, [toast]);

  return (
    <section className="grid gap-3">
      <h1 className="text-3xl">Audit</h1>
      <p className="text-sm text-muted">Who touched the desk, and what they did.</p>
      {busy ? <HeartbeatLoader label="Reading the log" /> : null}
      <ul>
        {rows.map((row, i) => (
          <li key={`${row.created_at}-${i}`} className="grid gap-0.5 border-b border-border py-3 text-sm">
            <span className="text-xs text-muted">{when(row.created_at)} · {row.actor_username}</span>
            <span className="font-semibold">{row.action}</span>
            <span className="text-muted">{row.details}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
