import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
export const runtime = "nodejs";
export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Authentication is unavailable." }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  let body: { callId?: string; fundingSource?: "health" | "care_quota" };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request body." }, { status: 400 }); }
  if (!body.callId || !/^[0-9a-f-]{36}$/i.test(body.callId)) return NextResponse.json({ error: "Choose a valid call." }, { status: 400 });
  const { data: access, error } = await supabase.rpc("sh_call_join_authorize_v2", { p_call_id: body.callId, p_funding_source: body.fundingSource || "health" });
  if (error) return NextResponse.json({ error: error.message }, { status: 403 });
  const key = process.env.DAILY_API_KEY;
  if (!key) return NextResponse.json({ error: "Daily calling is not configured on this deployment." }, { status: 503 });
  const { data: profile } = await supabase.from("profiles").select("full_name,username").eq("id", auth.user.id).maybeSingle();
  const response = await fetch("https://api.daily.co/v1/meeting-tokens", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      properties: {
        room_name: access.room_name, user_id: auth.user.id,
        user_name: (profile?.full_name || profile?.username || "Sure Health member").slice(0, 80),
        is_owner: Boolean(access.is_owner),
        exp: Math.floor(Date.now() / 1000) + 60 * 60 * 4,
        eject_at_token_exp: true, start_video_off: true, start_audio_off: false,
        enable_screenshare: false,
      },
    }), cache: "no-store",
  });
  const payload = await response.json() as { token?: string; error?: string; info?: string };
  if (!response.ok || !payload.token) return NextResponse.json({ error: payload.info || payload.error || "Could not create a secure call token." }, { status: 502 });
  return NextResponse.json({ callId: body.callId, roomUrl: access.room_url, token: payload.token, isOwner: Boolean(access.is_owner), fundingSource: access.funding_source, durationMin: access.duration_min, unlimited: access.unlimited, startedAt: access.started_at });
}
