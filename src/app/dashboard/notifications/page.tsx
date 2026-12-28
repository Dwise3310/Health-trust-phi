"use client";

import { Bell, CheckCheck, MailOpen } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/ui";
import { useToast } from "@/components/toast";
import { createClient } from "@/lib/supabase/client";

type Notice = {
  id: number;
  title: string;
  body: string;
  event_key: string | null;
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
      .select("id,title,body,event_key,read_at,created_at")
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
        Updates about your wallet, membership, bookings, pharmacy orders and requests.
      </PageHeader>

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
                  <h2 className="font-semibold">{item.title}</h2>
                  {!item.read_at ? <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">New</span> : null}
                </div>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-muted">{item.body}</p>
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
