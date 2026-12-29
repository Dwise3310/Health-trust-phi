"use client";

import { Bell, CheckCheck, MailOpen } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/ui";
import { useToast } from "@/components/toast";
import { createClient } from "@/lib/supabase/client";

type Notice = {
  id: number;
  title: string;
  body: string;
  event_key: string | null;
  related_id: string | null;
  read_at: string | null;
  created_at: string;
};

type Filter = "all" | "unread";

function formatNoticeDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function NotificationsPage() {
  const { toast } = useToast();
  const [userId, setUserId] = useState<string | null>(null);
  const [items, setItems] = useState<Notice[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [loading, setLoading] = useState(true);
  const [markingAll, setMarkingAll] = useState(false);
  const [markingId, setMarkingId] = useState<number | null>(null);

  const load = useCallback(async (uid: string) => {
    const supabase = createClient();
    if (!supabase) return;
    setLoading(true);
    const { data, error } = await supabase
      .from("notifications")
      .select("id,title,body,event_key,related_id,read_at,created_at")
      .eq("user_id", uid)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) toast(error.message);
    else setItems((data || []) as Notice[]);
    setLoading(false);
  }, [toast]);

  useEffect(() => {
    const supabase = createClient();
    if (!supabase) {
      setLoading(false);
      return;
    }
    let alive = true;
    supabase.auth.getUser().then(({ data }) => {
      if (!alive) return;
      if (!data.user) {
        setLoading(false);
        return;
      }
      setUserId(data.user.id);
      void load(data.user.id);
    });
    return () => {
      alive = false;
    };
  }, [load]);

  const unreadCount = useMemo(() => items.filter((item) => !item.read_at).length, [items]);
  const visible = filter === "unread" ? items.filter((item) => !item.read_at) : items;

  async function markRead(id: number) {
    if (!userId) return;
    const supabase = createClient();
    if (!supabase) return;
    setMarkingId(id);
    const readAt = new Date().toISOString();
    const { error } = await supabase
      .from("notifications")
      .update({ read_at: readAt })
      .eq("id", id)
      .eq("user_id", userId)
      .is("read_at", null);
    setMarkingId(null);
    if (error) {
      toast(error.message);
      return;
    }
    setItems((current) => current.map((item) => item.id === id
      ? { ...item, read_at: readAt }
      : item));
  }

  async function markAllRead() {
    if (!userId || unreadCount === 0) return;
    const supabase = createClient();
    if (!supabase) return;
    setMarkingAll(true);
    const now = new Date().toISOString();
    const { error } = await supabase
      .from("notifications")
      .update({ read_at: now })
      .eq("user_id", userId)
      .is("read_at", null);
    setMarkingAll(false);
    if (error) {
      toast(error.message);
      return;
    }
    setItems((current) => current.map((item) => item.read_at ? item : { ...item, read_at: now }));
  }

  return (
    <main className="grid gap-6">
      <PageHeader eyebrow="Account" title="Notifications">
        Important updates about your wallet, membership, bookings, pharmacy orders and account requests.
      </PageHeader>

      {userId ? <BrowserNotificationsControl userId={userId} toast={toast} /> : null}

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex items-center gap-2 text-sm text-muted">
          <Bell className="size-4" aria-hidden />
          {unreadCount ? `${unreadCount} unread` : "You are up to date"}
        </div>
        <button
          type="button"
          className="flex items-center gap-2 text-sm font-semibold text-primary disabled:opacity-50"
          disabled={markingAll || unreadCount === 0}
          onClick={() => void markAllRead()}
        >
          <CheckCheck className="size-4" aria-hidden />
          {markingAll ? "Updating" : "Mark all as read"}
        </button>
      </div>

      <div className="flex gap-4 text-sm">
        <button
          type="button"
          aria-pressed={filter === "all"}
          onClick={() => setFilter("all")}
          className={filter === "all" ? "border-b-2 border-primary pb-2 font-semibold" : "pb-2 text-muted"}
        >
          All
        </button>
        <button
          type="button"
          aria-pressed={filter === "unread"}
          onClick={() => setFilter("unread")}
          className={filter === "unread" ? "border-b-2 border-primary pb-2 font-semibold" : "pb-2 text-muted"}
        >
          Unread
        </button>
      </div>

      {loading ? (
        <div className="h-24 animate-pulse rounded-xl bg-card" aria-label="Loading notifications" />
      ) : visible.length === 0 ? (
        <section className="grid justify-items-center gap-2 border border-border px-5 py-12 text-center">
          <MailOpen className="size-8 text-muted" aria-hidden />
          <h2 className="font-semibold">{filter === "unread" ? "No unread notifications" : "No notifications yet"}</h2>
          <p className="max-w-md text-sm text-muted">
            Important updates will appear here when something changes on your Sure Health account.
          </p>
        </section>
      ) : (
        <ul className="grid">
          {visible.map((item) => (
            <li
              key={item.id}
              className={`grid gap-2 border-b border-border py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start ${item.read_at ? "" : "border-l-2 border-l-primary pl-3"}`}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold">{item.event_key === "audio_call.ended" && item.related_id ? <Link className="hover:text-primary" href={"/calls/" + item.related_id + "/summary"}>{item.title}</Link> : item.title}</h2>
                  {!item.read_at ? <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">New</span> : null}
                </div>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-muted">{item.body}</p>{item.event_key === "audio_call.ended" && item.related_id ? <Link className="mt-1 inline-block text-xs font-semibold text-primary" href={"/calls/" + item.related_id + "/summary"}>View call summary →</Link> : null}
                <p className="mt-2 text-xs text-muted">{formatNoticeDate(item.created_at)}</p>
              </div>
              {!item.read_at ? (
                <button
                  type="button"
                  disabled={markingId === item.id}
                  className="w-fit text-xs font-semibold text-primary disabled:opacity-50"
                  onClick={() => void markRead(item.id)}
                >
                  {markingId === item.id ? "Updating" : "Mark as read"}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}


type PushState = "checking" | "enabled" | "disabled" | "denied" | "unsupported";

function urlBase64ToUint8Array(value: string) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

function BrowserNotificationsControl({
  userId,
  toast,
}: {
  userId: string;
  toast: (message: string) => void;
}) {
  const [state, setState] = useState<PushState>("checking");
  const [busy, setBusy] = useState(false);

  const getRegistration = useCallback(async () => {
    if (!("serviceWorker" in navigator)) return null;
    return await navigator.serviceWorker.getRegistration("/sw.js");
  }, []);

  const checkStatus = useCallback(async () => {
    if (!("Notification" in window) || !("PushManager" in window) || !("serviceWorker" in navigator) || !window.isSecureContext) {
      setState("unsupported");
      return;
    }
    if (Notification.permission === "denied") {
      setState("denied");
      return;
    }
    if (Notification.permission !== "granted") {
      setState("disabled");
      return;
    }
    try {
      const registration = await getRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      setState(subscription ? "enabled" : "disabled");
    } catch {
      setState("disabled");
    }
  }, [getRegistration]);

  useEffect(() => {
    void checkStatus();
  }, [checkStatus]);

  async function enable() {
    if (busy) return;
    setBusy(true);
    try {
      if (!("Notification" in window) || !("PushManager" in window) || !("serviceWorker" in navigator) || !window.isSecureContext) {
        setState("unsupported");
        return;
      }

      // The browser permission prompt is intentionally triggered only by this click.
      const permission = Notification.permission === "granted"
        ? "granted"
        : await Notification.requestPermission();

      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "disabled");
        toast(permission === "denied"
          ? "Notifications are blocked. Allow them in your browser’s site settings."
          : "Browser notifications were not enabled.");
        return;
      }

      const supabase = createClient();
      if (!supabase) throw new Error("Supabase is not connected");

      const { data: publicKey, error: keyError } = await supabase.rpc("sh_get_push_public_key");
      if (keyError) throw new Error(keyError.message);
      if (typeof publicKey !== "string" || !publicKey) throw new Error("Browser notification service is not configured");

      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;

      const subscription = await registration.pushManager.getSubscription()
        || await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        });

      const subscriptionJson = subscription.toJSON();
      if (!subscriptionJson.endpoint) throw new Error("The browser did not return a push endpoint");

      const { error: saveError } = await supabase
        .from("push_subscriptions")
        .upsert({
          user_id: userId,
          endpoint: subscriptionJson.endpoint,
          subscription: subscriptionJson,
          user_agent: navigator.userAgent,
          updated_at: new Date().toISOString(),
        }, { onConflict: "endpoint" });

      if (saveError) throw new Error(saveError.message);
      await registration.showNotification("Browser notifications enabled", {
        body: "Sure Health can now send account updates, pre-call reminders and call-start alerts to this device.",
        tag: "sure-health-notifications-enabled",
        data: { url: "/dashboard/notifications" },
      });
      setState("enabled");
      toast("Browser notifications enabled on this device.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not enable browser notifications");
      await checkStatus();
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    if (busy) return;
    setBusy(true);
    try {
      const supabase = createClient();
      const registration = await getRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        const endpoint = subscription.endpoint;
        await subscription.unsubscribe();
        if (supabase) {
          const { error } = await supabase
            .from("push_subscriptions")
            .delete()
            .eq("user_id", userId)
            .eq("endpoint", endpoint);
          if (error) throw new Error(error.message);
        }
      }
      setState("disabled");
      toast("Browser notifications disabled on this device.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not disable browser notifications");
      await checkStatus();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <div className="min-w-0">
        <h2 className="font-semibold">Browser notifications</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Receive important Sure Health updates and an audio-call alert after 80% of the booking wait has elapsed, even when Chrome is closed. Enable this on every device you want notified.
        </p>
        {state === "denied" ? (
          <p className="mt-2 text-xs text-muted">Notifications are blocked by your browser. Open this site’s permissions in browser settings, allow notifications, then try again.</p>
        ) : null}
        {state === "unsupported" ? (
          <p className="mt-2 text-xs text-muted">This browser or device does not support web push here. Use a supported browser over HTTPS.</p>
        ) : null}
        {state === "enabled" ? (
          <p className="mt-2 text-xs font-medium text-primary">Enabled on this device.</p>
        ) : null}
      </div>
      {state === "enabled" ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void disable()}
          className="w-fit rounded-full border border-border px-4 py-2 text-sm font-semibold disabled:opacity-50"
        >
          {busy ? "Updating" : "Disable on this device"}
        </button>
      ) : (
        <button
          type="button"
          disabled={busy || state === "checking" || state === "unsupported"}
          onClick={() => void enable()}
          className="w-fit rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-fg disabled:opacity-50"
        >
          {busy ? "Enabling" : state === "checking" ? "Checking" : "Enable browser notifications"}
        </button>
      )}
    </section>
  );
}
