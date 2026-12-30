"use client";

import { FormEvent, useEffect, useState } from "react";
import { useToast } from "@/components/toast";
import { createClient } from "@/lib/supabase/client";
import { HeartbeatLoader } from "@/components/heartbeat-loader";

type Settings = {
  prime_health_per_minute: number;
  plus_health_per_minute: number;
  base_health_per_minute: number;
  unsubscribed_health_per_minute: number;
  prime_quota_per_minute: number;
  plus_quota_per_minute: number;
  base_quota_per_minute: number;
  duration_presets: number[];
  custom_duration_min: number;
  custom_duration_max: number;
  participant_limit: number;
  invite_expiry_minutes: number;
  low_balance_warning_health: number;
  minimum_join_balance_health: number;
  billing_interval_seconds: number;
  billing_grace_seconds: number;
  max_call_minutes: number;
  updated_at?: string;
};

const DEFAULTS: Settings = {
  prime_health_per_minute: 0.25,
  plus_health_per_minute: 0.35,
  base_health_per_minute: 0.5,
  unsubscribed_health_per_minute: 0.75,
  prime_quota_per_minute: 0.015,
  plus_quota_per_minute: 0.025,
  base_quota_per_minute: 0.03,
  duration_presets: [25, 30, 45, 60],
  custom_duration_min: 5,
  custom_duration_max: 240,
  participant_limit: 10,
  invite_expiry_minutes: 5,
  low_balance_warning_health: 2,
  minimum_join_balance_health: 0.25,
  billing_interval_seconds: 60,
  billing_grace_seconds: 30,
  max_call_minutes: 480,
};

function Field({ label, value, onChange, min = 0, max, step = 0.001, suffix }: {
  label: string; value: number; onChange: (value: number) => void;
  min?: number; max?: number; step?: number; suffix?: string;
}) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      <span className="flex items-center gap-2">
        <input
          type="number" inputMode="decimal" min={min} max={max} step={step}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
          className="min-h-11 w-full rounded-lg border border-border bg-bg px-3 py-2 tabular-nums"
        />
        {suffix ? <span className="shrink-0 text-xs text-muted">{suffix}</span> : null}
      </span>
    </label>
  );
}

export function CallSettingsPane() {
  const { toast } = useToast();
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [presets, setPresets] = useState(DEFAULTS.duration_presets.join(", "));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    const supabase = createClient();
    if (!supabase) {
      setLoading(false);
      toast("Supabase is not connected");
      return;
    }
    supabase.rpc("sh_admin_call_settings").then(({ data, error }) => {
      if (!active) return;
      if (error) toast(error.message);
      else if (data) {
        const next = { ...DEFAULTS, ...(data as Partial<Settings>) };
        setSettings(next);
        setPresets(next.duration_presets.join(", "));
      }
      setLoading(false);
    });
    return () => { active = false; };
  }, [toast]);

  function set<K extends keyof Settings>(key: K, value: Settings[K]) {
    setSettings((current) => ({ ...current, [key]: value }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const duration_presets = [...new Set(presets.split(",").map((v) => Number(v.trim())).filter((v) => Number.isInteger(v) && v > 0))].sort((a, b) => a - b);
    if (!duration_presets.length || duration_presets.length > 12) {
      toast("Enter 1–12 valid duration presets, separated by commas");
      return;
    }
    if (settings.custom_duration_max < settings.custom_duration_min) {
      toast("Maximum custom duration must be greater than the minimum");
      return;
    }
    const supabase = createClient();
    if (!supabase) return;
    setSaving(true);
    const { data, error } = await supabase.rpc("sh_admin_save_call_settings", {
      p_prime_health: settings.prime_health_per_minute,
      p_plus_health: settings.plus_health_per_minute,
      p_base_health: settings.base_health_per_minute,
      p_unsubscribed_health: settings.unsubscribed_health_per_minute,
      p_prime_quota: settings.prime_quota_per_minute,
      p_plus_quota: settings.plus_quota_per_minute,
      p_base_quota: settings.base_quota_per_minute,
      p_duration_presets: duration_presets,
      p_custom_min: settings.custom_duration_min,
      p_custom_max: settings.custom_duration_max,
      p_participant_limit: settings.participant_limit,
      p_invite_expiry: settings.invite_expiry_minutes,
      p_low_balance: settings.low_balance_warning_health,
      p_minimum_join_balance: settings.minimum_join_balance_health,
      p_billing_interval: settings.billing_interval_seconds,
      p_billing_grace: settings.billing_grace_seconds,
      p_max_call_minutes: settings.max_call_minutes,
    });
    setSaving(false);
    if (error) {
      toast(error.message);
      return;
    }
    if (data) setSettings((current) => ({ ...current, ...(data as Partial<Settings>) }));
    setPresets(duration_presets.join(", "));
    toast("Call settings saved");
  }

  const [webhookBusy, setWebhookBusy] = useState(false);
  const [monitorBusy, setMonitorBusy] = useState(false);

  async function activateBackgroundMonitor() {
    setMonitorBusy(true);
    try {
      const response = await fetch("/api/calls/monitor/register", { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not activate background monitoring.");
      toast("Background billing and browser push monitor activated.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not activate background monitoring.");
    } finally {
      setMonitorBusy(false);
    }
  }

  async function connectDailyWebhook() {
    setWebhookBusy(true);
    try {
      const response = await fetch("/api/calls/webhook/register", { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not connect Daily webhooks.");
      toast("Daily participant webhooks connected.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not connect Daily webhooks.");
    } finally {
      setWebhookBusy(false);
    }
  }

  if (loading) return <HeartbeatLoader label="Loading call settings" />;

  return (
    <section className="grid gap-7">
      <header className="grid gap-2">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">System configuration</p>
        <h1 className="text-3xl font-semibold tracking-tight">Audio call settings</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted">
          Configure member pricing, Care Quota usage and call limits. These values are stored server-side and are used by the call billing service. Staff access is controlled by the calls.manage permission.
        </p>
      </header>

      <form onSubmit={save} className="grid gap-8">
        <section className="grid gap-4">
          <div>
            <h2 className="text-lg font-semibold">Health pricing</h2>
            <p className="mt-1 text-sm text-muted">Charged per connected member, per minute. Staff and clinicians are exempt.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Prime" value={settings.prime_health_per_minute} onChange={(v) => set("prime_health_per_minute", v)} />
            <Field label="Plus" value={settings.plus_health_per_minute} onChange={(v) => set("plus_health_per_minute", v)} />
            <Field label="Base" value={settings.base_health_per_minute} onChange={(v) => set("base_health_per_minute", v)} />
            <Field label="Unsubscribed" value={settings.unsubscribed_health_per_minute} onChange={(v) => set("unsubscribed_health_per_minute", v)} />
          </div>
          <div className="overflow-x-auto border-y border-border py-3">
            <table className="w-full min-w-[420px] text-sm">
              <thead><tr className="text-left text-muted"><th className="py-2 font-medium">Tier</th><th className="py-2 font-medium">Health/min</th><th className="py-2 font-medium">Approx. ₦/min</th><th className="py-2 font-medium">Health/hour</th></tr></thead>
              <tbody>
                {(["Prime", "Plus", "Base", "Unsubscribed"] as const).map((tier) => {
                  const key = tier === "Prime" ? "prime_health_per_minute" : tier === "Plus" ? "plus_health_per_minute" : tier === "Base" ? "base_health_per_minute" : "unsubscribed_health_per_minute";
                  const rate = settings[key];
                  return <tr key={tier} className="border-t border-border"><td className="py-2 font-medium">{tier}</td><td className="py-2 tabular-nums">{rate.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}</td><td className="py-2 tabular-nums">₦{(rate * 100).toLocaleString("en-NG", { maximumFractionDigits: 2 })}</td><td className="py-2 tabular-nums">{(rate * 60).toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}</td></tr>;
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="grid gap-4">
          <div>
            <h2 className="text-lg font-semibold">Care Quota consumption</h2>
            <p className="mt-1 text-sm text-muted">Percentage points deducted per connected minute. Unsubscribed members do not receive a Care Quota benefit.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Prime · %/min" value={settings.prime_quota_per_minute} onChange={(v) => set("prime_quota_per_minute", v)} suffix="percentage points" />
            <Field label="Plus · %/min" value={settings.plus_quota_per_minute} onChange={(v) => set("plus_quota_per_minute", v)} suffix="percentage points" />
            <Field label="Base · %/min" value={settings.base_quota_per_minute} onChange={(v) => set("base_quota_per_minute", v)} suffix="percentage points" />
          </div>
          <p className="text-xs text-muted">At the defaults, a 60-minute call uses 0.9% Prime, 1.5% Plus or 1.8% Base Care Quota.</p>
        </section>

        <section className="grid gap-4">
          <div><h2 className="text-lg font-semibold">Booking and participation</h2><p className="mt-1 text-sm text-muted">Controls for scheduled calls and invited participants.</p></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-1.5 text-sm sm:col-span-2"><span className="font-medium">Duration presets (minutes)</span><input value={presets} onChange={(e) => setPresets(e.target.value)} placeholder="25, 30, 45, 60" className="min-h-11 rounded-lg border border-border bg-bg px-3 py-2" /><span className="text-xs text-muted">Separate values with commas. Unlimited calls remain available separately.</span></label>
            <Field label="Custom duration minimum" value={settings.custom_duration_min} onChange={(v) => set("custom_duration_min", v)} step={1} suffix="minutes" />
            <Field label="Custom duration maximum" value={settings.custom_duration_max} onChange={(v) => set("custom_duration_max", v)} step={1} suffix="minutes" />
            <Field label="Maximum participants, including clinician" value={settings.participant_limit} onChange={(v) => set("participant_limit", v)} step={1} min={2} max={50} suffix="people" />
            <Field label="Invitation expiry" value={settings.invite_expiry_minutes} onChange={(v) => set("invite_expiry_minutes", v)} step={1} min={1} max={60} suffix="minutes" />
          </div>
        </section>

        <section className="grid gap-4">
          <div><h2 className="text-lg font-semibold">Billing safeguards</h2><p className="mt-1 text-sm text-muted">Server-side thresholds. Final usage is prorated to connected time; no upfront call-duration debit.</p></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Low-balance warning" value={settings.low_balance_warning_health} onChange={(v) => set("low_balance_warning_health", v)} />
            <Field label="Minimum balance to join" value={settings.minimum_join_balance_health} onChange={(v) => set("minimum_join_balance_health", v)} />
            <Field label="Billing settlement interval" value={settings.billing_interval_seconds} onChange={(v) => set("billing_interval_seconds", v)} step={1} min={5} max={300} suffix="seconds" />
            <Field label="Settlement grace period" value={settings.billing_grace_seconds} onChange={(v) => set("billing_grace_seconds", v)} step={1} min={0} max={120} suffix="seconds" />
            <Field label="Maximum call safety duration" value={settings.max_call_minutes} onChange={(v) => set("max_call_minutes", v)} step={1} min={1} max={1440} suffix="minutes" />
          </div>
        </section>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
          <p className="max-w-xl text-xs text-muted">Every save is recorded in the staff audit log. Changes affect new billing calculations; already active calls must retain the pricing snapshot they started with.</p>
          <button type="submit" disabled={saving} className="min-h-11 rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60">{saving ? "Saving settings…" : "Save call settings"}</button>
        </div>
      </form>
      <section className="grid gap-3 border-t border-border pt-6">
        <div><h2 className="text-lg font-semibold">Background billing and push delivery</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">Activate the private Supabase scheduler for connected-time settlement, balance exhaustion checks, booked-duration expiry and queued browser push notifications. This does not require upgrading Daily.</p>
        </div>
        <button type="button" onClick={() => void activateBackgroundMonitor()} disabled={monitorBusy} className="w-fit min-h-11 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-fg disabled:opacity-50">
          {monitorBusy ? "Activating monitor…" : "Activate background monitor"}
        </button>
      </section>
      <section className="grid gap-3 border-t border-border pt-6">
        <div><h2 className="text-lg font-semibold">Optional Daily event connection</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">Connect Daily participant webhooks for faster join/leave events. The background monitor above works independently and does not require Daily billing.</p>
        </div>
        <button type="button" onClick={() => void connectDailyWebhook()} disabled={webhookBusy} className="w-fit min-h-11 rounded-lg border border-border px-4 py-2.5 text-sm font-semibold disabled:opacity-50">
          {webhookBusy ? "Connecting Daily…" : "Connect Daily webhooks"}
        </button>
      </section>
    </section>
  );
}
