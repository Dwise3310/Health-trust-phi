"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { HeartbeatLoader } from "@/components/heartbeat-loader";
import { PasswordField } from "@/components/password-field";
import { ThemeToggle } from "@/components/theme-toggle";
import { useToast } from "@/components/toast";
import { AdminDesk } from "@/components/admin/admin-desk";
import type { AdminStatus } from "@/lib/admin";
import { HOSPITAL } from "@/lib/constants";
import { createClient } from "@/lib/supabase/client";
import { signInWithPassword } from "@/lib/auth/sign-in-with-password";

type Phase = "boot" | "login" | "check_email" | "accept_invite" | "password" | "enroll" | "code" | "desk" | "blocked" | "closed";

async function rpc<T>(name: string, args?: Record<string, unknown>) {
  const supabase = createClient();
  if (!supabase) throw new Error("Supabase is not connected on this deploy.");
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export function AdminApp() {
  const { toast } = useToast();
  const [phase, setPhase] = useState<Phase>("boot");
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [email, setEmail] = useState("");
  const [accessCode, setAccessCode] = useState("");
  const [existingPassword, setExistingPassword] = useState("");
  const [useExistingAccount, setUseExistingAccount] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [code, setCode] = useState("");
  const [secret, setSecret] = useState("");
  const [qr, setQr] = useState("");
  const [busy, setBusy] = useState(false);

  const applyStatus = useCallback(async (next: AdminStatus, enrolledSecret?: string) => {
    setStatus(next);
    if (!next.allowed) {
      setPhase("blocked");
      return;
    }
    if (next.schedule_open === false && !next.super) {
      await createClient()?.auth.signOut();
      setPhase("closed");
      return;
    }
    if (!next.totp_enabled) {
      setPhase("enroll");
      if (!enrolledSecret) {
        const enroll = await rpc<{ secret: string; otpauth: string }>("sh_admin_enroll_totp");
        setSecret(enroll.secret);
        setQr(await QRCode.toDataURL(enroll.otpauth, { margin: 1, width: 220 }));
      }
      return;
    }
    if (next.must_change_password) {
      setPhase("password");
      return;
    }
    if (!next.verified) {
      setPhase("code");
      return;
    }
    setPhase("desk");
  }, []);

  useEffect(() => {
    const supabase = createClient();
    if (!supabase) {
      setPhase("login");
      return;
    }
    supabase.auth.getSession().then(async ({ data }) => {
      if (!data.session) {
        setPhase("login");
        return;
      }
      try {
        setEmail(data.session.user.email || "");
        const next = await rpc<AdminStatus>("sh_admin_status");
        if (!next.allowed) { setPhase("accept_invite"); return; }
        await applyStatus(next);
      } catch (err) {
        toast(err instanceof Error ? err.message : "Could not open the desk");
        setPhase("login");
      }
    });
    // applyStatus closes over toast only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function redeemInvitationCode() {
    const result = await rpc<{ accepted: boolean; error?: string }>("sh_admin_accept_invite", {
      p_access_code: accessCode,
    });
    if (!result.accepted) throw new Error(result.error || "The invitation could not be accepted.");
  }

  async function acceptInvitation(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await redeemInvitationCode();
      const next = await rpc<AdminStatus>("sh_admin_status");
      await applyStatus(next);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not accept this staff invitation");
    } finally {
      setBusy(false);
    }
  }

  async function signIn(e: FormEvent) {
    e.preventDefault();
    const supabase = createClient();
    if (!supabase) {
      toast("Supabase is not connected on this deploy.");
      return;
    }
    setBusy(true);
    try {
      if (useExistingAccount) {
        await signInWithPassword(email, existingPassword);
        let next = await rpc<AdminStatus>("sh_admin_status");
        if (!next.allowed) {
          if (!accessCode.trim()) throw new Error("This email has a pending staff invitation. Enter its access code to accept it.");
          await rpc("sh_admin_accept_invite", { p_access_code: accessCode });
          next = await rpc<AdminStatus>("sh_admin_status");
        }
        await applyStatus(next);
      } else {
        const valid = await rpc<boolean>("sh_admin_check_staff_invite", {
          p_email: email.trim(),
          p_access_code: accessCode,
        });
        if (!valid) throw new Error("The email or invitation code is incorrect, expired or temporarily locked.");
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password: accessCode,
          options: { emailRedirectTo: window.location.origin + "/auth/callback?next=/admin" },
        });
        if (error) {
          if (/already|registered/i.test(error.message)) {
            throw new Error("This email already has an account. Choose “Existing account” and sign in with its current password, then enter the invitation code.");
          }
          throw new Error(error.message);
        }
        if (!data.session) {
          setPhase("check_email");
          toast("Confirm the email address, then return to /admin and use Existing account with the access code as the current password.");
          return;
        }
        await rpc("sh_admin_accept_invite", { p_access_code: accessCode });
        const next = await rpc<AdminStatus>("sh_admin_status");
        await applyStatus(next);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not open the staff desk");
    } finally {
      setBusy(false);
    }
  }

  async function finishTemporaryPassword(e: FormEvent) {
    e.preventDefault();
    if (newPassword.length < 10) {
      toast("Choose a password with at least 10 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast("The passwords do not match.");
      return;
    }
    const supabase = createClient();
    if (!supabase) {
      toast("Supabase is not connected on this deploy.");
      return;
    }

    setBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw new Error(error.message);
      await rpc("sh_admin_finish_password_change");
      setNewPassword("");
      setConfirmPassword("");
      const next = await rpc<AdminStatus>("sh_admin_status");
      await applyStatus(next);
      toast("Password updated. Verify your authenticator to continue.");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update the temporary password.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmTotp(enroll: boolean) {
    setBusy(true);
    try {
      const next = await rpc<AdminStatus & { message?: string }>(
        enroll ? "sh_admin_confirm_totp" : "sh_admin_verify_totp",
        { p_code: code },
      );
      setCode("");
      if (next.verified === false && next.message) {
        toast(next.message);
        return;
      }
      await applyStatus(next, secret);
      toast(enroll ? "Authenticator is on" : "Desk unlocked");
    } catch (err) {
      toast(err instanceof Error ? err.message : "That code is not right");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (phase !== "desk" || status?.super) return;
    const timer = window.setInterval(async () => {
      try {
        const next = await rpc<AdminStatus>("sh_admin_status");
        if (!next.allowed) {
          await rpc("sh_admin_lock").catch(() => undefined);
          await createClient()?.auth.signOut();
          setStatus(next);
          setPhase("blocked");
        } else if (next.schedule_open === false && !next.super) {
          await createClient()?.auth.signOut();
          setStatus(next);
          setPhase("closed");
        } else if (!next.verified || next.must_change_password || !next.totp_enabled) {
          await applyStatus(next);
        }
      } catch {
        // The database enforces schedule and permission restrictions even if the browser is offline.
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [phase, status?.super, applyStatus]);

  async function signOut() {
    const supabase = createClient();
    try {
      await rpc("sh_admin_lock");
    } catch {
      /* still leave */
    }
    await supabase?.auth.signOut();
    setStatus(null);
    setPhase("login");
    setCode("");
  }

  return (
    <div className="min-h-screen bg-bg text-fg">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <Link href="/" className="block">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Staff desk</p>
          <p className="text-sm font-semibold">{HOSPITAL.program}</p>
        </Link>
        <ThemeToggle />
      </header>

      {phase === "boot" ? (
        <div className="grid min-h-[60vh] place-items-center">
          <HeartbeatLoader label="Opening the staff desk" />
        </div>
      ) : null}

      {phase === "closed" ? (
        <main className="mx-auto max-w-md px-4 py-16">
          <h1 className="text-3xl">The staff desk is closed</h1>
          <p className="mt-3 text-sm text-muted">Staff access is restricted to the configured working hours. Your session has been signed out. Contact the super admin if the schedule needs to be changed.</p>
          <button type="button" className="mt-6 text-sm font-semibold text-primary" onClick={() => setPhase("login")}>Return to staff sign in</button>
        </main>
      ) : null}

      {phase === "blocked" ? (
        <main className="mx-auto max-w-md px-4 py-16">
          <h1 className="text-3xl">This door is for hospital staff</h1>
          <p className="mt-3 text-sm text-muted">
            {email || status?.email || "That account"} is not on the staff list. Members use the member desk.
          </p>
          <button type="button" className="mt-6 text-sm font-semibold text-primary" onClick={() => void signOut()}>
            Use a different account
          </button>
        </main>
      ) : null}

      {phase === "login" ? (
        <main className="mx-auto grid max-w-md gap-5 px-4 py-12">
          <div>
            <h1 className="text-3xl">Staff sign in</h1>
            <p className="mt-2 text-sm text-muted">Use the details issued by the super admin. New staff redeem their invitation code here; existing staff and the super admin use their current password.</p>
          </div>
          <div className="flex gap-2 border-b border-border pb-3">
            <button type="button" onClick={() => setUseExistingAccount(false)} className={"border-b-2 px-2 pb-2 text-sm font-semibold " + (!useExistingAccount ? "border-primary text-fg" : "border-transparent text-muted")}>First-time staff</button>
            <button type="button" onClick={() => setUseExistingAccount(true)} className={"border-b-2 px-2 pb-2 text-sm font-semibold " + (useExistingAccount ? "border-primary text-fg" : "border-transparent text-muted")}>Existing account</button>
          </div>
          <form className="grid gap-3" onSubmit={signIn}>
            <label className="grid gap-1.5 text-sm">Email
              <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" className="rounded-xl border border-border bg-bg px-3 py-3" />
            </label>
            {useExistingAccount ? (
              <>
                <PasswordField id="admin-existing-password" label="Current password" value={existingPassword} onChange={setExistingPassword} autoComplete="current-password" />
                <PasswordField id="admin-invite-code" label="Invitation access code (if invited)" value={accessCode} onChange={setAccessCode} autoComplete="off" minLength={12} required={false} />
                <p className="text-xs text-muted">Super admin and already-active staff can leave the invitation code blank. Newly invited existing members must enter the code they received.</p>
              </>
            ) : (
              <>
                <PasswordField id="admin-first-access-code" label="One-time invitation access code" value={accessCode} onChange={setAccessCode} autoComplete="off" minLength={12} />
                <p className="text-xs text-muted">This option is for a new staff account. If this email already has a Sure Health account, choose Existing account.</p>
              </>
            )}
            <button type="submit" disabled={busy || !email.includes("@") || (useExistingAccount ? !existingPassword : accessCode.length < 12)} className="btn-press rounded-full bg-primary px-4 py-3 text-sm font-semibold text-primary-fg disabled:opacity-50">
              {busy ? "Verifying access" : useExistingAccount ? "Sign in and continue" : "Verify invitation"}
            </button>
          </form>
        </main>
      ) : null}

      {phase === "check_email" ? (
        <main className="mx-auto grid max-w-md gap-4 px-4 py-12">
          <h1 className="text-3xl">Verify your email</h1>
          <p className="text-sm leading-relaxed text-muted">A confirmation message has been sent to {email}. Open it to verify the address. You will return to /admin to enter the one-time invitation code and finish activation.</p>
          <button type="button" className="text-sm font-semibold text-primary" onClick={() => setPhase("login")}>Back to staff sign in</button>
        </main>
      ) : null}

      {phase === "accept_invite" ? (
        <main className="mx-auto grid max-w-md gap-5 px-4 py-12">
          <div><h1 className="text-3xl">Finish staff invitation</h1><p className="mt-2 text-sm text-muted">Signed in as {email}. Enter the one-time code issued by the super admin to activate your assigned role.</p></div>
          <form className="grid gap-3" onSubmit={acceptInvitation}>
            <PasswordField id="admin-accept-invite-code" label="One-time invitation code" value={accessCode} onChange={setAccessCode} autoComplete="off" minLength={12} />
            <button type="submit" disabled={busy || accessCode.length < 12} className="rounded-full bg-primary px-4 py-3 text-sm font-semibold text-primary-fg disabled:opacity-50">{busy ? "Verifying invitation" : "Verify code and continue"}</button>
          </form>
          <button type="button" className="w-fit text-sm font-semibold text-muted" onClick={() => void createClient()?.auth.signOut().then(() => setPhase("login"))}>Not you? Sign out</button>
        </main>
      ) : null}

      {phase === "password" ? (
        <main className="mx-auto grid max-w-md gap-4 px-4 py-12">
          <h1 className="text-3xl">Create your own password</h1>
          <p className="text-sm text-muted">
            This account was issued a temporary access code. Replace it with a private password before opening the staff desk.
          </p>
          <form className="grid gap-3" onSubmit={(event) => void finishTemporaryPassword(event)}>
            <PasswordField
              id="staff-new-password"
              label="New password"
              value={newPassword}
              onChange={setNewPassword}
              autoComplete="new-password"
            />
            <PasswordField
              id="staff-confirm-password"
              label="Confirm new password"
              value={confirmPassword}
              onChange={setConfirmPassword}
              autoComplete="new-password"
            />
            <button
              type="submit"
              disabled={busy || newPassword.length < 10 || newPassword !== confirmPassword}
              className="btn-press rounded-full bg-primary px-4 py-3 text-sm font-semibold text-primary-fg disabled:opacity-50"
            >
              {busy ? "Updating" : "Save password"}
            </button>
          </form>
          <button type="button" className="text-sm text-muted" onClick={() => void signOut()}>
            Sign out
          </button>
        </main>
      ) : null}

      {phase === "enroll" ? (
        <main className="mx-auto grid max-w-md gap-4 px-4 py-12">
          <h1 className="text-3xl">Turn on the authenticator</h1>
          <p className="text-sm text-muted">
            Scan this with Google Authenticator, Authy, or 1Password. Then enter the 6 digit code. You will need it every time you sign in.
          </p>
          {qr ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={qr} alt="Authenticator QR code" className="w-48 rounded-lg bg-white p-2" />
          ) : (
            <HeartbeatLoader label="Preparing the code" />
          )}
          <p className="break-all font-mono text-sm">{secret}</p>
          <p className="text-xs text-muted">If the camera will not scan, type that key in by hand.</p>
          <label className="grid gap-1.5 text-sm">
            6 digit code
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="rounded-xl border border-border bg-bg px-3 py-2.5 font-mono tracking-[0.3em]"
            />
          </label>
          <button
            type="button"
            disabled={busy || code.length < 6}
            className="btn-press rounded-full bg-primary px-4 py-3 text-sm font-semibold text-primary-fg"
            onClick={() => void confirmTotp(true)}
          >
            {busy ? "Checking" : "Turn on and enter"}
          </button>
        </main>
      ) : null}

      {phase === "code" ? (
        <main className="mx-auto grid max-w-md gap-4 px-4 py-12">
          <h1 className="text-3xl">Authenticator code</h1>
          <p className="text-sm text-muted">
            Enter the current 6 digit code for {status?.email}. The desk stays open for 12 hours, then asks again.
          </p>
          <label className="grid gap-1.5 text-sm">
            6 digit code
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="rounded-xl border border-border bg-bg px-3 py-2.5 font-mono tracking-[0.3em]"
            />
          </label>
          <button
            type="button"
            disabled={busy || code.length < 6}
            className="btn-press rounded-full bg-primary px-4 py-3 text-sm font-semibold text-primary-fg"
            onClick={() => void confirmTotp(false)}
          >
            {busy ? "Checking" : "Unlock desk"}
          </button>
          <button type="button" className="text-sm text-muted" onClick={() => void signOut()}>
            Sign out
          </button>
        </main>
      ) : null}

      {phase === "desk" && status ? <AdminDesk status={status} onSignOut={() => void signOut()} /> : null}
    </div>
  );
}
