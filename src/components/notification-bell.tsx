"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export function NotificationBell() {
  const [unread, setUnread] = useState(0);

  const refresh = useCallback(async () => {
    const supabase = createClient();
    if (!supabase) return;
    const { data } = await supabase.auth.getUser();
    if (!data.user) {
      setUnread(0);
      return;
    }
    const { count, error } = await supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", data.user.id)
      .is("read_at", null);
    if (!error) setUnread(count || 0);
  }, []);

  useEffect(() => {
    const supabase = createClient();
    if (!supabase) return;

    let active = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    void refresh();
    void supabase.auth.getUser().then(({ data }) => {
      const userId = data.user?.id;
      if (!active || !userId) return;

      channel = supabase
        .channel(`member-notifications:${userId}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "notifications",
            filter: `user_id=eq.${userId}`,
          },
          () => void refresh(),
        )
        .subscribe();
    });

    // Keep a low-frequency fallback in case the realtime connection drops.
    const timer = window.setInterval(() => void refresh(), 60_000);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);

    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [refresh]);

  return (
    <Link
      href="/dashboard/notifications"
      className="relative grid size-10 shrink-0 place-items-center rounded-full border border-border bg-bg transition-colors hover:bg-card"
      aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
      title="Notifications"
    >
      <Bell className="size-4" aria-hidden />
      {unread > 0 ? (
        <span className="absolute -right-1 -top-1 grid min-h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-5 text-primary-fg">
          {unread > 99 ? "99+" : unread}
        </span>
      ) : null}
    </Link>
  );
}
