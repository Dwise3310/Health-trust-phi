import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
export const runtime = "nodejs";
export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Authentication unavailable." }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  let body: { callId?: string; userId?: string };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  if (!body.callId || !body.userId) return NextResponse.json({ error: "Call and participant are required." }, { status: 400 });
  const { data, error } = await supabase.rpc("sh_call_staff_remove_and_get_session", { p_call_id: body.callId, p_user_id: body.userId });
  if (error) return NextResponse.json({ error: error.message }, { status: 403 });
  const key = process.env.DAILY_API_KEY;
  if (key && data?.room_name && data?.session_id) await fetch(`https://api.daily.co/v1/rooms/${encodeURIComponent(data.room_name)}/eject`, {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ids: [data.session_id] }), cache: "no-store",
  }).catch(() => undefined);
  return NextResponse.json({ success: true });
}
