import { NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { getSupabasePublicEnv } from "@/lib/supabase/env";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Eject = { room_name: string; session_id: string };
type Result = { success?: boolean; settled?: number; disconnected?: number; eject?: Eject[]; delete_rooms?: string[] };
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const dailyKey = process.env.DAILY_API_KEY;
  const env = getSupabasePublicEnv();
  if (!dailyKey || !env) return NextResponse.json({ error: "Call billing is not configured." }, { status: 503 });
  try {
    const presenceResponse = await fetch("https://api.daily.co/v1/presence", { headers: { Authorization: `Bearer ${dailyKey}` }, cache: "no-store" });
    if (!presenceResponse.ok) throw new Error("Daily presence could not be retrieved.");
    const presence = await presenceResponse.json();
    const supabase = createSupabaseClient(env.url, env.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await supabase.rpc("sh_call_cron_process", { p_secret: secret, p_presence: presence });
    if (error) throw new Error(error.message);
    const result = data as Result;
    for (const item of result.eject || []) {
      await fetch(`https://api.daily.co/v1/rooms/${encodeURIComponent(item.room_name)}/eject`, {
        method: "POST", headers: { Authorization: `Bearer ${dailyKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [item.session_id] }), cache: "no-store",
      }).catch(() => undefined);
    }
    for (const room of result.delete_rooms || []) {
      await fetch(`https://api.daily.co/v1/rooms/${encodeURIComponent(room)}`, {
        method: "DELETE", headers: { Authorization: `Bearer ${dailyKey}` }, cache: "no-store",
      }).catch(() => undefined);
    }
    // Dispatch due browser pushes from the same trusted one-minute server
    // heartbeat used for call settlement. This keeps delivery independent of
    // an open browser tab and avoids relying on a Vercel Hobby cron schedule.
    let pushDispatch: unknown = { skipped: true };
    try {
      const pushResponse = await fetch(`https://qsjzwyxcrwjfiesnoqgw.supabase.co/functions/v1/dispatch-browser-push`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-cron-secret": secret },
        body: "{}",
        cache: "no-store",
      });
      pushDispatch = { ok: pushResponse.ok, status: pushResponse.status };
    } catch {
      pushDispatch = { ok: false, error: "Push dispatcher could not be reached." };
    }
    return NextResponse.json({ ...result, push_dispatch: pushDispatch });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Settlement failed." }, { status: 500 });
  }
}
