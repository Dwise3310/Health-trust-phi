"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Clock3, LoaderCircle, Mic, MicOff, Phone, PhoneOff, ShieldCheck, UserPlus, Users } from "lucide-react";
import { useToast } from "@/components/toast";
import { StaffCallControls } from "@/components/calls/staff-call-controls";

type DailyParticipant = { user_name?: string; local?: boolean; audio?: boolean; session_id?: string };
type DailyCall = {
  join(options: { url: string; token: string; startVideoOff: boolean }): Promise<unknown>;
  leave(): Promise<void>;
  destroy(): void;
  setLocalAudio(enabled: boolean): Promise<void>;
  participants(): Record<string, DailyParticipant>;
  on(event: string, callback: (event?: unknown) => void): void;
};
type DailyFactory = { createCallObject(options?: Record<string, unknown>): DailyCall };
type CallStatus = {
  status: string; is_staff: boolean; participant_status: string; funding_source: string; counterpart_name?: string | null;
  duration_min: number; unlimited: boolean; started_at: string | null; connected_at: string | null; call_deadline_at: string | null; ended_at: string | null; joined_at: string | null; last_metered_at: string | null; health_rate_per_minute: number; quota_rate_per_minute: number; billing_interval_seconds: number; server_now: string;
  health_charged: number; quota_charged: number; billable_seconds: number;
  health_balance: number; quota_remaining: number; preferred_funding_source?: "health" | "care_quota";
};
declare global { interface Window { DailyIframe?: DailyFactory } }

const money = (value: number) => Number(value || 0).toFixed(2);
const quota = (value: number) => Number(value || 0).toFixed(3);
const clock = (seconds: number) => {
  const safe = Math.max(0, Math.floor(seconds));
  return [Math.floor(safe / 3600), Math.floor((safe % 3600) / 60), safe % 60].map(v => String(v).padStart(2, "0")).join(":");
};

export function DailyCallRoom() {
  const params = useParams<{ callId: string }>();
  const router = useRouter();
  const { toast } = useToast();
  const callRef = useRef<DailyCall | null>(null);
  const remoteAudioRef = useRef<HTMLDivElement>(null);
  const joinedRef = useRef(false);
  const endingRef = useRef(false);
  const [status, setStatus] = useState<CallStatus | null>(null);
  const [funding, setFunding] = useState<"health" | "care_quota">("health");
  const [joining, setJoining] = useState(false);
  const [connected, setConnected] = useState(false);
  const [muted, setMuted] = useState(false);
  const [remoteCount, setRemoteCount] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [username, setUsername] = useState("");
  const [inviting, setInviting] = useState(false);
  const [ending, setEnding] = useState(false);
  const [endConfirmOpen, setEndConfirmOpen] = useState(false);
  const [endChallenge, setEndChallenge] = useState("");
  const [endChallengeInput, setEndChallengeInput] = useState("");
  const [tickNow, setTickNow] = useState(Date.now());

  const loadStatus = useCallback(async () => {
    const response = await fetch("/api/calls/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ callId: params.callId }), cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load call status.");
    setStatus(data as CallStatus);
    if (data.preferred_funding_source === "health" || data.preferred_funding_source === "care_quota") setFunding(data.preferred_funding_source);
    if ((data.status === "ended" || data.participant_status === "removed") && !endingRef.current) {
      endingRef.current = true;
      if (callRef.current) await callRef.current.leave().catch(() => undefined);
      router.replace("/calls/" + params.callId + "/summary");
    }
  }, [params.callId, router]);

  useEffect(() => () => {
    if (callRef.current) {
      void callRef.current.leave().catch(() => undefined);
      callRef.current.destroy();
      callRef.current = null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    void loadStatus().catch(error => { if (active) setJoinError(error instanceof Error ? error.message : "Call status unavailable."); });
    const timer = window.setInterval(() => { void loadStatus().catch(() => undefined); }, 2500);
    return () => { active = false; window.clearInterval(timer); };
  }, [loadStatus]);

  useEffect(() => {
    const timer = window.setInterval(() => setTickNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!status?.connected_at) { setElapsed(0); return; }
    setElapsed(Math.max(0, Math.floor((tickNow - new Date(status.connected_at).getTime()) / 1000)));
  }, [status?.connected_at, tickNow]);

  async function loadDailySdk() {
    if (window.DailyIframe) return window.DailyIframe;
    const existing = document.querySelector('script[data-sure-health-daily="true"]') as HTMLScriptElement | null;
    const script = existing || document.createElement("script");
    if (!existing) {
      script.src = "https://unpkg.com/@daily-co/daily-js@0.89.1/dist/daily.js";
      script.async = true;
      script.dataset.sureHealthDaily = "true";
      document.head.appendChild(script);
    }
    await new Promise<void>((resolve, reject) => {
      if (window.DailyIframe) return resolve();
      const onLoad = () => { cleanup(); resolve(); };
      const onError = () => { cleanup(); reject(new Error("The secure audio engine could not load. Check your connection and retry.")); };
      const cleanup = () => { script.removeEventListener("load", onLoad); script.removeEventListener("error", onError); };
      script.addEventListener("load", onLoad, { once: true });
      script.addEventListener("error", onError, { once: true });
      if (window.DailyIframe) { cleanup(); resolve(); }
    });
    if (!window.DailyIframe) throw new Error("The secure audio engine did not initialize.");
    return window.DailyIframe;
  }

  async function joinCall(source: "health" | "care_quota") {
    if (joining || connected || callRef.current) return;
    setJoining(true); setJoinError(null); setFunding(source);
    let call: DailyCall | null = null;
    let joined = false;
    let resolveJoined: (() => void) | null = null;
    try {
      // Called directly by the member/staff CTA to preserve the mobile user gesture.
      const response = await fetch("/api/calls/join", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callId: params.callId, fundingSource: source }),
      });
      const credentials = await response.json();
      if (!response.ok) throw new Error(credentials.error || "Could not access the audio room.");
      const Daily = await loadDailySdk();
      call = Daily.createCallObject({ audioSource: true, videoSource: false, subscribeToTracksAutomatically: true });
      callRef.current = call;
      const joinedPromise = new Promise<void>(resolve => { resolveJoined = resolve; });

      call.on("joined-meeting", () => {
        joined = true;
        joinedRef.current = true;
        resolveJoined?.();
        setConnected(true); setJoining(false); setJoinError(null);
        try { setRemoteCount(Object.values(call!.participants()).filter(person => !person.local).length); }
        catch { setRemoteCount(0); }
        void fetch("/api/calls/confirm-join", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ callId: params.callId, fundingSource: source }),
        }).then(async result => {
          if (!result.ok) {
            const data = await result.json();
            throw new Error(data.error || "Call connection could not be verified.");
          }
        }).catch(async error => {
          toast(error instanceof Error ? error.message : "Could not verify call.");
          endingRef.current = true;
          await call?.leave().catch(() => undefined);
          router.replace("/calls/" + params.callId + "/summary");
        });
      });
      const updateParticipants = () => {
        try { setRemoteCount(Object.values(call!.participants()).filter(person => !person.local).length); }
        catch { setRemoteCount(0); }
      };
      call.on("participant-joined", updateParticipants);
      call.on("participant-left", updateParticipants);
      call.on("participant-updated", updateParticipants);
      call.on("track-started", event => {
        const media = event as { participant?: DailyParticipant; track?: MediaStreamTrack; type?: string };
        if (media.type !== "audio" || !media.participant || media.participant.local || !media.track || !remoteAudioRef.current) return;
        const key = media.participant.session_id || "remote";
        let audio = remoteAudioRef.current.querySelector('[data-session="' + key + '"]') as HTMLAudioElement | null;
        if (!audio) {
          audio = document.createElement("audio");
          audio.dataset.session = key;
          audio.autoplay = true;
          audio.setAttribute("aria-label", "Clinician audio");
          remoteAudioRef.current.appendChild(audio);
        }
        audio.srcObject = new MediaStream([media.track]);
        void audio.play().catch(() => setJoinError("Speaker playback was blocked. Tap the screen once and retry audio."));
      });
      call.on("track-stopped", event => {
        const media = event as { participant?: DailyParticipant; type?: string };
        if (media.type !== "audio" || !media.participant?.session_id || !remoteAudioRef.current) return;
        const audio = remoteAudioRef.current.querySelector('[data-session="' + media.participant.session_id + '"]');
        audio?.remove();
      });
      call.on("left-meeting", () => {
        if (!joinedRef.current || endingRef.current) return;
        joinedRef.current = false; setConnected(false);
        void fetch("/api/calls/leave", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ callId: params.callId }),
        }).finally(() => router.replace("/calls/" + params.callId + "/summary"));
      });
      call.on("error", event => {
        const detail = event as { errorMsg?: string; message?: string; type?: string };
        const raw = detail?.errorMsg || detail?.message || detail?.type || "The audio connection failed.";
        const lower = raw.toLowerCase();
        setJoinError(lower.includes("permission") || lower.includes("microphone") || lower.includes("notallowed")
          ? "Microphone access is blocked. Allow microphone access for Sure Health in browser settings, then retry."
          : raw);
        if (!joined) setJoining(false);
      });

      await call.join({ url: credentials.roomUrl, token: credentials.token, startVideoOff: true });
      await Promise.race([
        joinedPromise,
        new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("Daily could not complete the audio connection. Check microphone permission and network, then retry.")), 25000)),
      ]);
    } catch (error) {
      setJoining(false); setConnected(false); joinedRef.current = false;
      const message = error instanceof Error ? error.message : "Could not connect to the audio call.";
      setJoinError(message); toast(message);
      if (call) {
        await call.leave().catch(() => undefined);
        call.destroy();
      }
      if (callRef.current === call) callRef.current = null;
    }
  }

  async function toggleMute() {
    const next = !muted;
    try { await callRef.current?.setLocalAudio(!next); setMuted(next); }
    catch { toast("Could not change microphone state. Check browser microphone permission."); }
  }
  async function leaveCall() {
    endingRef.current = true;
    await callRef.current?.leave().catch(() => undefined);
    await fetch("/api/calls/leave", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ callId: params.callId }) }).catch(() => undefined);
    router.replace("/calls/" + params.callId + "/summary");
  }
  async function endForEveryone() {
    if (!endChallenge || endChallengeInput.trim().toUpperCase() !== endChallenge) { toast("Enter the displayed verification characters to confirm."); return; }
    setEnding(true);
    const response = await fetch("/api/calls/end", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ callId: params.callId, confirmation: endChallengeInput.trim().toUpperCase(), challenge: endChallenge }) });
    const data = await response.json();
    if (!response.ok) { setEnding(false); toast(data.error || "Could not end the call."); return; }
    endingRef.current = true;
    await callRef.current?.leave().catch(() => undefined);
    router.replace("/calls/" + params.callId + "/summary");
  }
  async function invite(event: FormEvent) {
    event.preventDefault(); if (!username.trim()) return; setInviting(true);
    try {
      const response = await fetch("/api/calls/invite", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ callId: params.callId, username }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || "Invitation failed.");
      setUsername(""); toast("Invitation sent. Staff approval is required.");
    } catch (error) { toast(error instanceof Error ? error.message : "Invitation failed."); }
    finally { setInviting(false); }
  }

  const remaining = status && !status.unlimited && status.call_deadline_at ? Math.max(0, Math.ceil((new Date(status.call_deadline_at).getTime() - tickNow) / 1000)) : null;
  const meterSeconds = status?.last_metered_at ? Math.max(0, Math.min(status?.billing_interval_seconds || 60, (tickNow - new Date(status.last_metered_at).getTime()) / 1000)) : 0;
  const projectedHealth = (status?.health_charged || 0) + (status?.funding_source === "health" ? (status?.health_rate_per_minute || 0) * meterSeconds / 60 : 0);
  const projectedQuota = (status?.quota_charged || 0) + (status?.funding_source === "care_quota" ? (status?.quota_rate_per_minute || 0) * meterSeconds / 60 : 0);
  const spend = status?.funding_source === "care_quota" ? quota(projectedQuota) + " quota points" : money(projectedHealth) + " Health";
  const balance = status?.funding_source === "care_quota" ? quota(Math.max(0,(status?.quota_remaining || 0)-(projectedQuota-(status?.quota_charged || 0)))) + " quota points" : money(Math.max(0,(status?.health_balance || 0)-(projectedHealth-(status?.health_charged || 0)))) + " Health";

  if (!status) return <main className="grid min-h-[70vh] place-items-center px-5"><div className="text-center"><LoaderCircle className="mx-auto animate-spin text-primary" /><p className="mt-3 text-sm text-muted">Preparing your private consultation…</p>{joinError ? <p className="mt-2 text-sm text-danger">{joinError}</p> : null}</div></main>;

  return (
    <main className="mx-auto grid min-h-[calc(100vh-5rem)] max-w-5xl gap-4 px-3 py-4 sm:px-5 sm:py-6">
      <header className="flex items-center justify-between gap-3">
        <button type="button" onClick={() => router.push("/dashboard/appointments")} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-border px-4 text-sm"><ArrowLeft size={16} />Appointments</button>
        <span className="inline-flex items-center gap-2 text-xs font-medium text-muted"><ShieldCheck size={15} className="text-primary" />Private · audio only</span>
      </header>

      <section className="relative flex min-h-[68vh] flex-col overflow-hidden rounded-[2rem] bg-[#0b1714] text-white shadow-xl">
        <div ref={remoteAudioRef} aria-label="Remote audio streams" className="sr-only" />
        <div className="relative z-10 flex flex-1 flex-col items-center justify-center px-5 py-10 text-center">
          <div className="mb-7 grid size-28 place-items-center rounded-full border border-white/10 bg-[#1c3931] text-3xl font-semibold tracking-wide shadow-lg sm:size-36">
            {(status.counterpart_name || "Sure Health").split(" ").map(part => part[0]).slice(0, 2).join("").toUpperCase()}
          </div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-emerald-300">Sure Health consultation</p>
          <h1 className="mt-3 text-2xl font-semibold sm:text-3xl">{status.counterpart_name || (status.is_staff ? "Member" : "Hospital clinician")}</h1>
          <p className="mt-1 text-sm text-white/65">{connected ? (remoteCount > 0 ? "In consultation" : "Waiting for participant") : joining ? "Connecting…" : status.is_staff ? "Ready to join the consultation" : "Your clinician is waiting"}</p>
          <p className="mt-2 inline-flex items-center gap-2 text-sm text-white/65"><Users size={15} />{connected ? (remoteCount > 0 ? "Connected with " + remoteCount + " other participant(s)" : "You are connected") : "Private audio room"}</p>
          {connected ? <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            {!status.is_staff ? <div className="min-w-44 rounded-2xl border border-emerald-200/20 bg-emerald-200/10 px-5 py-4 text-left">
              <p className="text-[11px] uppercase tracking-wider text-emerald-100/65">Call spend · live</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{spend}</p>
            </div> : null}
            <div className="min-w-36 rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 text-left"><p className="text-[11px] uppercase tracking-wider text-white/50">Call duration</p><p className="mt-1 font-mono text-2xl tabular-nums">{clock(elapsed)}</p></div>
            {remaining !== null ? <div className="min-w-36 rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 text-left">
              <p className="text-[11px] uppercase tracking-wider text-white/50">Time remaining</p>
              <p className="mt-1 font-mono text-2xl tabular-nums">{clock(remaining)}</p>
            </div> : null}
            {!status.is_staff ? <div className="rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 text-left">
              <p className="text-[11px] uppercase tracking-wider text-white/50">Selected balance</p>
              <p className="mt-1 text-lg font-semibold tabular-nums">{balance}</p>
            </div> : null}
          </div> : null}
          {joinError ? <div className="mt-6 max-w-md rounded-2xl border border-red-300/20 bg-red-400/10 px-4 py-3 text-sm text-red-100">{joinError}</div> : null}
          {!connected && !joining ? <div className="mt-8 grid w-full max-w-sm gap-3 rounded-3xl border border-white/10 bg-white/[0.06] p-5 text-left">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-200/70">{status.is_staff ? "Clinician controls" : "Your saved billing preference"}</p>
              <p className="mt-2 text-lg font-semibold">{status.is_staff ? "Ready to join securely" : funding === "care_quota" ? "Care Quota" : "Health wallet"}</p>
              {!status.is_staff ? <p className="mt-1 text-sm text-white/60">{funding === "care_quota" ? quota(status.quota_remaining) + " quota points available" : money(status.health_balance) + " Health available"}</p> : null}
              <p className="mt-2 text-xs text-white/50">{status.is_staff ? "Tap below to activate your microphone and enter the private audio room." : "Your selected balance is charged only while you are connected."}</p>
            </div>
            <button type="button" disabled={!status.is_staff && (funding === "health" ? status.health_balance <= 0 : status.quota_remaining <= 0)} onClick={() => void joinCall(status.is_staff ? "health" : funding)} className="mt-1 inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-emerald-400 px-5 text-sm font-bold text-[#092019] disabled:cursor-not-allowed disabled:opacity-40"><Phone size={17} />Join consultation</button>
          </div> : null}
          {joining ? <div className="mt-7 inline-flex items-center gap-2 text-sm text-white/70"><LoaderCircle size={17} className="animate-spin" />Connecting your microphone…</div> : null}
          {connected ? <div className="mt-8 flex items-center gap-4">
            <button type="button" onClick={() => void toggleMute()} aria-label={muted ? "Unmute microphone" : "Mute microphone"} className={"grid size-16 place-items-center rounded-full border border-white/10 " + (muted ? "bg-white text-[#10231d]" : "bg-white/10 text-white")}>{muted ? <MicOff size={23} /> : <Mic size={23} />}</button>
            {status.is_staff ? <button type="button" disabled={ending} onClick={() => { const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; const challenge = Array.from({length:5},()=>chars[Math.floor(Math.random()*chars.length)]).join(""); setEndChallenge(challenge); setEndChallengeInput(""); setEndConfirmOpen(true); }} className="grid size-16 place-items-center rounded-full bg-red-500 text-white disabled:opacity-50" aria-label="End call for everyone"><PhoneOff size={23} /></button> : <button type="button" onClick={() => void leaveCall()} className="grid size-16 place-items-center rounded-full bg-red-500 text-white" aria-label="Leave call"><PhoneOff size={23} /></button>}
          </div> : null}
          {status.is_staff && connected ? <p className="mt-3 text-xs text-white/50">Staff controls · participant billing is handled independently</p> : null}
        </div>
        <div className="relative z-10 flex items-center justify-between border-t border-white/10 bg-black/20 px-5 py-4 text-xs text-white/50">
          <span className="inline-flex items-center gap-2"><ShieldCheck size={14} />Secure audio · video disabled</span>
          <span className="inline-flex items-center gap-2"><Clock3 size={14} />{status.unlimited ? "No preset duration" : status.duration_min + " min booking"}</span>
        </div>
      </section>

      {endConfirmOpen ? <div className="fixed inset-0 z-[100] grid place-items-center bg-black/70 p-4">
        <section role="dialog" aria-modal="true" aria-labelledby="end-call-title" className="w-full max-w-md rounded-3xl border border-border bg-surface p-5 shadow-2xl sm:p-6">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-danger">End consultation</p>
          <h2 id="end-call-title" className="mt-2 text-xl font-semibold">End this call for everyone?</h2>
          <p className="mt-2 text-sm text-muted">All participants will be disconnected and receive a call summary. The visit remains open for staff to mark Done.</p>
          <div className="mt-5 rounded-xl border border-border bg-bg p-4 text-center"><p className="text-xs text-muted">Repeat these characters to confirm</p><p className="mt-2 font-mono text-2xl font-bold tracking-[0.3em]">{endChallenge}</p></div>
          <label className="mt-4 grid gap-2 text-sm font-medium">Verification<input autoComplete="off" value={endChallengeInput} onChange={event => setEndChallengeInput(event.target.value.toUpperCase())} placeholder="Enter characters above" className="min-h-12 rounded-xl border border-border bg-bg px-3 font-mono tracking-widest" /></label>
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={() => setEndConfirmOpen(false)} disabled={ending} className="min-h-11 rounded-full border border-border px-5 text-sm font-semibold">Keep call open</button><button type="button" onClick={() => void endForEveryone()} disabled={ending || endChallengeInput.trim().toUpperCase() !== endChallenge} className="min-h-11 rounded-full bg-danger px-5 text-sm font-semibold text-white disabled:opacity-40">{ending ? "Ending call…" : "Confirm end call"}</button></div>
        </section>
      </div> : null}
      {connected ? <section className="grid gap-4 rounded-2xl border border-border p-4 sm:grid-cols-2">
        <div><h2 className="font-semibold">Invite a member</h2><p className="mt-1 text-xs text-muted">Invited members accept first, then require staff approval.</p><form onSubmit={event => void invite(event)} className="mt-3 flex gap-2"><input value={username} onChange={event => setUsername(event.target.value)} placeholder="@username" aria-label="Member username" className="min-w-0 flex-1 rounded-xl border border-border bg-bg px-3 py-2.5 text-sm" /><button disabled={inviting || !username.trim()} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-3 text-xs font-semibold text-primary-fg disabled:opacity-50"><UserPlus size={15} />Invite</button></form></div>
        {status.is_staff ? <StaffCallControls callId={params.callId} /> : null}
      </section> : null}
    </main>
  );
}
