import { NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { getSupabasePublicEnv } from "@/lib/supabase/env";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const raw = await request.text();
  const signature = request.headers.get("x-webhook-signature") || "";
  const timestamp = request.headers.get("x-webhook-timestamp") || "";
  if (!signature || !timestamp) return NextResponse.json({ error: "Missing Daily signature headers." }, { status: 401 });
  let event: unknown;
  try { event = JSON.parse(raw); } catch { return NextResponse.json({ error: "Invalid event body." }, { status: 400 }); }
  const env = getSupabasePublicEnv();
  if (!env) return NextResponse.json({ error: "Database connection is unavailable." }, { status: 503 });
  const supabase = createSupabaseClient(env.url, env.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await supabase.rpc("sh_call_receive_daily_webhook", {
    p_raw: JSON.stringify(event), p_timestamp: timestamp, p_signature: signature,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 401 });
  return NextResponse.json({ received: true, result: data });
}
