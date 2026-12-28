"use client";

import { FormEvent, useEffect, useState } from "react";
import { ActionButton } from "@/components/action-button";
import { NavLink } from "@/components/nav-link";
import { PageHeader } from "@/components/ui";
import { useToast } from "@/components/toast";
import { createClient } from "@/lib/supabase/client";

const TOPICS = [
  "Membership and Care Quota",
  "Wallet and payments",
  "Appointments and calls",
  "Pharmacy orders",
  "Family Care Quota codes",
  "Privacy and account data",
  "Other",
];

export default function SupportPage() {
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [topic, setTopic] = useState(TOPICS[0]);
  const [message, setMessage] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    if (!supabase) return;
    const client = supabase;
    let alive = true;

    async function loadMember() {
      const { data: auth } = await client.auth.getUser();
      if (!auth.user || !alive) return;
      setEmail(auth.user.email || "");
      const { data: profile } = await client
        .from("profiles")
        .select("full_name")
        .eq("id", auth.user.id)
        .maybeSingle();
      if (alive) setName(profile?.full_name || auth.user.user_metadata?.full_name || "");
    }

    void loadMember();
    return () => {
      alive = false;
    };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const supabase = createClient();
    if (!supabase) {
      toast("Support is unavailable right now. Try again shortly.");
      return;
    }
    const { data: auth, error: authError } = await supabase.auth.getUser();
    if (authError || !auth.user) {
      toast("Sign in again before sending a support message.");
      return;
    }
    if (!consent) {
      toast("Confirm that Sure Health may use this message to reply.");
      return;
    }
    if (!message.trim()) {
      toast("Write a message before sending.");
      return;
    }

    setBusy(true);
    const { error } = await supabase.from("enquiries").insert({
      name: (name.trim() || "Sure Health member").slice(0, 100),
      email: auth.user.email,
      message: `[${topic}]\n${message.trim().slice(0, 3800)}`,
      user_id: auth.user.id,
    });
    setBusy(false);

    if (error) {
      toast(error.message);
      return;
    }
    setMessage("");
    setConsent(false);
    setSent(true);
  }

  return (
    <main className="grid max-w-3xl gap-6">
      <PageHeader eyebrow="Member support" title="Send a message">
        Send a private message to the Sure Health team about your account or services.
        The team’s reply will appear in your Notifications.
      </PageHeader>

      {sent ? (
        <section className="grid gap-3 border-y border-border py-6">
          <h2 className="text-lg font-semibold">Message sent</h2>
          <p className="text-sm leading-relaxed text-muted">
            Your message has reached the team. We’ll place the reply in your Notifications when the team responds.
          </p>
          <div className="flex flex-wrap gap-4">
            <NavLink href="/dashboard/notifications" className="text-sm font-semibold text-primary hover:underline">
              View notifications
            </NavLink>
            <button type="button" className="text-sm font-semibold text-primary hover:underline" onClick={() => setSent(false)}>
              Send another message
            </button>
          </div>
        </section>
      ) : (
        <form onSubmit={submit} className="grid max-w-2xl gap-4">
          <div className="grid gap-1.5 text-sm">
            <label htmlFor="support-name" className="font-medium">Name</label>
            <input id="support-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={100} className="rounded-lg border border-border bg-bg px-3 py-2.5" />
          </div>

          <div className="grid gap-1.5 text-sm">
            <label htmlFor="support-email" className="font-medium">Reply email</label>
            <input id="support-email" type="email" value={email} readOnly className="rounded-lg border border-border bg-bg px-3 py-2.5 opacity-75" />
          </div>

          <div className="grid gap-1.5 text-sm">
            <label htmlFor="support-topic" className="font-medium">What is this about?</label>
            <select id="support-topic" value={topic} onChange={(event) => setTopic(event.target.value)} className="rounded-lg border border-border bg-bg px-3 py-2.5">
              {TOPICS.map((item) => <option key={item}>{item}</option>)}
            </select>
          </div>

          <div className="grid gap-1.5 text-sm">
            <label htmlFor="support-message" className="font-medium">Message</label>
            <textarea id="support-message" required rows={6} maxLength={3800} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Tell us what happened and include an order or booking reference if it helps." className="rounded-lg border border-border bg-bg px-3 py-2.5" />
            <p className="text-xs text-muted">{message.length}/4,000 characters</p>
          </div>

          <label className="flex items-start gap-2 text-sm text-muted">
            <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} className="mt-1 size-4" />
            Sure Health may use this message and my account details to respond.
          </label>

          <div className="flex flex-wrap items-center gap-4">
            <ActionButton type="submit" variant="primary" disabled={busy || !message.trim() || !consent}>
              {busy ? "Sending message" : "Send message"}
            </ActionButton>
            <NavLink href="/dashboard/notifications" className="text-sm font-semibold text-primary hover:underline">
              Open notifications
            </NavLink>
          </div>
        </form>
      )}
    </main>
  );
}
