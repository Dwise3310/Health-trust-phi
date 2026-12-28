import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

type PushSubscriptionRow = {
  id: number;
  endpoint: string;
  subscription: Record<string, unknown>;
};

type OutboxRow = {
  id: number;
  user_id: string;
  event_key: string;
  related_id: string | null;
  title: string;
  body: string;
  data: Record<string, unknown>;
  scheduled_for: string;
  attempts: number;
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://health-trust-phi.vercel.app",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}") as Record<string, string>;
const serviceKey = secretKeys.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

if (!supabaseUrl || !serviceKey) {
  throw new Error("Supabase server credentials are not configured");
}

const supabase = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const suppliedSecret = request.headers.get("x-cron-secret") || "";
  if (suppliedSecret.length < 32) {
    return json({ error: "Unauthorized" }, 401);
  }

  const { data: config, error: configError } = await supabase
    .from("push_server_config")
    .select("vapid_public_key,vapid_private_key,cron_secret_hash")
    .eq("id", 1)
    .single();

  if (configError || !config) {
    return json({ error: "Push service is not configured" }, 503);
  }

  const suppliedHash = await sha256Hex(suppliedSecret);
  if (suppliedHash !== config.cron_secret_hash) {
    return json({ error: "Unauthorized" }, 401);
  }

  webpush.setVapidDetails(
    "https://health-trust-phi.vercel.app",
    config.vapid_public_key,
    config.vapid_private_key,
  );

  const now = new Date().toISOString();
  const { data: queue, error: queueError } = await supabase
    .from("push_outbox")
    .select("id,user_id,event_key,related_id,title,body,data,scheduled_for,attempts")
    .eq("status", "queued")
    .lte("scheduled_for", now)
    .order("scheduled_for", { ascending: true })
    .order("id", { ascending: true })
    .limit(50);

  if (queueError) {
    return json({ error: "Could not read the push queue" }, 500);
  }

  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const rawRow of (queue || []) as OutboxRow[]) {
    const { data: eventSettings } = await supabase
      .from("notification_event_settings")
      .select("browser_enabled,in_app_enabled")
      .eq("event_key", rawRow.event_key)
      .maybeSingle();

    if (!eventSettings?.browser_enabled) {
      await supabase.from("push_outbox")
        .update({ status: "skipped", last_error: "Browser channel is disabled for this event" })
        .eq("id", rawRow.id);
      skipped++;
      continue;
    }

    if (rawRow.event_key === "visit.call_reminder") {
      const appointmentId = Number(rawRow.related_id);
      const { data: appointment } = await supabase
        .from("appointments")
        .select("id,user_id,kind,status,scheduled_at")
        .eq("id", appointmentId)
        .eq("user_id", rawRow.user_id)
        .maybeSingle();

      const validStatus = appointment && ["scheduled", "confirmed"].includes(appointment.status);
      const futureCall = appointment && new Date(appointment.scheduled_at).getTime() > Date.now();
      if (!appointment || appointment.kind !== "audio" || !validStatus || !futureCall) {
        await supabase.from("push_outbox")
          .update({ status: "skipped", last_error: "The audio call is no longer active" })
          .eq("id", rawRow.id);
        skipped++;
        continue;
      }
    }

    if (eventSettings.in_app_enabled) {
      const { error: noticeError } = await supabase.from("notifications").upsert({
        user_id: rawRow.user_id,
        event_key: rawRow.event_key,
        related_id: rawRow.related_id,
        title: rawRow.title,
        body: rawRow.body,
      }, {
        onConflict: "user_id,event_key,related_id",
        ignoreDuplicates: true,
      });
      if (noticeError && noticeError.code !== "23505") {
        // Browser delivery is independent from the in-app inbox.
      }
    }

    const { data: devices, error: deviceError } = await supabase
      .from("push_subscriptions")
      .select("id,endpoint,subscription")
      .eq("user_id", rawRow.user_id);

    if (deviceError) {
      const attempts = rawRow.attempts + 1;
      await supabase.from("push_outbox").update({
        attempts,
        status: attempts >= 5 ? "failed" : "queued",
        last_error: "Could not read browser subscriptions",
      }).eq("id", rawRow.id);
      failed++;
      continue;
    }

    if (!devices || devices.length === 0) {
      await supabase.from("push_outbox")
        .update({ status: "skipped", last_error: "Member has not enabled browser notifications on a device" })
        .eq("id", rawRow.id);
      skipped++;
      continue;
    }

    const payload = JSON.stringify({
      title: rawRow.title,
      body: rawRow.body,
      url: typeof rawRow.data?.url === "string" ? rawRow.data.url : "/dashboard/notifications",
      tag: rawRow.event_key + ":" + (rawRow.related_id || rawRow.id),
    });

    let delivered = 0;
    let transientFailures = 0;
    const staleEndpoints: string[] = [];

    for (const device of devices as PushSubscriptionRow[]) {
      try {
        await webpush.sendNotification(device.subscription, payload, { TTL: 3600 });
        delivered++;
      } catch (error) {
        const statusCode = Number((error as { statusCode?: number })?.statusCode || 0);
        if (statusCode === 404 || statusCode === 410) {
          staleEndpoints.push(device.endpoint);
        } else {
          transientFailures++;
        }
      }
    }

    if (staleEndpoints.length > 0) {
      await supabase.from("push_subscriptions")
        .delete()
        .eq("user_id", rawRow.user_id)
        .in("endpoint", staleEndpoints);
    }

    if (delivered > 0) {
      await supabase.from("push_outbox").update({
        status: "sent",
        sent_at: new Date().toISOString(),
        attempts: rawRow.attempts + 1,
        last_error: transientFailures ? "Some device deliveries failed" : null,
      }).eq("id", rawRow.id);
      sent++;
      continue;
    }

    const attempts = rawRow.attempts + 1;
    const noActiveDevices = staleEndpoints.length === devices.length;
    await supabase.from("push_outbox").update({
      attempts,
      status: noActiveDevices ? "skipped" : attempts >= 5 ? "failed" : "queued",
      last_error: noActiveDevices
        ? "All saved browser subscriptions have expired"
        : "Push delivery failed and will be retried",
    }).eq("id", rawRow.id);
    if (noActiveDevices) skipped++;
    else failed++;
  }

  return json({ processed: (queue || []).length, sent, skipped, failed });
});
