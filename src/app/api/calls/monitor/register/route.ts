import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
export const runtime = "nodejs";
export async function POST() {
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Authentication unavailable." }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const { data: allowed, error: permissionError } = await supabase.rpc("sh_admin_can", { p_perm: "calls.manage" });
  if (permissionError || !allowed) return NextResponse.json({ error: "You need Calls management permission." }, { status: 403 });
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "Background monitor secret is not configured on this deployment." }, { status: 503 });
  const { error } = await supabase.rpc("sh_admin_save_call_cron_secret", { p_secret: secret });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true, message: "Background call settlement and browser push dispatch are connected. Daily webhooks are optional." });
}
