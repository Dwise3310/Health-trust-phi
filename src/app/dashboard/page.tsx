"use client";

import { Activity, ArrowRight, Wallet } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { NavLink } from "@/components/nav-link";
import { TIERS, KIND_LABELS, type TierId } from "@/lib/constants";
import { MISSIONS } from "@/lib/missions";
import { createClient } from "@/lib/supabase/client";
import { formatHealth, formatNaira, formatWhen, nairaFromHealth } from "@/lib/utils";

type ProfileSummary = {
  full_name: string | null;
  username: string | null;
  phone: string | null;
  date_of_birth: string | null;
  state_of_origin: string | null;
  lga: string | null;
  address: string | null;
  next_of_kin_name: string | null;
  next_of_kin_phone: string | null;
  audio_call_funding_source?: "health" | "care_quota" | null;
};

type Sub = {
  tier: TierId;
  expires_at: string;
  quota_remaining: number;
};

type Visit = {
  id: number;
  kind: string;
  scheduled_at: string;
  duration_min: number;
  status: string;
};

type WalletTx = {
  id: number;
  amount: number;
  kind: string;
  note: string | null;
  created_at: string;
};

type FamilyCode = {
  id: number;
  code: string;
  remaining_percent: number;
  allocated_percent: number;
  created_at: string;
};

type OrderSummary = {
  id: number;
  order_number: string;
  title: string;
  item_count: number;
  amount: number;
  fulfill: string;
  status: string;
  at: string;
};

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function SectionLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <NavLink href={href} className="text-sm font-semibold text-primary hover:underline">
      {children}
    </NavLink>
  );
}

function orderStatus(status: string) {
  const labels: Record<string, string> = {
    paid: "Paid, waiting on the pharmacy",
    open: "Paid, waiting on the pharmacy",
    preparing: "Being prepared",
    ready: "Ready for pickup",
    dispatched: "On the way",
    delivered: "Delivered",
    done: "Completed",
  };
  return labels[status] || status.replaceAll("_", " ");
}

export default function HomePage() {
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState("");
  const [profile, setProfile] = useState<ProfileSummary | null>(null);
  const [balance, setBalance] = useState(0);
  const [accountNumber, setAccountNumber] = useState("");
  const [sub, setSub] = useState<Sub | null>(null);
  const [visit, setVisit] = useState<Visit | null>(null);
  const [doneMissions, setDoneMissions] = useState<string[]>([]);
  const [transactions, setTransactions] = useState<WalletTx[]>([]);
  const [familyCodes, setFamilyCodes] = useState<FamilyCode[]>([]);
  const [familyCodeCount, setFamilyCodeCount] = useState(0);
  const [latestOrder, setLatestOrder] = useState<OrderSummary | null>(null);
  const [callFunding, setCallFunding] = useState<"health" | "care_quota">("health");
  const [savingCallFunding, setSavingCallFunding] = useState(false);
  const [callFundingMessage, setCallFundingMessage] = useState("");

  useEffect(() => {
    const supabase = createClient();
    if (!supabase) return;
    const client = supabase;
    let alive = true;

    async function load() {
      const { data: auth } = await client.auth.getUser();
      const userId = auth.user?.id;
      if (!userId || !alive) return;

      const [
        profileResult,
        walletResult,
        subscriptionResult,
        visitResult,
        missionResult,
        codeResult,
        transactionResult,
        orderResult,
      ] = await Promise.all([
        client
          .from("profiles")
          .select("full_name,username,phone,date_of_birth,state_of_origin,lga,address,next_of_kin_name,next_of_kin_phone,audio_call_funding_source")
          .eq("id", userId)
          .maybeSingle(),
        client
          .from("wallets")
          .select("health_balance,account_number")
          .eq("user_id", userId)
          .maybeSingle(),
        client
          .from("subscriptions")
          .select("tier,expires_at,quota_remaining")
          .eq("user_id", userId)
          .eq("active", true)
          .gt("expires_at", new Date().toISOString())
          .order("started_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        client
          .from("appointments")
          .select("id,kind,scheduled_at,duration_min,status")
          .eq("user_id", userId)
          .neq("status", "cancelled")
          .gte("scheduled_at", new Date().toISOString())
          .order("scheduled_at", { ascending: true })
          .limit(1)
          .maybeSingle(),
        client
          .from("user_missions")
          .select("mission_id")
          .eq("user_id", userId),
        client
          .from("care_codes")
          .select("id,code,remaining_percent,allocated_percent,created_at", { count: "exact" })
          .eq("user_id", userId)
          .eq("status", "active")
          .order("created_at", { ascending: false })
          .limit(3),
        client
          .from("wallet_tx")
          .select("id,amount,kind,note,created_at")
          .eq("user_id", userId)
          .order("created_at", { ascending: false })
          .limit(4),
        client
          .from("pharmacy_orders")
          .select("id,order_number,member_status,fulfill,total_health,created_at")
          .eq("user_id", userId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      if (!alive) return;

      const profileRow = (profileResult.data as ProfileSummary | null) || null;
      const displayName = profileRow?.full_name || profileRow?.username || "";
      setName(displayName.trim().split(/\s+/)[0] || "");
      setProfile(profileRow);
      setCallFunding(profileRow?.audio_call_funding_source === "care_quota" ? "care_quota" : "health");
      setBalance(Number(walletResult.data?.health_balance || 0));
      setAccountNumber(walletResult.data?.account_number || "");
      setSub((subscriptionResult.data as Sub | null) || null);
      setVisit((visitResult.data as Visit | null) || null);
      setDoneMissions([...new Set((missionResult.data || []).map((row: { mission_id: string }) => row.mission_id))]);
      setTransactions((transactionResult.data as WalletTx[]) || []);
      setFamilyCodes((codeResult.data as FamilyCode[]) || []);
      setFamilyCodeCount(codeResult.count || 0);

      const orderRow = orderResult.data;
      if (orderRow) {
        const { data: orderLines } = await client
          .from("pharmacy_order_items")
          .select("product_name,quantity")
          .eq("order_id", orderRow.id)
          .order("product_name", { ascending: true });
        if (!alive) return;
        const lines = orderLines || [];
        const preview = lines.slice(0, 2).map((line: { product_name: string; quantity: number }) =>
          Number(line.quantity) > 1 ? `${line.product_name} × ${line.quantity}` : line.product_name
        );
        const title = preview.join(", ") + (lines.length > 2 ? ` + ${lines.length - 2} more` : "");
        setLatestOrder({
          id: orderRow.id,
          order_number: orderRow.order_number,
          title: title || "Pharmacy order",
          item_count: lines.reduce((sum: number, line: { quantity: number }) => sum + Number(line.quantity || 0), 0),
          amount: Number(orderRow.total_health),
          fulfill: orderRow.fulfill,
          status: orderRow.member_status,
          at: orderRow.created_at,
        });
      } else {
        setLatestOrder(null);
      }
      setLoaded(true);
    }

    void load();
    return () => {
      alive = false;
    };
  }, []);

  async function saveCallFunding(source: "health" | "care_quota") {
    const client = createClient();
    if (!client || savingCallFunding || source === callFunding) return;
    setSavingCallFunding(true); setCallFundingMessage("");
    const { error } = await client.rpc("sh_set_call_funding_preference", { p_source: source });
    setSavingCallFunding(false);
    if (error) { setCallFundingMessage(error.message); return; }
    setCallFunding(source); setCallFundingMessage("Payment preference saved.");
  }

  const plan = sub ? TIERS[sub.tier] : null;
  const remaining = sub ? Math.max(0, Math.min(100, Number(sub.quota_remaining))) : 0;
  const completedMissions = doneMissions.filter((id) => MISSIONS.some((mission) => mission.id === id)).length;
  const nextSteps = MISSIONS.filter((mission) => !doneMissions.includes(mission.id)).slice(0, 3);

  const patientFileFields = useMemo(() => {
    const fields = [
      ["Phone number", profile?.phone],
      ["Date of birth", profile?.date_of_birth],
      ["State of origin", profile?.state_of_origin],
      ["LGA", profile?.lga],
      ["Residential address", profile?.address],
      ["Next of kin", profile?.next_of_kin_name],
      ["Next of kin phone", profile?.next_of_kin_phone],
    ] as Array<[string, string | null | undefined]>;
    return fields.map(([label, value]) => ({ label, complete: Boolean(value?.trim()) }));
  }, [profile]);

  const patientFileComplete = patientFileFields.filter((field) => field.complete).length;
  const patientFilePercent = Math.round((patientFileComplete / patientFileFields.length) * 100);
  const missingPatientFields = patientFileFields.filter((field) => !field.complete).map((field) => field.label);
  const priorityLabel = plan
    ? plan.queue === 1 ? "First reception priority" : plan.queue === 2 ? "Second reception priority" : "Standard reception queue"
    : "Choose a plan to view your queue priority";

  return (
    <main className="grid gap-8">
      <header>
        <h1 className="text-3xl">
          {loaded ? `${greeting()}${name ? `, ${name}` : ""}` : "Welcome back"}
        </h1>
        <p className="mt-2 text-sm text-muted">
          Your membership, wallet, bookings and recent account activity.
        </p>
      </header>

      <div className="split">
        <section className="grid content-start gap-4">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-muted">Membership</h2>
            <SectionLink href="/dashboard/membership">{sub ? "Manage plan" : "Choose a plan"}</SectionLink>
          </div>
          {plan && sub ? (
            <>
              <p className="text-2xl font-serif">{plan.name}</p>
              <p className="text-sm text-muted">
                Active until {new Date(sub.expires_at).toLocaleDateString("en-NG")}
              </p>
              <p className="text-sm font-medium">{priorityLabel}</p>
              <div>
                <div className="flex items-baseline justify-between text-sm">
                  <span>Care Quota remaining</span>
                  <span className="font-semibold tabular-nums">{remaining}%</span>
                </div>
                <div
                  className="mt-2 h-2 overflow-hidden rounded-full bg-border"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={remaining}
                  aria-label="Care Quota remaining"
                >
                  <div className="h-full rounded-full bg-primary" style={{ width: `${remaining}%` }} />
                </div>
              </div>
            </>
          ) : (
            <p className="text-sm leading-relaxed text-muted">
              You do not have an active plan. Choose Base, Plus or Prime to start using your Care Quota.
            </p>
          )}
        </section>

        <section className="grid content-start gap-4">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-muted">Health wallet</h2>
            <SectionLink href="/dashboard/wallet">Open wallet</SectionLink>
          </div>
          <p className="font-serif text-4xl tabular-nums">{formatHealth(balance)}</p>
          <p className="text-sm text-muted">About {formatNaira(nairaFromHealth(balance))}. 1 Health is ₦100.</p>
          {accountNumber ? (
            <div className="border-t border-border pt-3">
              <p className="text-xs text-muted">Your funding account</p>
              <p className="mt-1 font-mono text-lg tabular-nums">{accountNumber}</p>
            </div>
          ) : null}
        </section>
      </div>


      <section className="grid gap-4 rounded-2xl border border-border p-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Audio consultation billing</p>
          <h2 className="mt-1 text-xl font-semibold">Choose your call payment source</h2>
          <p className="mt-1 text-sm text-muted">This preference is saved to your account and used for future audio consultations. Only the selected balance is charged while you are connected.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <button type="button" aria-pressed={callFunding === "health"} disabled={savingCallFunding} onClick={() => void saveCallFunding("health")} className={"flex min-h-16 items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors " + (callFunding === "health" ? "border-primary bg-primary/10" : "border-border hover:border-primary/50")}>
            <span className="flex items-center gap-3"><Wallet className="size-5 text-primary"/><span><span className="block text-sm font-semibold">Health wallet</span><span className="block text-xs text-muted">{formatHealth(balance)} available</span></span></span>
            <span className={"size-4 rounded-full border " + (callFunding === "health" ? "border-primary bg-primary" : "border-muted")}/>
          </button>
          <button type="button" aria-pressed={callFunding === "care_quota"} disabled={savingCallFunding || !sub || Number(sub.quota_remaining) <= 0} onClick={() => void saveCallFunding("care_quota")} className={"flex min-h-16 items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 " + (callFunding === "care_quota" ? "border-primary bg-primary/10" : "border-border hover:border-primary/50")}>
            <span className="flex items-center gap-3"><Activity className="size-5 text-primary"/><span><span className="block text-sm font-semibold">Care Quota</span><span className="block text-xs text-muted">{sub ? formatNumber(Number(sub.quota_remaining)) + " points available" : "No active membership"}</span></span></span>
            <span className={"size-4 rounded-full border " + (callFunding === "care_quota" ? "border-primary bg-primary" : "border-muted")}/>
          </button>
        </div>
        <p aria-live="polite" className="text-xs text-muted">{savingCallFunding ? "Saving preference…" : callFundingMessage || "Your selected source will be used for future calls. Staff accounts are never billed."}</p>
      </section>

      <div className="split">
        <section className="grid content-start gap-3">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-muted">Next appointment</h2>
            <SectionLink href="/dashboard/appointments">{visit ? "View appointments" : "Book a visit"}</SectionLink>
          </div>
          {visit ? (
            <>
              <p className="font-semibold">
                {visit.kind === "audio" ? "Audio consultation" : "Physical consultation"} · {visit.duration_min} minutes
              </p>
              <p className="text-sm text-muted">{formatWhen(visit.scheduled_at)}</p>
              <p className="text-sm">
                {visit.status === "confirmed" ? "Reception has confirmed this appointment." : "Waiting for reception to confirm this appointment."}
              </p>
              {visit.kind === "audio" ? (
                <p className="text-xs text-muted">For calls booked more than 30 minutes ahead, a browser reminder is scheduled 30 minutes before the call when notifications are enabled on this device.</p>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-muted">No upcoming appointments. Book a consultation when you are ready.</p>
          )}
        </section>

        <section className="grid content-start gap-3">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-muted">Latest pharmacy order</h2>
            <SectionLink href="/dashboard/products">View orders</SectionLink>
          </div>
          {latestOrder ? (
            <>
              <p className="font-mono text-sm font-semibold">{latestOrder.order_number}</p>
              <p className="text-sm">{latestOrder.title || `${latestOrder.item_count} item(s)`}</p>
              <p className="text-sm text-muted">{orderStatus(latestOrder.status)}</p>
              <p className="text-sm tabular-nums">
                {formatHealth(Number(latestOrder.amount))} · {latestOrder.fulfill === "delivery" ? "Delivery" : "Hospital pickup"}
              </p>
              <p className="text-xs text-muted">Placed {formatWhen(latestOrder.at)}</p>
            </>
          ) : (
            <p className="text-sm text-muted">Your paid pharmacy orders and their progress will appear here.</p>
          )}
        </section>
      </div>

      <div className="split">
        <section className="grid content-start gap-3">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-muted">Family Care Quota</h2>
            <SectionLink href="/dashboard/wallet">Manage codes</SectionLink>
          </div>
          <p className="text-2xl font-semibold tabular-nums">{familyCodeCount} active {familyCodeCount === 1 ? "code" : "codes"}</p>
          {familyCodes.length ? (
            <ul className="rows">
              {familyCodes.map((code) => (
                <li key={code.id} className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-mono text-sm font-semibold">{code.code}</p>
                    <p className="text-xs text-muted">{formatNumber(code.remaining_percent)}% remaining of {formatNumber(code.allocated_percent)}%</p>
                  </div>
                  <span className="text-xs text-muted">{new Date(code.created_at).toLocaleDateString("en-NG")}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">You have not shared a Care Quota code. You can create one for a family member from your wallet.</p>
          )}
        </section>

        <section className="grid content-start gap-3">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-muted">Patient file</h2>
            <SectionLink href="/dashboard/profile">Open patient file</SectionLink>
          </div>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span>{patientFileComplete} of {patientFileFields.length} key details completed</span>
            <span className="font-semibold tabular-nums">{patientFilePercent}%</span>
          </div>
          <div
            className="h-2 overflow-hidden rounded-full bg-border"
            role="progressbar"
            aria-label="Patient file completion"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={patientFilePercent}
          >
            <div className="h-full rounded-full bg-primary" style={{ width: `${patientFilePercent}%` }} />
          </div>
          {missingPatientFields.length ? (
            <>
              <p className="text-sm text-muted">Still to add: {missingPatientFields.slice(0, 3).join(", ")}{missingPatientFields.length > 3 ? ` and ${missingPatientFields.length - 3} more` : ""}.</p>
              <SectionLink href="/dashboard/profile">Complete your patient file</SectionLink>
            </>
          ) : (
            <p className="text-sm text-muted">Your key contact and patient details are up to date.</p>
          )}
          <p className="text-xs text-muted">Add blood group and genotype only when you have confirmed details.</p>
        </section>
      </div>

      <section className="grid gap-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-muted">Recent wallet activity</h2>
          <SectionLink href="/dashboard/wallet">Full activity</SectionLink>
        </div>
        {transactions.length ? (
          <ul className="rows">
            {transactions.map((transaction) => {
              const amount = Number(transaction.amount);
              return (
                <li key={transaction.id} className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{KIND_LABELS[transaction.kind] || transaction.kind.replaceAll("_", " ")}</p>
                    <p className="mt-1 text-xs text-muted">{formatWhen(transaction.created_at)}</p>
                    {transaction.note ? <p className="mt-1 text-sm text-muted">{transaction.note}</p> : null}
                  </div>
                  <p className={`shrink-0 text-sm font-semibold tabular-nums ${amount < 0 ? "text-fg" : "text-ok"}`}>
                    {amount > 0 ? "+" : amount < 0 ? "−" : ""}{formatHealth(Math.abs(amount))}
                  </p>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted">Your deposits, purchases and other wallet movements will appear here.</p>
        )}
      </section>

      <div className="split">
        <section className="grid content-start gap-3">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-muted">Missions</h2>
            <SectionLink href="/dashboard/missions">All missions</SectionLink>
          </div>
          <p className="text-sm text-muted">{completedMissions} of {MISSIONS.length} account steps completed.</p>
          {nextSteps.length === 0 ? (
            <p className="text-sm text-muted">You have completed all current missions.</p>
          ) : (
            <ul className="rows">
              {nextSteps.map((mission) => (
                <li key={mission.id} className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{mission.title}</p>
                    <p className="mt-0.5 text-xs text-muted">{mission.body}</p>
                  </div>
                  <span className="shrink-0 text-xs font-semibold text-primary">+{mission.reward} Health</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="grid content-start gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-muted">Quick actions</h2>
          <ul className="rows">
            {[
              { href: "/dashboard/appointments", label: "Book a consultation" },
              { href: "/dashboard/wallet", label: "Fund wallet or share Care Quota" },
              { href: "/dashboard/products", label: "Order from the pharmacy" },
              { href: "/dashboard/support", label: "Contact member support" },
            ].map((action) => (
              <li key={action.href}>
                <NavLink href={action.href} className="flex items-center justify-between gap-3 py-1 text-sm font-semibold hover:text-primary">
                  {action.label}
                  <ArrowRight className="size-4 text-muted" aria-hidden />
                </NavLink>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("en-NG", { maximumFractionDigits: 2 }).format(Number(value) || 0);
}
