import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
export const runtime = "nodejs";
export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Authentication unavailable." }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  let body: { inviteId?: string; approve?: boolean };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  if (!body.inviteId || typeof body.approve !== "boolean") return NextResponse.json({ error: "Invalid review action." }, { status: 400 });
  const { error } = await supabase.rpc("sh_call_staff_manage_invite", { p_invite_id: body.inviteId, p_approve: body.approve });
  if (error) return NextResponse.json({ error: error.message }, { status: 403 });
  return NextResponse.json({ success: true });
}
