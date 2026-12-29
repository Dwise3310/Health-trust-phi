import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
export const runtime = "nodejs";
export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Authentication unavailable." }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  let body: { callId?: string; fundingSource?: "health" | "care_quota" };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  if (!body.callId) return NextResponse.json({ error: "Call is required." }, { status: 400 });
  const { data: access, error: accessError } = await supabase.rpc("sh_call_join_authorize_v2", { p_call_id: body.callId, p_funding_source: body.fundingSource || "health" });
  if (accessError) return NextResponse.json({ error: accessError.message }, { status: 403 });
  const key = process.env.DAILY_API_KEY;
  if (!key) return NextResponse.json({ error: "Daily is not configured." }, { status: 503 });
  let live: { id?: string; userId?: string | null } | undefined;
  for (let attempt = 0; attempt < 4 && !live; attempt += 1) {
    const response = await fetch(`https://api.daily.co/v1/rooms/${encodeURIComponent(access.room_name)}/presence`, {
      headers: { Authorization: `Bearer ${key}` }, cache: "no-store",
    });
    if (!response.ok) return NextResponse.json({ error: "Could not verify your live call session." }, { status: 502 });
    const snapshot = await response.json() as { data?: Array<{ id?: string; userId?: string | null }> };
    live = (snapshot.data || []).find((person) => person.userId === auth.user.id && person.id);
    if (!live && attempt < 3) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!live?.id) return NextResponse.json({ error: "Daily has not confirmed that you are connected yet. Please retry joining." }, { status: 409 });
  const { error } = await supabase.rpc("sh_call_confirm_join", {
    p_call_id: body.callId, p_room_name: access.room_name, p_session_id: live.id,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}
