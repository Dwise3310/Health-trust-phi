import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
export const runtime = "nodejs";
function dailyHeaders() {
  const key = process.env.DAILY_API_KEY;
  if (!key) throw new Error("Daily calling is not configured on this deployment.");
  return { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}
export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Authentication is unavailable." }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  let body: { appointmentId?: number };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request body." }, { status: 400 }); }
  if (!Number.isSafeInteger(body.appointmentId) || Number(body.appointmentId) <= 0) return NextResponse.json({ error: "Choose a valid audio appointment." }, { status: 400 });
  const { data: authorization, error: authError } = await supabase.rpc("sh_call_staff_can_start", { p_appointment_id: body.appointmentId });
  if (authError) return NextResponse.json({ error: authError.message }, { status: 403 });
  const callId = String(authorization?.call_id || "");
  if (!callId) return NextResponse.json({ error: "Call authorization failed." }, { status: 500 });
  try {
    let roomName = (authorization?.daily_room_name as string | null) || null;
    let roomUrl = (authorization?.daily_room_url as string | null) || null;
    if (!roomName || !roomUrl) {
      roomName = "sure-health-" + callId.replace(/-/g, "");
      const response = await fetch("https://api.daily.co/v1/rooms", {
        method: "POST", headers: dailyHeaders(),
        body: JSON.stringify({
          name: roomName, privacy: "private",
          properties: {
            exp: Math.floor(Date.now() / 1000) + 60 * 60 * 12,
            max_participants: Number(authorization.participant_limit) || 10,
            enable_chat: false, enable_screenshare: false,
            start_video_off: true, start_audio_off: false,
            permissions: { canSend: ["audio"] },
          },
        }), cache: "no-store",
      });
      const room = await response.json() as { name?: string; url?: string; error?: string; info?: string };
      if (!response.ok || !room.url || !room.name) throw new Error(room.info || room.error || "Daily could not create the audio room.");
      roomName = room.name; roomUrl = room.url;
      const { error: saveError } = await supabase.rpc("sh_call_set_daily_room", {
        p_call_id: callId, p_room_name: roomName, p_room_url: roomUrl,
      });
      if (saveError) {
        await fetch("https://api.daily.co/v1/rooms/" + encodeURIComponent(roomName), { method: "DELETE", headers: dailyHeaders() }).catch(() => undefined);
        throw new Error(saveError.message);
      }
    }
    return NextResponse.json({ callId, roomUrl, status: "ready" });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not start this call." }, { status: 502 });
  }
}
