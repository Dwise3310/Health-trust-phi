import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
export const runtime = "nodejs";
export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Authentication unavailable." }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  let body: { callId?: string; username?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  if (!body.callId || !body.username?.trim() || !/^[0-9a-f-]{36}$/i.test(body.callId)) return NextResponse.json({ error: "Enter a valid member username." }, { status: 400 });
  const { data, error } = await supabase.rpc("sh_call_invite_member", { p_call_id: body.callId, p_username: body.username.trim().replace(/^@/, "") });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ success: true, invite: data });
}
