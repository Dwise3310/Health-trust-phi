"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { LoaderCircle, Phone, PhoneOff, UserPlus } from "lucide-react";
import { useToast } from "@/components/toast";
import { StaffCallControls } from "@/components/calls/staff-call-controls";

type DailyCall = {
  join(options: { url: string; token: string }): Promise<void>;
  leave(): Promise<void>;
  destroy(): void;
  on(event: string, callback: (event?: unknown) => void): void;
};
type DailyFactory = { createFrame(container: HTMLElement, options: Record<string, unknown>): DailyCall };
declare global { interface Window { DailyIframe?: DailyFactory } }

export function DailyCallRoom() {
  const params = useParams<{ callId: string }>();
  const router = useRouter();
  const { toast } = useToast();
  const mountRef = useRef<HTMLDivElement>(null);
  const callRef = useRef<DailyCall | null>(null);
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [isOwner, setIsOwner] = useState(false);
  const [username, setUsername] = useState("");
  const [inviting, setInviting] = useState(false);
  const [ended, setEnded] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const joinedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let script: HTMLScriptElement | null = null;
    async function boot() {
      try {
        const response = await fetch("/api/calls/join", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ callId: params.callId }),
        });
        const credentials = await response.json();
        if (!response.ok) throw new Error(credentials.error || "Could not join this call.");
        if (cancelled) return;
        setIsOwner(Boolean(credentials.isOwner));
        if (!window.DailyIframe) {
          script = document.createElement("script");
          script.src = "https://unpkg.com/@daily-co/daily-js@0.89.1/dist/daily.js";
          script.async = true;
          document.head.appendChild(script);
          await new Promise<void>((resolve, reject) => {
            script!.onload = () => resolve();
            script!.onerror = () => reject(new Error("The audio call interface could not load."));
          });
        }
        if (cancelled) return;
        if (!mountRef.current || !window.DailyIframe) throw new Error("Daily audio interface did not initialize. Check the network or content blocker and retry.");
        const frame = window.DailyIframe.createFrame(mountRef.current, {
          showLeaveButton: true, showFullscreenButton: true,
          iframeStyle: { width: "100%", height: "100%", border: "0", borderRadius: "16px" },
          theme: { colors: { accent: "#176b55", accentText: "#ffffff", background: "#101c19", baseText: "#f2f6f4" } },
        });
        callRef.current = frame;
        frame.on("joined-meeting", () => {
          joinedRef.current = true;
          setJoinError(null);
          setJoining(false); setLoading(false);
          void fetch("/api/calls/confirm-join", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ callId: params.callId }),
          }).then(async (result) => {
            if (!result.ok) {
              const data = await result.json();
              toast(data.error || "Your connection could not be verified for billing.");
              await callRef.current?.leave();
            }
          });
        });
        frame.on("left-meeting", () => {
          if (!joinedRef.current) return;
          joinedRef.current = false;
          void fetch("/api/calls/leave", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ callId: params.callId }),
          });
          setEnded(true);
        });
        frame.on("error", (event) => {
          const detail = event as { errorMsg?: string; message?: string; type?: string };
          const message = detail?.errorMsg || detail?.message || detail?.type || "Daily reported an audio connection error.";
          setJoinError(message);
          setLoading(false); setJoining(false);
          toast(message);
        });
        setJoining(true);
        await Promise.race([
          frame.join({ url: credentials.roomUrl, token: credentials.token }),
          new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("The audio connection timed out. Check your network and microphone permission, then retry.")), 30000)),
        ]);
        if (!cancelled && !joinedRef.current) {
          setLoading(false);
          setJoining(false);
          setJoinError("Daily did not confirm that you entered the room. Check your network and microphone permission, then retry.");
        }
      } catch (error) {
        if (!cancelled) {
          const detail = error as { message?: string; errorMsg?: string; info?: string; error?: string };
          const message = error instanceof Error ? error.message : detail?.errorMsg || detail?.message || detail?.info || detail?.error || (typeof error === "string" ? error : JSON.stringify(error));
          const readable = message && message !== "{}" ? message : "Daily rejected the connection without returning an error message. Check microphone permission and retry.";
          setLoading(false); setJoining(false); setJoinError(readable);
          void callRef.current?.leave().catch(() => undefined);
          toast(readable);
        }
      }
    }
    void boot();
    return () => {
      cancelled = true;
      if (callRef.current) {
        void callRef.current.leave().catch(() => undefined);
        callRef.current.destroy(); callRef.current = null;
      }
      script?.remove();
    };
  }, [params.callId, toast]);

  async function invite(event: FormEvent) {
    event.preventDefault();
    if (!username.trim()) return;
    setInviting(true);
    try {
      const response = await fetch("/api/calls/invite", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callId: params.callId, username }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Invitation failed.");
      setUsername(""); toast("Invitation sent. Staff approval is required before the member can join.");
    } catch (error) { toast(error instanceof Error ? error.message : "Invitation failed."); }
    finally { setInviting(false); }
  }

  async function endForEveryone() {
    const response = await fetch("/api/calls/end", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callId: params.callId }),
    });
    const data = await response.json();
    if (!response.ok) { toast(data.error || "Could not end the call."); return; }
    await callRef.current?.leave(); setEnded(true);
  }

  return (
    <main className="mx-auto grid min-h-[calc(100vh-5rem)] max-w-6xl gap-4 px-4 py-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Sure Health · Private audio</p>
          <h1 className="mt-1 text-2xl font-semibold">Audio consultation</h1>
          <p className="mt-1 text-sm text-muted">Microphone audio only. Video and screen sharing are disabled.</p>
        </div>
        <button type="button" onClick={() => router.push("/dashboard/appointments")} className="rounded-full border border-border px-4 py-2 text-sm">Back to appointments</button>
      </header>
      <section className="grid min-h-[60vh] gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="relative min-h-[55vh] overflow-hidden rounded-2xl border border-border bg-[#101c19]">
          <div ref={mountRef} className="absolute inset-0" />
          {(loading || joining) && !ended && !joinError ? (
            <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex items-center justify-center gap-2 rounded-lg bg-[#101c19]/90 px-3 py-2 text-center text-xs text-white shadow-sm">
              <LoaderCircle className="animate-spin" size={15} />
              <span>{joining ? "Connecting to the secure audio room…" : "Preparing secure audio room…"}</span>
            </div>
          ) : null}
          {joinError && !ended ? (
            <div className="absolute inset-0 z-10 grid content-center justify-items-center gap-3 bg-[#101c19] px-6 text-center text-white">
              <PhoneOff size={30} />
              <h2 className="text-xl font-semibold">Could not connect to the audio call</h2>
              <p className="max-w-md break-words text-sm text-white/75">{joinError}</p>
              <button type="button" onClick={() => window.location.reload()} className="rounded-full bg-white px-5 py-2 text-sm font-semibold text-[#101c19]">Retry connection</button>
            </div>
          ) : null}
          {ended ? (
            <div className="absolute inset-0 grid content-center justify-items-center gap-3 bg-[#101c19] text-white">
              <PhoneOff size={30} /><h2 className="text-xl font-semibold">You have left the call</h2>
              <button type="button" onClick={() => router.push("/dashboard/appointments")} className="rounded-full bg-white px-5 py-2 text-sm font-semibold text-[#101c19]">Return to appointments</button>
            </div>
          ) : null}
        </div>
        <aside className="grid content-start gap-4 rounded-2xl border border-border p-4">
          <div><h2 className="font-semibold">Invite a member</h2><p className="mt-1 text-xs leading-relaxed text-muted">Invited members must accept and receive staff approval before joining. Each member is billed separately while connected.</p></div>
          <form onSubmit={(event) => void invite(event)} className="grid gap-2">
            <label htmlFor="call-invite-username" className="text-xs font-medium text-muted">Member username</label>
            <input id="call-invite-username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="@username" className="min-w-0 rounded-xl border border-border bg-bg px-3 py-2.5 text-sm" />
            <button type="submit" disabled={inviting || !username.trim()} className="inline-flex items-center justify-center gap-2 rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-fg disabled:opacity-50"><UserPlus size={15} />{inviting ? "Sending…" : "Send invitation"}</button>
          </form>
          {isOwner ? <StaffCallControls callId={params.callId} /> : null}
          <div className="border-t border-border pt-3"><p className="text-xs leading-relaxed text-muted">Leaving ends billing for your own connection. Other participants remain connected.</p></div>
          {isOwner ? <button type="button" onClick={() => void endForEveryone()} className="inline-flex items-center justify-center gap-2 rounded-full border border-danger/40 px-4 py-2.5 text-sm font-semibold text-danger"><PhoneOff size={15} />End call for everyone</button> : null}
          <button type="button" onClick={() => void callRef.current?.leave()} className="inline-flex items-center justify-center gap-2 rounded-full border border-border px-4 py-2.5 text-sm font-semibold"><Phone size={15} />Leave call</button>
        </aside>
      </section>
    </main>
  );
}
