import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
export const runtime = "nodejs";
export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Authentication unavailable." }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  let body: { callId?: string; confirmation?: string; challenge?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  if (!body.callId || !/^[0-9a-f-]{36}$/i.test(body.callId)) return NextResponse.json({ error: "Invalid call." }, { status: 400 });
  if (!body.challenge || !/^[A-Z2-9]{5}$/.test(body.challenge) || body.confirmation !== body.challenge) return NextResponse.json({ error: "End-call verification failed. Repeat the displayed characters." }, { status: 400 });
  const { data: roomName, error } = await supabase.rpc("sh_call_end_and_get_room", {
    p_call_id: body.callId, p_reason: "Staff ended the call",
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 403 });
  const key = process.env.DAILY_API_KEY;
  if (key && roomName) await fetch(`https://api.daily.co/v1/rooms/${encodeURIComponent(roomName)}`, {
    method: "DELETE", headers: { Authorization: `Bearer ${key}` }, cache: "no-store",
  }).catch(() => undefined);
  return NextResponse.json({ success: true });
}
