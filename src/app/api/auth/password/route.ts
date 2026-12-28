import { NextResponse } from "next/server";
import { getSupabasePublicEnv } from "@/lib/supabase/env";

export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store, max-age=0" };

export async function POST(request: Request) {
  const requestOrigin = request.headers.get("origin");
  if (requestOrigin) {
    try {
      if (new URL(requestOrigin).host !== new URL(request.url).host) {
        return NextResponse.json({ error: "Request origin not allowed." }, { status: 403, headers: noStore });
      }
    } catch {
      return NextResponse.json({ error: "Request origin not allowed." }, { status: 403, headers: noStore });
    }
  }

  const env = getSupabasePublicEnv();
  if (!env) {
    return NextResponse.json({ error: "Authentication is temporarily unavailable." }, { status: 503, headers: noStore });
  }

  let body: { email?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid sign-in request." }, { status: 400, headers: noStore });
  }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !password || password.length > 256) {
    return NextResponse.json({ error: "Email or password is incorrect." }, { status: 401, headers: noStore });
  }

  try {
    const upstream = await fetch(`${env.url}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: {
        apikey: env.anonKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({ email, password }),
      cache: "no-store",
      redirect: "error",
    });

    if (!upstream.ok) {
      if (upstream.status === 429) {
        return NextResponse.json(
          { error: "Too many sign-in attempts. Wait a few minutes before trying again." },
          { status: 429, headers: { ...noStore, "retry-after": upstream.headers.get("retry-after") || "300" } },
        );
      }
      return NextResponse.json({ error: "Email or password is incorrect." }, { status: 401, headers: noStore });
    }

    const result = await upstream.json() as { access_token?: string; refresh_token?: string };
    if (!result.access_token || !result.refresh_token) {
      return NextResponse.json({ error: "Sign-in could not be completed." }, { status: 502, headers: noStore });
    }

    return NextResponse.json(
      { access_token: result.access_token, refresh_token: result.refresh_token },
      { status: 200, headers: noStore },
    );
  } catch {
    return NextResponse.json({ error: "Authentication service is temporarily unavailable." }, { status: 502, headers: noStore });
  }
}
