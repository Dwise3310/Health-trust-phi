import { randomBytes, randomUUID } from "node:crypto";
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
  const apiKey = process.env.DAILY_API_KEY;
  const cronSecret = process.env.CRON_SECRET;
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (!apiKey || !cronSecret || !baseUrl) return NextResponse.json({ error: "Daily API, cron secret or public site URL is not configured." }, { status: 503 });
  const { error: cronError } = await supabase.rpc("sh_admin_save_call_cron_secret", { p_secret: cronSecret });
  if (cronError) return NextResponse.json({ error: cronError.message }, { status: 500 });
  const secret = randomBytes(32).toString("base64");
  const { error: secretError } = await supabase.rpc("sh_admin_save_call_webhook", { p_secret: secret, p_webhook_id: "pending-" + randomUUID() });
  if (secretError) return NextResponse.json({ error: secretError.message }, { status: 500 });
  const site = baseUrl.startsWith("http") ? baseUrl : "https://" + baseUrl;
  const response = await fetch("https://api.daily.co/v1/webhooks", {
    method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      url: site.replace(/\/$/, "") + "/api/calls/webhook", hmac: secret,
      retryType: "exponential", eventTypes: ["participant.joined", "participant.left"],
    }), cache: "no-store",
  });
  const webhook = await response.json() as { uuid?: string; error?: string; info?: string; state?: string };
  if (!response.ok || !webhook.uuid) return NextResponse.json({
    error: webhook.info || webhook.error || "Daily could not register its webhook. The minute-by-minute billing monitor is connected.",
    billingMonitor: "connected",
  }, { status: 502 });
  const { error: saveError } = await supabase.rpc("sh_admin_save_call_webhook", { p_secret: secret, p_webhook_id: webhook.uuid });
  if (saveError) {
    await fetch(`https://api.daily.co/v1/webhooks/${encodeURIComponent(webhook.uuid)}`, {
      method: "DELETE", headers: { Authorization: `Bearer ${apiKey}` }, cache: "no-store",
    }).catch(() => undefined);
    return NextResponse.json({ error: saveError.message }, { status: 500 });
  }
  return NextResponse.json({ success: true, state: webhook.state || "ACTIVE", webhookId: webhook.uuid, billingMonitor: "connected" });
}
