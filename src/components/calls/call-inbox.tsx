"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, Phone } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useToast } from "@/components/toast";

type Invite = { id: string; call_id: string; inviter: string; expires_at: string };
type ActiveCall = {
  call_id: string; status: string; duration_min: number; unlimited: boolean;
  health_charged: number; quota_charged: number; health_balance: number;
};

export function CallInbox() {
  const { toast } = useToast();
  const [invites, setInvites] = useState<Invite[]>([]);
  const [calls, setCalls] = useState<ActiveCall[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const seenCalls = useRef<Set<string>>(new Set());
  const hasLoaded = useRef(false);
  const load = useCallback(async () => {
    const supabase = createClient();
    if (!supabase) return;
    const [{ data: inviteData, error: inviteError }, { data: callData, error: callError }] = await Promise.all([
      supabase.rpc("sh_call_pending_invites"), supabase.rpc("sh_call_member_active"),
    ]);
    if (inviteError || callError) return;
    setInvites(Array.isArray(inviteData) ? inviteData as Invite[] : []);
    const nextCalls = Array.isArray(callData) ? callData as ActiveCall[] : [];
    for (const call of nextCalls) {
      if (!seenCalls.current.has(call.call_id)) {
        const alreadyLoaded = hasLoaded.current;
        seenCalls.current.add(call.call_id);
        if (alreadyLoaded) toast("Your clinician has joined. Your clinician is in the audio room.");
        if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
          new Notification("Sure Health · Audio consultation ready", { body: "Your clinician has entered the private audio room. Tap to join." });
        }
      }
    }
    setCalls(nextCalls);
    hasLoaded.current = true;
  }, [toast]);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 2500);
    const supabase = createClient();
    const channel = supabase?.channel("sure-health-call-inbox")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications" }, () => { void load(); })
      .subscribe();
    return () => { window.clearInterval(timer); if (channel) void supabase?.removeChannel(channel); };
  }, [load]);

  async function respond(id: string, accept: boolean) {
    setBusy(id);
    try {
      const response = await fetch("/api/calls/invites/respond", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ inviteId: id, accept }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not respond to invitation.");
      toast(accept ? (data.result?.admin_approved ? "Invitation accepted. You can join now." : "Accepted. Waiting for hospital staff approval.") : "Invitation declined.");
      await load();
    } catch (error) { toast(error instanceof Error ? error.message : "Could not respond."); }
    finally { setBusy(null); }
  }

  if (!invites.length && !calls.length) return null;
  return (
    <section className="mb-6 grid gap-3" aria-label="Audio call notifications">
      {invites.map((invite) => (
        <div key={invite.id} className="flex flex-wrap items-center justify-between gap-3 border-l-2 border-primary bg-surface px-4 py-3">
          <div className="flex min-w-0 items-start gap-3"><BellRing className="mt-0.5 shrink-0 text-primary" size={18} />
            <div><p className="text-sm font-semibold">{invite.inviter} invited you to an audio call</p><p className="mt-1 text-xs text-muted">Invitation expires {new Date(invite.expires_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.</p></div>
          </div>
          <div className="flex gap-2">
            <button type="button" disabled={busy === invite.id} onClick={() => void respond(invite.id, false)} className="rounded-full border border-border px-3 py-2 text-xs">Decline</button>
            <button type="button" disabled={busy === invite.id} onClick={() => void respond(invite.id, true)} className="rounded-full bg-primary px-3 py-2 text-xs font-semibold text-primary-fg">Accept</button>
          </div>
        </div>
      ))}
      {calls.map((call) => (
        <div key={call.call_id} className="flex flex-wrap items-center justify-between gap-3 border-l-2 border-primary bg-surface px-4 py-3">
          <div className="flex items-center gap-3"><Phone className="text-primary" size={18} /><div>
            <p className="text-sm font-semibold">Your audio consultation is ready</p>
            <p className="mt-1 text-xs text-muted">{call.unlimited ? "No preset duration" : String(call.duration_min) + " minutes reserved"} · Join now · charges apply only while connected</p>
            <p className="mt-1 text-xs tabular-nums text-muted">Balance {Number(call.health_balance).toFixed(2)} Health · call charges {Number(call.health_charged).toFixed(2)} Health / {Number(call.quota_charged).toFixed(3)} quota</p>
          </div></div>
          <Link href={"/calls/" + call.call_id} className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-fg">Join call</Link>
        </div>
      ))}
    </section>
  );
}
