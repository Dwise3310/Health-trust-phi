"use client";

import { createPortal } from "react-dom";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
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
import {
  downloadFinancialRecord,
  printFinancialRecord,
  type FinancialRecord,
} from "@/lib/financial-record-receipts";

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
  visit_id?: string | null;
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

type RoleRow = { id: number; name: string; permissions: string[]; system?: boolean };
type StaffRow = {
  user_id: string;
  email: string;
  name: string;
  role_id: number;
  role_name: string;
  active: boolean;
  totp_enabled?: boolean;
  must_change_password?: boolean;
};
type InviteRow = { id: number; email: string; role_name: string; accepted: boolean; created_at: string };
type RolesPayload = { roles: RoleRow[]; staff: StaffRow[]; invites: InviteRow[] };
type VisitSearchRow = {
  appointment_id: number;
  desk_id: number | null;
  public_reference: string | null;
  visit_id: string | null;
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
  const nav = ADMIN_NAV;
  const firstAllowed = nav.find((item) => canSee(status, item.perm))?.id || "analytics";
  const [section, setSection] = useState<AdminSection>(firstAllowed);
  const [pendingCounts, setPendingCounts] = useState<Record<string, number>>({});

  const loadPendingCounts = useCallback(async () => {
    try {
      const counts = await rpc<Record<string, number>>("sh_admin_pending_counts");
      setPendingCounts(counts || {});
    } catch {
      setPendingCounts({});
    }
  }, []);

  useEffect(() => {
    if (!status.verified) return;
    void loadPendingCounts();
    const timer = window.setInterval(() => void loadPendingCounts(), 45_000);
    return () => window.clearInterval(timer);
  }, [loadPendingCounts, status.verified]);

  useEffect(() => {
    if (!canSee(status, nav.find((item) => item.id === section)?.perm || "")) {
      setSection(firstAllowed);
    }
  }, [status, section, firstAllowed]);

  return (
    <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 lg:grid-cols-[200px_minmax(0,1fr)]">
      <nav className="flex gap-2 overflow-x-auto lg:flex-col lg:overflow-visible" aria-label="Staff sections">
        {nav.map((item) => {
          const on = item.id === section;
          const allowed = canSee(status, item.perm);
          return (
            <button
              key={item.id}
              type="button"
              disabled={!allowed}
              aria-disabled={!allowed}
              title={allowed ? item.label : "Locked · your assigned role does not include this permission"}
              onClick={() => { if (allowed) setSection(item.id); }}
              className={`shrink-0 border-b-2 px-2 py-2 text-left text-sm transition-colors lg:border-b-0 lg:border-l-2 ${
                on ? "border-primary font-semibold text-fg" : "border-transparent text-muted"
              } ${allowed ? "hover:text-fg" : "cursor-not-allowed opacity-45"}`}
            >
              <span>{item.label}</span>
              {!allowed ? <span className="ml-2 text-[10px]" aria-label="Locked">🔒</span> : null}
              {allowed && (pendingCounts[item.id] || 0) > 0 ? (
                <span className="ml-2 inline-flex min-w-5 items-center justify-center rounded-full bg-danger px-1.5 py-0.5 text-[10px] font-bold leading-none text-white tabular-nums">
                  {pendingCounts[item.id] > 99 ? "99+" : pendingCounts[item.id]}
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
          {section === "withdraw" ? <FinancePane /> : null}
          {section === "visit" || section === "card" || section === "enquiry" || section === "deletion" ? (
            <QueuePane kind={section} />
          ) : null}
          {section === "pharmacy" ? <PharmacyOrdersPane /> : null}
          {section === "reception" ? <ReceptionPane superAdmin={Boolean(status.super)} /> : null}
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

function recordStatusClass(status: string) {
  if (status === "successful") return "font-bold text-ok";
  if (status === "pending") return "font-semibold text-amber-600 dark:text-amber-400";
  if (status === "test") return "font-semibold text-muted";
  return "font-bold text-danger";
}

function FinancialRecordModal({
  record,
  onClose,
}: {
  record: FinancialRecord;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mounted, setMounted] = useState(false);
  const recordId = record.record_id || `${record.record_type.toUpperCase()}-${record.internal_id}`;

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    if (!mounted) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [mounted]);

  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(recordId, {
      width: 512,
      margin: 4,
      errorCorrectionLevel: "H",
      color: { dark: "#000000", light: "#FFFFFF" },
    }).then((value) => {
      if (alive) setQr(value);
    }).catch(() => {
      if (alive) setQr(null);
    });
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      alive = false;
      window.removeEventListener("keydown", onKey);
    };
  }, [recordId, onClose]);

  const fields: Array<[string,string]> = [
    ["Record ID",recordId],
    ["Record type",record.record_type === "withdrawal" ? "Withdrawal" : "Deposit"],
    ["Status",record.status.toUpperCase()],
    ["Member",record.member],
    ["Email",record.email || "-"],
    ["Phone",record.phone || "-"],
    ["Amount",money(record.amount)],
    ["Bank",record.bank_name || "-"],
    ["Account name",record.bank_account_name || "-"],
    ["Bank account number",record.bank_account || "-"],
    ["Wallet transaction ID (internal)",record.transaction_id || "-"],
    ["Created",when(record.created_at)],
    ["Handled",record.handled_at ? when(record.handled_at) : "Not recorded"],
    ["Handled by",record.handled_by || "-"],
    ["Details",record.detail || "-"],
    ["Admin note",record.note || "-"],
    ["Internal reference",record.ref_id || String(record.internal_id)],
  ];

  async function download() {
    if (!qr) return;
    setBusy(true);
    try {
      await downloadFinancialRecord(
        record,
        `${record.record_type}-${recordId}.pdf`,
        qr,
      );
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not create the PDF");
    } finally {
      setBusy(false);
    }
  }

  if (!mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] grid place-items-center bg-black/70 p-3 backdrop-blur-md sm:p-6"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="max-h-[min(90dvh,900px)] w-full max-w-3xl overflow-y-auto overscroll-contain rounded-2xl border border-border bg-bg p-4 shadow-2xl sm:p-6"
        role="dialog"
        aria-modal="true"
        aria-labelledby="financial-record-title"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border pb-4">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Full transaction record</p>
            <h2 id="financial-record-title" className="mt-1 text-2xl">
              {record.record_type === "withdrawal" ? "Withdrawal" : "Deposit"}
            </h2>
            <p className="mt-1 break-all font-mono text-sm text-muted">{recordId}</p>
          </div>
          <button type="button" className="rounded-full border border-border px-3 py-1.5 text-sm" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs text-muted">Record status</p>
            <p className={`mt-1 text-lg ${recordStatusClass(record.status)}`}>
              {record.status === "successful" ? "SUCCESSFUL" : record.status === "rejected" ? "REJECTED" : record.status.toUpperCase()}
            </p>
          </div>
          <p className="text-2xl font-semibold tabular-nums">{formatHealth(Number(record.amount))}</p>
        </div>

        <dl className="mt-4 grid gap-0 border-y border-border sm:grid-cols-2 sm:gap-x-8">
          {fields.map(([label,value]) => (
            <div key={label} className="grid grid-cols-[minmax(110px,0.7fr)_minmax(0,1.3fr)] gap-3 border-b border-border py-2.5 text-sm last:border-0 sm:even:border-b">
              <dt className="text-muted">{label}</dt>
              <dd className="break-words font-medium tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {qr ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qr} alt={`QR code for ${recordId}`} className="size-24 rounded bg-white p-1" />
            ) : (
              <div className="grid size-24 place-items-center rounded border border-border text-xs text-muted">Preparing QR</div>
            )}
            <div>
              <p className="text-sm font-semibold">Scannable record ID</p>
              <p className="mt-1 max-w-[190px] break-all font-mono text-xs text-muted">{recordId}</p>
              <button type="button" className="mt-2 text-xs font-semibold text-primary" onClick={() => {
                void navigator.clipboard.writeText(recordId).then(() => toast("Record ID copied")).catch(() => toast(recordId));
              }}>Copy ID</button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!qr} className="rounded-full border border-border px-4 py-2 text-sm font-semibold disabled:opacity-50" onClick={() => {
              if (qr && !printFinancialRecord(record,qr)) toast("Allow pop-ups to print this record.");
            }}>Print record</button>
            <button type="button" disabled={!qr || busy} className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-fg disabled:opacity-50" onClick={() => void download()}>
              {busy ? "Preparing PDF" : "Download PDF"}
            </button>
          </div>
        </div>
      </section>
    </div>,
    document.body,
  );
}

function FinancePane() {
  const { toast } = useToast();
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [kind, setKind] = useState<"all"|"withdrawal"|"deposit">("all");
  const [records, setRecords] = useState<FinancialRecord[]>([]);
  const [selected, setSelected] = useState<FinancialRecord|null>(null);
  const closeSelected = useCallback(() => setSelected(null), []);
  const [busy, setBusy] = useState(true);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const result = await rpc<FinancialRecord[]>("sh_admin_financial_history", {
        p_query: appliedQuery || null,
        p_from: from || null,
        p_to: to || null,
        p_type: kind,
      });
      setRecords(Array.isArray(result) ? result : []);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not load financial history");
      setRecords([]);
    } finally {
      setBusy(false);
    }
  }, [appliedQuery,from,to,kind,toast]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="grid gap-5">
      <header>
        <h1 className="text-3xl">Withdrawals / Deposits</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Search financial records by record ID, member funding account ID, member name, email or phone. Withdrawals need desk action; deposits are recorded automatically.
        </p>
      </header>

      <form className="grid gap-3" onSubmit={(event) => {
        event.preventDefault();
        setAppliedQuery(query.trim());
      }}>
        <label className="grid gap-1 text-sm">
          Search records
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="SHW-… / SHD-… / funding account ID"
            className="rounded-xl border border-border bg-bg px-3 py-2.5 font-mono text-sm"
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">
            From date
            <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="rounded-xl border border-border bg-bg px-3 py-2.5 text-sm" />
          </label>
          <label className="grid gap-1 text-sm">
            To date
            <input type="date" value={to} onChange={(event) => setTo(event.target.value)} className="rounded-xl border border-border bg-bg px-3 py-2.5 text-sm" />
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-4 text-sm">
            {(["all","withdrawal","deposit"] as const).map((value) => (
              <button key={value} type="button" className={kind===value ? "font-semibold text-fg" : "text-muted"} onClick={() => setKind(value)}>
                {value === "all" ? "All records" : value === "withdrawal" ? "Withdrawals" : "Deposits"}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <button type="button" className="rounded-full border border-border px-4 py-2 text-sm" onClick={() => {
              setQuery("");
              setAppliedQuery("");
              setFrom("");
              setTo("");
              setKind("all");
            }}>Clear</button>
            <button type="submit" className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-fg">Search</button>
          </div>
        </div>
      </form>

      <div className="flex items-center justify-between border-b border-border pb-2 text-xs text-muted">
        <span>{records.length} record(s)</span>
        <span>Newest first · up to 500 records</span>
      </div>
      {busy ? <HeartbeatLoader label="Loading financial history" /> : null}
      {!busy && records.length===0 ? <p className="text-sm text-muted">No financial records match these filters.</p> : null}
      <ul className="grid">
        {records.map((record) => (
          <li key={`${record.record_type}-${record.internal_id}`} className="border-b border-border py-4">
            <button type="button" className="grid w-full gap-2 text-left sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center" onClick={() => setSelected(record)}>
              <div className="grid min-w-0 gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{record.record_type === "withdrawal" ? "Withdrawal" : "Deposit"}</span>
                  <span className={recordStatusClass(record.status)}>{record.status.toUpperCase()}</span>
                  <span className="text-xs text-muted">{when(record.created_at)}</span>
                </div>
                <span className="break-all font-mono text-xs text-muted">{record.record_id || `${record.record_type}-${record.internal_id}`}</span>
                <span className="text-sm">{record.member} · {record.account_id || "No funding account linked"}</span>
              </div>
              <div className="flex items-center justify-between gap-3 sm:justify-end">
                <span className="font-semibold tabular-nums">{formatHealth(Number(record.amount))}</span>
                <span className="text-xs font-semibold text-primary">View details →</span>
              </div>
            </button>
          </li>
        ))}
      </ul>
      {selected ? <FinancialRecordModal record={selected} onClose={closeSelected} /> : null}
    </section>
  );
}

function QueuePane({ kind }: { kind: string }) {
  const { toast } = useToast();
  const copy = QUEUE_COPY[kind];
  const [rows, setRows] = useState<QueueRow[]>([]);
  const [filter, setFilter] = useState("open");
  const [busy, setBusy] = useState(true);
  const [reply, setReply] = useState<Record<number, string>>({});
  const [carrier, setCarrier] = useState<Record<number, string>>({});
  const [tracking, setTracking] = useState<Record<number, string>>({});
  const [visitQuery, setVisitQuery] = useState("");
  const [visitResults, setVisitResults] = useState<VisitSearchRow[] | null>(null);
  const [expandedVisit, setExpandedVisit] = useState<number | null>(null);

  async function load(status = filter) {
    setBusy(true);
    try {
      const data = await rpc<QueueRow[]>(
        kind === "visit" ? "sh_admin_queue_with_ids" : "sh_admin_queue",
        { p_kind: kind, p_status: status },
      );
      setRows(Array.isArray(data) ? data : []);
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

  async function searchVisits(event: FormEvent) {
    event.preventDefault();
    const query = visitQuery.trim();
    if (query.length < 2) {
      toast("Enter at least 2 characters: a Visit ID or funding account ID.");
      return;
    }
    setBusy(true);
    try {
      const result = await rpc<VisitSearchRow[]>("sh_admin_visit_search", { p_query: query, p_status: "all" });
      setVisitResults(Array.isArray(result) ? result : []);
      setExpandedVisit(null);
    } catch (error) {
      setVisitResults([]);
      toast(error instanceof Error ? error.message : "Could not search visits");
    } finally {
      setBusy(false);
    }
  }

  async function clearVisitSearch() {
    setVisitQuery("");
    setVisitResults(null);
    setExpandedVisit(null);
    await load("open");
  }

  async function act(id: number, status: string) {
    try {
      await rpc("sh_admin_act", { p_id: id, p_status: status, p_reply: reply[id] || "" });
      toast(status === "rejected" ? "Returned to the wallet" : "Saved");
      await load();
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
        <form className="flex flex-wrap gap-2" onSubmit={(event) => void searchVisits(event)}>
          <input
            value={visitQuery}
            onChange={(event) => setVisitQuery(event.target.value.toUpperCase())}
            placeholder="Search by Visit ID or funding account ID"
            className="min-w-0 flex-1 rounded-xl border border-border bg-bg px-3 py-2.5 font-mono text-sm"
          />
          <button type="submit" className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-fg">Search visits</button>
          {visitResults !== null ? <button type="button" className="rounded-full border border-border px-4 py-2 text-sm" onClick={() => void clearVisitSearch()}>Clear</button> : null}
        </form>
      ) : null}
      {kind === "visit" && visitResults !== null ? (
        <div className="grid gap-3">
          <p className="text-xs text-muted">{visitResults.length} matching visit(s)</p>
          {visitResults.length === 0 ? <p className="text-sm text-muted">No visits match that ID or account.</p> : null}
          <ul className="grid">
            {visitResults.map((visit) => (
              <li key={visit.appointment_id} className="border-b border-border py-3">
                <button type="button" className="grid w-full gap-1 text-left sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center" onClick={() => setExpandedVisit((current) => current === visit.appointment_id ? null : visit.appointment_id)}>
                  <span className="grid min-w-0 gap-1">
                    <span className="font-semibold">{visit.member} · {visit.kind === "audio" ? "Audio call" : "Physical visit"}</span>
                    <span className="break-all font-mono text-xs text-muted">{visit.visit_id}</span>
                    <span className="text-xs text-muted">{visit.account_number || "No funding account"} · {visit.email}</span>
                  </span>
                  <span className={`text-sm font-semibold ${visit.status === "done" ? "text-ok" : visit.status === "cancelled" ? "text-danger" : "text-muted"}`}>{visit.status} · {expandedVisit === visit.appointment_id ? "Hide" : "Details"}</span>
                </button>
                {expandedVisit === visit.appointment_id ? (
                  <div className="mt-3 grid gap-2 rounded-xl border border-border p-3 text-sm">
                    <p>Scheduled: {when(visit.scheduled_at)}</p>
                    <p>Duration: {visit.duration_min} minutes</p>
                    <p>Amount: {money(Number(visit.health_cost))}</p>
                    <p>Visit ID: <span className="font-mono">{visit.visit_id}</span></p>
                    <p>Funding account: <span className="font-mono">{visit.account_number || "-"}</span></p>
                    <p>Email: {visit.email || "-"}</p>
                    <p>Phone: {visit.phone || "-"}</p>
                    <p>Notes: {visit.notes || "-"}</p>
                    <p>Booked: {when(visit.created_at)}</p>
                    {visit.desk_id && (visit.status === "scheduled" || visit.status === "confirmed" || visit.status === "open") ? (
                      <div className="flex flex-wrap gap-3 border-t border-border pt-3">
                        {visit.status === "scheduled" || visit.status === "open" ? <button type="button" className="font-semibold text-primary" onClick={() => void act(visit.desk_id!, "confirmed")}>Confirm visit</button> : null}
                        {visit.status === "confirmed" ? <button type="button" className="font-semibold text-primary" onClick={() => void act(visit.desk_id!, "done")}>Mark done</button> : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <>
          <div className="flex gap-3 text-sm">
            {["open", "done", "all"].map((id) => (
              <button
                key={id}
                type="button"
                className={filter === id ? "font-semibold text-fg" : "text-muted"}
                onClick={() => {
                  setFilter(id);
                  setVisitResults(null);
                  void load(id);
                }}
              >
                {id === "all" ? "All" : id === "open" ? "Waiting" : "Closed"}
              </button>
            ))}
          </div>
          {busy ? <HeartbeatLoader label="Loading the queue" /> : null}
          {!busy && rows.length === 0 ? <p className="text-sm text-muted">Nothing in this list.</p> : null}
        </>
      )}
      {visitResults === null ? (
      <ul className="grid">
        {rows.map((row) => (
          <li key={row.id} className="grid gap-2 border-b border-border py-4">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-semibold">{row.member}</p>
              <StatusChip label={row.tier} tone={row.tier === "prime" ? "ok" : "muted"} />
              <StatusChip label={row.status} tone={statusTone(row.status)} />
              <span className="text-xs text-muted">{when(row.created_at)}</span>
            </div>
            <p className="text-sm">{row.title}</p>
            {kind === "visit" && row.visit_id ? <p className="font-mono text-xs font-semibold text-muted">{row.visit_id}</p> : null}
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
                {kind === "visit" && row.status === "open" ? (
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
      ) : null}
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
  const [financialHit, setFinancialHit] = useState<FinancialRecord | null>(null);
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

  const lookupReference = useCallback(async (value: string) => {
    const input = value.trim().toUpperCase().replace(/\s+/g, "");
    if (!input) {
      toast("Enter or scan a pharmacy order, withdrawal or deposit ID.");
      return;
    }
    setOrderNumber(input);
    setOrderBusy(true);
    setScannerError(null);
    setOrderHit(null);
    setFinancialHit(null);
    try {
      if (input.startsWith("SHW-")) {
        const result = await rpc<FinancialRecord>("sh_admin_lookup_withdrawal", { p_withdrawal_id: input });
        setFinancialHit(result);
      } else if (input.startsWith("SHD-")) {
        const result = await rpc<FinancialRecord>("sh_admin_lookup_deposit", { p_deposit_id: input });
        setFinancialHit(result);
      } else {
        const result = await rpc<PharmacyOrderHit>("sh_admin_lookup_order", { p_order_number: input });
        setOrderHit(result);
      }
    } catch (error) {
      setOrderHit(null);
      setFinancialHit(null);
      toast(error instanceof Error ? error.message : "No matching record was found");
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
          void lookupReference(result.getText());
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
  }, [scannerOpen, lookupReference]);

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
      await lookupReference(result.getText());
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
          <p>Code {hit.code} · {hit.remaining}% left of {hit.allocated}%</p>
          <p className={hit.status === "active" ? "font-bold text-ok" : "font-bold text-danger"}>{hit.status === "active" ? "Active" : "Error"}</p>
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
          <h2 className="text-xl">Find a record</h2>
          <p className="mt-1 text-sm text-muted">Enter or scan a pharmacy order (SHO), withdrawal (SHW) or deposit (SHD) ID. Withdrawal and deposit QR codes open the complete financial record.</p>
        </div>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void lookupReference(orderNumber);
          }}
        >
          <input
            value={orderNumber}
            onChange={(event) => setOrderNumber(event.target.value.toUpperCase())}
            placeholder="SHO-… / SHW-… / SHD-…"
            autoComplete="off"
            className="min-w-0 flex-1 rounded-xl border border-border bg-bg px-3 py-2.5 font-mono text-sm"
          />
          <button type="submit" disabled={orderBusy} className="btn-press rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-fg disabled:opacity-50">
            {orderBusy ? "Checking" : "Find record"}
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
              aria-label="Camera view for scanning a pharmacy order QR code"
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

        {financialHit ? (
          <div className="grid gap-3 rounded-xl border border-border p-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="grid gap-1">
                <p className="font-mono font-semibold">{financialHit.record_id || `${financialHit.record_type}-${financialHit.internal_id}`}</p>
                <p className="font-semibold">{financialHit.member}</p>
                <p className="text-xs text-muted">{financialHit.email} {financialHit.phone ? `· ${financialHit.phone}` : ""}</p>
                <p className="text-xs text-muted">Funding account {financialHit.account_id || "-"}</p>
              </div>
              <p className={`text-sm uppercase ${recordStatusClass(financialHit.status)}`}>
                {financialHit.status === "successful" ? "SUCCESSFUL" : financialHit.status === "rejected" ? "REJECTED" : financialHit.status.toUpperCase()}
              </p>
            </div>
            <div className="grid gap-1 border-t border-border pt-3">
              <p className="font-semibold tabular-nums">{money(Number(financialHit.amount))}</p>
              <p className="text-xs text-muted">{financialHit.record_type === "withdrawal" ? "Withdrawal" : "Deposit"} · {when(financialHit.created_at)}</p>
              {financialHit.bank_name ? <p>Bank: {financialHit.bank_name}</p> : null}
              {financialHit.bank_account_name ? <p>Account name: {financialHit.bank_account_name}</p> : null}
              {financialHit.bank_account ? <p>Bank account: {financialHit.bank_account}</p> : null}
              {financialHit.transaction_id ? <p>Wallet transaction: {financialHit.transaction_id}</p> : null}
              {financialHit.handled_at ? <p>Handled: {when(financialHit.handled_at)} · {financialHit.handled_by || "System"}</p> : null}
              {financialHit.detail ? <p className="whitespace-pre-wrap text-muted">{financialHit.detail}</p> : null}
              {financialHit.note && financialHit.note !== financialHit.detail ? <p className="text-muted">Note: {financialHit.note}</p> : null}
            </div>
            <div className="flex flex-wrap gap-3 border-t border-border pt-3">
              <button type="button" className="font-semibold text-primary" onClick={async () => {
                const code = await QRCode.toDataURL(financialHit.record_id || String(financialHit.internal_id), { width: 512, margin: 4, errorCorrectionLevel: "H" });
                if (!printFinancialRecord(financialHit,code)) toast("Allow pop-ups to print this record.");
              }}>Print record</button>
              <button type="button" className="font-semibold text-primary" onClick={async () => {
                try {
                  const code = await QRCode.toDataURL(financialHit.record_id || String(financialHit.internal_id), { width: 512, margin: 4, errorCorrectionLevel: "H" });
                  await downloadFinancialRecord(financialHit,`${financialHit.record_type}-${financialHit.record_id || financialHit.internal_id}.pdf`,code);
                } catch (error) { toast(error instanceof Error ? error.message : "Could not create PDF"); }
              }}>Download record</button>
            </div>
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
  const [picked, setPicked] = useState<string | null>(null);
  const [sheet, setSheet] = useState<StaffAction[]>([]);
  const [editRole, setEditRole] = useState<number | "">("");
  const [totpCode, setTotpCode] = useState("");
  const [rotatedCode, setRotatedCode] = useState("");
  const [rotating, setRotating] = useState(false);

  async function load() {
    try {
      setData(await rpc<RolesPayload>("sh_admin_roles"));
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not load roles");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function createRole(event: FormEvent) {
    event.preventDefault();
    if (!superAdmin) return;
    try {
      await rpc("sh_admin_create_role", { p_name: name });
      setName("");
      toast("Custom role created");
      await load();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not create the role");
    }
  }

  async function deleteRole(role: RoleRow) {
    if (!superAdmin || role.system) return;
    try {
      await rpc("sh_admin_delete_role", { p_role_id: role.id });
      toast("Custom role deleted");
      await load();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not delete the role");
    }
  }

  async function toggle(roleId: number, permission: string, enabled: boolean) {
    if (!superAdmin) return;
    try {
      await rpc("sh_admin_set_permission", {
        p_role_id: roleId,
        p_permission: permission,
        p_on: enabled,
      });
      await load();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not change role permission");
    }
  }

  async function invite(event: FormEvent) {
    event.preventDefault();
    if (!superAdmin || inviteRole === "") return;
    try {
      await rpc("sh_admin_invite", {
        p_email: inviteEmail.trim(),
        p_role_id: inviteRole,
      });
      setInviteEmail("");
      setInviteRole("");
      toast("Role invitation saved. Give the person the signup instructions below.");
      await load();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not invite that staff member");
    }
  }

  async function openPerson(email: string, roleId?: number) {
    setPicked(email);
    setEditRole(roleId ?? "");
    setTotpCode("");
    setRotatedCode("");
    try {
      const result = await rpc<{ actions: StaffAction[] }>("sh_admin_staff_sheet", { p_email: email });
      setSheet(Array.isArray(result?.actions) ? result.actions : []);
    } catch (error) {
      setSheet([]);
      toast(error instanceof Error ? error.message : "Could not open that staff record");
    }
  }

  async function saveAccess(event: FormEvent) {
    event.preventDefault();
    if (!superAdmin || !picked || editRole === "") return;
    try {
      await rpc("sh_admin_invite", {
        p_email: picked,
        p_role_id: editRole,
      });
      toast("Staff role assignment updated");
      await load();
      await openPerson(picked, Number(editRole));
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not update that access");
    }
  }

  async function revokeStaff(email: string) {
    if (!superAdmin) return;
    try {
      await rpc("sh_admin_drop_staff", { p_email: email });
      if (picked === email) {
        setPicked(null);
        setSheet([]);
        setRotatedCode("");
      }
      toast("Staff access revoked. The member account and wallet remain intact.");
      await load();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not revoke staff access");
    }
  }

  async function cancelInvite(inviteId: number) {
    if (!superAdmin) return;
    try {
      await rpc("sh_admin_cancel_invite", { p_invite_id: inviteId });
      toast("Pending invitation cancelled");
      await load();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not cancel invitation");
    }
  }

  async function rotateAccessCode(event: FormEvent) {
    event.preventDefault();
    if (!superAdmin || !picked || totpCode.length !== 6) return;
    setRotating(true);
    setRotatedCode("");
    try {
      const result = await rpc<{ email: string; access_code: string }>("sh_admin_rotate_staff_code", {
        p_email: picked,
        p_totp: totpCode,
      });
      setRotatedCode(result.access_code);
      setTotpCode("");
      toast("Temporary access code created. It is shown once; the staff member must replace it.");
      await load();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not rotate staff access code");
    } finally {
      setRotating(false);
    }
  }

  async function resetAuthenticator(userId: string) {
    if (!superAdmin) return;
    try {
      await rpc("sh_admin_reset_totp", { p_user_id: userId });
      toast("Authenticator reset. The staff member must enrol a new one on next sign-in.");
      await load();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not reset authenticator");
    }
  }

  return (
    <section className="grid gap-6">
      <header>
        <h1 className="text-3xl">Roles and staff access</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Create roles and assign permissions. New staff are invited by email, create their own password and verify their email, then sign in at /admin to enrol their authenticator. Passwords are never shared or displayed by the super admin.
        </p>
      </header>

      {!data ? <HeartbeatLoader label="Loading roles and staff" /> : null}

      <section className="grid gap-3">
        <h2 className="text-lg font-semibold">Permission roles</h2>
        {(data?.roles || []).map((role) => (
          <div key={role.id} className="grid gap-3 border-b border-border pb-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h3 className="font-semibold">{role.name}</h3>
                {role.system ? <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-muted">Built-in</span> : <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-muted">Custom</span>}
              </div>
              {superAdmin && !role.system ? (
                <button type="button" className="text-sm font-semibold text-danger" onClick={() => void deleteRole(role)}>
                  Delete role
                </button>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {ADMIN_PERMISSIONS.map((permission) => {
                const checked = role.permissions.includes(permission.id);
                return (
                  <label key={permission.id} className={`flex items-center gap-2 text-sm ${superAdmin ? "" : "text-muted"}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!superAdmin}
                      onChange={(event) => void toggle(role.id, permission.id, event.target.checked)}
                    />
                    {permission.label}
                  </label>
                );
              })}
            </div>
          </div>
        ))}

        {superAdmin ? (
          <form className="flex flex-wrap gap-2" onSubmit={(event) => void createRole(event)}>
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="New custom role name" className="rounded-xl border border-border bg-bg px-3 py-2 text-sm" />
            <button type="submit" disabled={name.trim().length < 2} className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-fg disabled:opacity-50">Create role</button>
          </form>
        ) : null}
        <p className="text-xs text-muted">Built-in roles cannot be deleted. A custom role can be deleted after all staff assignments and pending invitations have been reassigned or removed.</p>
      </section>

      {superAdmin ? (
        <section className="grid gap-3 border-t border-border pt-5">
          <h2 className="text-lg font-semibold">Invite staff</h2>
          <form className="grid max-w-lg gap-2" onSubmit={(event) => void invite(event)}>
            <input type="email" required value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="Staff email address" className="rounded-xl border border-border bg-bg px-3 py-2 text-sm" />
            <select required value={inviteRole} onChange={(event) => setInviteRole(event.target.value ? Number(event.target.value) : "")} className="rounded-xl border border-border bg-bg px-3 py-2 text-sm">
              <option value="">Choose role</option>
              {(data?.roles || []).map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
            </select>
            <button type="submit" disabled={!inviteEmail.includes("@") || inviteRole === ""} className="w-fit rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-fg disabled:opacity-50">Create invitation</button>
          </form>
          <ol className="grid list-decimal gap-1 pl-5 text-xs leading-relaxed text-muted">
            <li>Give the staff member the same email address used for this invitation.</li>
            <li>They open <a href="/login?next=%2Fadmin" className="font-semibold text-primary underline">staff account signup</a>, verify that email and create their own password.</li>
            <li>They then open <a href="/admin" className="font-semibold text-primary underline">the staff desk</a> and enrol their own authenticator app.</li>
            <li>The invitation is claimed against their signed-in email. Their permissions come from the assigned role.</li>
          </ol>
          <p className="text-xs text-muted">The platform records invitations but does not automatically email them yet. Send the instructions to the staff member using the hospital’s approved channel.</p>
        </section>
      ) : null}

      <section className="grid gap-3 border-t border-border pt-5">
        <h2 className="text-lg font-semibold">Staff with access</h2>
        {(data?.staff || []).length === 0 ? <p className="text-sm text-muted">No staff accounts are assigned.</p> : null}
        {(data?.staff || []).map((staff) => (
          <div key={staff.user_id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3 text-sm">
            <button type="button" className="min-w-0 text-left" onClick={() => void openPerson(staff.email, staff.role_id)}>
              <span className="block font-semibold">{staff.name}</span>
              <span className="block break-all text-xs text-muted">{staff.email} · {staff.role_name}</span>
              <span className="mt-1 flex flex-wrap gap-2 text-[11px]">
                <span className={staff.active ? "font-bold text-ok" : "font-bold text-danger"}>{staff.active ? "ACTIVE" : "PAUSED"}</span>
                <span className={staff.totp_enabled ? "text-ok" : "text-amber-600 dark:text-amber-400"}>{staff.totp_enabled ? "2FA enrolled" : "2FA not set up"}</span>
                {staff.must_change_password ? <span className="font-semibold text-amber-600 dark:text-amber-400">Temporary password active</span> : null}
              </span>
            </button>
            {superAdmin ? (
              <div className="flex flex-wrap gap-3">
                <button type="button" className="font-semibold text-primary" onClick={() => void rpc("sh_admin_set_staff", { p_user_id: staff.user_id, p_active: !staff.active }).then(load).catch((error) => toast(error.message))}>
                  {staff.active ? "Pause" : "Restore"}
                </button>
                <button type="button" className="font-semibold text-primary" onClick={() => void resetAuthenticator(staff.user_id)}>Reset 2FA</button>
                <button type="button" className="font-semibold text-danger" onClick={() => void revokeStaff(staff.email)}>Revoke</button>
              </div>
            ) : null}
          </div>
        ))}
      </section>

      <section className="grid gap-2 border-t border-border pt-5">
        <h2 className="text-lg font-semibold">Invitations</h2>
        {(data?.invites || []).filter((item) => !item.accepted).length === 0 ? <p className="text-sm text-muted">No pending invitations.</p> : null}
        {(data?.invites || []).filter((item) => !item.accepted).map((inviteRow) => (
          <div key={inviteRow.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-2 text-sm">
            <button type="button" className="text-left" onClick={() => void openPerson(inviteRow.email)}>
              <span className="font-semibold">{inviteRow.email}</span>
              <span className="block text-xs text-muted">{inviteRow.role_name} · created {when(inviteRow.created_at)}</span>
            </button>
            {superAdmin ? <button type="button" className="text-sm font-semibold text-danger" onClick={() => void cancelInvite(inviteRow.id)}>Cancel invitation</button> : null}
          </div>
        ))}
      </section>

      {picked ? (
        <section className="grid gap-3 border-t border-border pt-5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{picked}</h2>
            <button type="button" className="text-sm text-muted" onClick={() => {setPicked(null);setRotatedCode("");}}>Close staff record</button>
          </div>

          {superAdmin ? (
            <form className="grid max-w-lg gap-2" onSubmit={(event) => void saveAccess(event)}>
              <label className="grid gap-1 text-xs text-muted">
                Assign or change role
                <select required value={editRole} onChange={(event) => setEditRole(event.target.value ? Number(event.target.value) : "")} className="rounded-xl border border-border bg-bg px-3 py-2 text-sm text-fg">
                  <option value="">Choose role</option>
                  {(data?.roles || []).map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
                </select>
              </label>
              <button type="submit" disabled={editRole === ""} className="w-fit rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-fg disabled:opacity-50">Save staff role</button>
            </form>
          ) : null}

          {superAdmin ? (
            <form className="grid max-w-lg gap-2 border-t border-border pt-4" onSubmit={(event) => void rotateAccessCode(event)}>
              <div>
                <h3 className="font-semibold">Rotate temporary access code</h3>
                <p className="mt-1 text-xs leading-relaxed text-muted">Enter your current authenticator code. A new temporary password is created and shown once. The staff member must replace it at /admin before their next 2FA check.</p>
              </div>
              <label className="grid gap-1 text-xs text-muted">
                Super admin 2FA code
                <input inputMode="numeric" autoComplete="one-time-code" value={totpCode} onChange={(event) => setTotpCode(event.target.value.replace(/\D/g,"").slice(0,6))} className="rounded-xl border border-border bg-bg px-3 py-2.5 font-mono tracking-[0.3em] text-sm text-fg" />
              </label>
              <button type="submit" disabled={rotating || totpCode.length!==6} className="w-fit rounded-full border border-border px-4 py-2 text-sm font-semibold disabled:opacity-50">{rotating ? "Verifying" : "Generate temporary code"}</button>
              {rotatedCode ? (
                <div className="grid gap-2 rounded-xl border border-border p-3">
                  <p className="text-xs font-semibold text-amber-600 dark:text-amber-400">Shown once · share securely with this staff member</p>
                  <p className="break-all font-mono text-sm font-semibold">{rotatedCode}</p>
                  <button type="button" className="w-fit text-xs font-semibold text-primary" onClick={() => {
                    void navigator.clipboard.writeText(rotatedCode).then(() => toast("Temporary code copied")).catch(() => toast("Select and copy the displayed code."));
                  }}>Copy temporary code</button>
                </div>
              ) : null}
              <button type="button" className="w-fit text-xs font-semibold text-danger" onClick={() => void revokeStaff(picked)}>Revoke staff access</button>
              <p className="text-xs text-muted">Revoking staff access does not delete the member account, wallet, transactions or clinical history.</p>
            </form>
          ) : null}

          <div className="grid gap-1 border-t border-border pt-3">
            <h3 className="font-semibold">Staff audit history</h3>
            {sheet.length===0 ? <p className="text-xs text-muted">No recorded desk actions for this staff email.</p> : null}
            {sheet.map((row,index) => <p key={`${row.at}-${index}`} className="text-xs text-muted">{when(row.at)} · {row.action} · {row.details}</p>)}
          </div>
        </section>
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
      .then((data) => setUrl(data?.logo_url || null))
      .catch(() => undefined);
  }, []);

  async function upload(file: File) {
    const supabase = createClient();
    if (!supabase) {
      toast("Storage is not connected on this deploy.");
      return;
    }

    const extension = file.name.split(".").pop()?.toLowerCase() || "";
    const mimeByExtension: Record<string,string> = {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      webp: "image/webp",
      avif: "image/avif",
      svg: "image/svg+xml",
    };
    const accepted = new Set(Object.values(mimeByExtension));
    const mime = mimeByExtension[extension] || (file.type === "image/jpg" ? "image/jpeg" : file.type.toLowerCase());
    if (!accepted.has(mime)) {
      toast("Unsupported logo. Use PNG, JPEG/JPG, WebP, AVIF or SVG.");
      return;
    }
    if (file.size > 5_000_000) {
      toast("Logo must be 5 MB or smaller.");
      return;
    }

    if (mime === "image/svg+xml") {
      const source = await file.text();
      if (/<script|<foreignObject|on[a-z]+\s*=|javascript:/i.test(source)) {
        toast("This SVG contains active content. Export a clean SVG or upload a PNG.");
        return;
      }
    }

    setUploading(true);
    const extensionByMime: Record<string,string> = {
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
      "image/avif": "avif",
      "image/svg+xml": "svg",
    };
    const safeExtension = mimeByExtension[extension] ? extension : extensionByMime[mime];
    const path = `logo/official-${Date.now()}.${safeExtension}`;
    try {
      const { error } = await supabase.storage.from("branding").upload(path,file,{
        upsert: false,
        contentType: mime,
        cacheControl: "3600",
      });
      if (error) {
        const message = error.message.toLowerCase().includes("mime")
          ? "Storage rejected this image type. Reload the page and try a JPEG, PNG, WebP, AVIF or SVG file."
          : error.message;
        throw new Error(message);
      }
      const { data } = supabase.storage.from("branding").getPublicUrl(path);
      await rpc("sh_admin_set_logo",{p_url:data.publicUrl});
      setUrl(data.publicUrl);
      toast("Official logo uploaded and saved.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not upload the logo");
    } finally {
      setUploading(false);
    }
  }

  return (
    <section className="grid max-w-lg gap-4">
      <div>
        <h1 className="text-3xl">Logo</h1>
        <p className="mt-2 text-sm text-muted">
          Upload the official hospital or Sure Health mark. PNG, JPEG/JPG, WebP, AVIF and SVG are supported, up to 5 MB.
        </p>
      </div>
      {url ? (
        <div className="flex items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt="Current hospital logo" className="size-24 rounded-xl border border-border bg-white p-2 object-contain" />
          <div className="min-w-0">
            <p className="font-semibold">Current public logo</p>
            <p className="mt-1 break-all text-xs text-muted">{url}</p>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted">No custom logo yet. The public site is using the SH mark.</p>
      )}
      <label className="grid gap-2 text-sm">
        <span className="font-medium">Choose official logo file</span>
        <input
          type="file"
          accept=".png,.jpg,.jpeg,.webp,.avif,.svg,image/png,image/jpeg,image/webp,image/avif,image/svg+xml"
          disabled={uploading}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void upload(file);
          }}
          className="max-w-full text-xs text-muted file:mr-3 file:rounded-lg file:border file:border-border file:bg-bg file:px-3 file:py-2 file:text-sm file:font-semibold file:text-fg"
        />
      </label>
      {uploading ? <HeartbeatLoader label="Uploading the official logo" /> : null}
      {url ? (
        <button
          type="button"
          className="w-fit text-sm font-semibold text-danger disabled:opacity-50"
          disabled={uploading}
          onClick={() => void rpc("sh_admin_set_logo",{p_url:""}).then(() => {setUrl(null);toast("Custom logo removed");}).catch((error) => toast(error.message))}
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
