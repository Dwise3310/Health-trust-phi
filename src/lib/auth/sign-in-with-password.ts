import { createClient } from "@/lib/supabase/client";

type PasswordSignInResponse = {
  access_token?: string;
  refresh_token?: string;
  error?: string;
};

export async function signInWithPassword(email: string, password: string) {
  const response = await fetch("/api/auth/password", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    cache: "no-store",
    body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
  });

  const payload = (await response.json().catch(() => ({}))) as PasswordSignInResponse;
  if (!response.ok) {
    throw new Error(payload.error || (response.status === 429
      ? "Too many sign-in attempts. Wait a few minutes and try again."
      : "Email or password is incorrect."));
  }
  if (!payload.access_token || !payload.refresh_token) {
    throw new Error("Sign-in could not be completed. Try again.");
  }

  const supabase = createClient();
  if (!supabase) throw new Error("Supabase is not connected on this deploy.");
  const { error } = await supabase.auth.setSession({
    access_token: payload.access_token,
    refresh_token: payload.refresh_token,
  });
  if (error) throw new Error(error.message);
}
