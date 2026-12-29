import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

type StartRequest = { appointmentId?: number };

function dailyHeaders() {
  const key = process.env.DAILY_API_KEY;
  if (!key) throw new Error("Daily calling is not configured on this deployment.");
  return { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}

async function createMeetingToken(roomName: string, userId: string, userName: string, owner: boolean) {
  const response = await fetch("https://api.daily.co/v1/meeting-tokens", {
    method: "POST",
    headers: dailyHeaders(),
    body: JSON.stringify({
      properties: {
        room_name: roomName,
        user_id: userId,
        user_name: userName.slice(0, 80),
        is_owner: owner,
        exp: Math.floor(Date.now() / 1000) + 60 * 60 * 8,
        eject_at_token_exp: true,
        start_video_off: true,
        start_audio_off: false,
        enable_screenshare: false,
        canAdmin: owner,
      },
    }),
    cache: "no-store",
  });
  const payload = (await response.json()) as { token?: string; error?: string; info?: string };
  if (!response.ok || !payload.token) {
    throw new Error(payload.info || payload.error || "Could not create a secure call token.");
  }
  return payload.token;
}

export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Authentication is unavailable." }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });

  let body: StartRequest;
  try { body = (await request.json()) as StartRequest; }
  catch { return NextResponse.json({ error: "Invalid request body." }, { status: 400 }); }
  if (!Number.isSafeInteger(body.appointmentId) || Number(body.appointmentId) <= 0) {
    return NextResponse.json({ error: "Choose a valid audio appointment." }, { status: 400 });
  }

  const { data: authorization, error: authError } = await supabase.rpc("sh_call_staff_can_start", {
    p_appointment_id: body.appointmentId,
  });
  if (authError) return NextResponse.json({ error: authError.message }, { status: 403 });

  const callId = String(authorization?.call_id || "");
  if (!callId) return NextResponse.json({ error: "Call authorization failed." }, { status: 500 });

  try {
    const { data: existing } = await supabase
      .from("audio_calls")
      .select("daily_room_name,daily_room_url,status")
      .eq("id", callId)
      .maybeSingle();

    let roomName = existing?.daily_room_name as string | null;
    let roomUrl = existing?.daily_room_url as string | null;
    if (!roomName || !roomUrl) {
      roomName = `sure-health-${callId.replace(/-/g, "")}`;
      const roomResponse = await fetch("https://api.daily.co/v1/rooms", {
        method: "POST",
        headers: dailyHeaders(),
        body: JSON.stringify({
          name: roomName,
          privacy: "private",
          properties: {
            exp: Math.floor(Date.now() / 1000) + 60 * 60 * 12,
            max_participants: Number(authorization.participant_limit) || 10,
            enable_chat: false,
            enable_screenshare: false,
            start_video_off: true,
            start_audio_off: false,
            eject_at_room_exp: true,
            lang: "en",
          },
        }),
        cache: "no-store",
      });
      const room = (await roomResponse.json()) as { name?: string; url?: string; error?: string; info?: string };
      if (!roomResponse.ok || !room.url || !room.name) {
        throw new Error(room.info || room.error || "Daily could not create the audio room.");
      }
      roomName = room.name;
      roomUrl = room.url;
      const { error: saveError } = await supabase.rpc("sh_call_set_daily_room", {
        p_call_id: callId,
        p_room_name: roomName,
        p_room_url: roomUrl,
      });
      if (saveError) throw new Error(saveError.message);
    }

    const { data: join, error: joinError } = await supabase.rpc("sh_call_join_authorize", { p_call_id: callId });
    if (joinError) throw new Error(joinError.message);
    const { data: profile } = await supabase.from("profiles").select("full_name,username").eq("id", auth.user.id).maybeSingle();
    const token = await createMeetingToken(roomName, auth.user.id, profile?.full_name || profile?.username || "Sure Health staff", true);
    return NextResponse.json({ callId, roomUrl, token, status: "ready" });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not start this call." },
      { status: 502 },
    );
  }
}
