"use client";

import { Copy, Share2 } from "lucide-react";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/ui";
import { useToast } from "@/components/toast";
import { REFERRAL_PERCENT, TIERS, type TierId } from "@/lib/constants";
import { formatHealth, formatWhen } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";

const ORDER: TierId[] = ["base", "plus", "prime"];

type Person = {
  referred_id: string;
  created_at: string;
  name: string;
  plan: string;
};

type Cashback = { amount: number; note: string | null; created_at: string };

function rateLine(you: TierId | null) {
  if (!you) {
    return "Rates follow your plan. Once you hold a plan you earn a percent of what they pay, up to 15 percent Prime to Prime.";
  }
  const r = REFERRAL_PERCENT[you];
  return `As ${TIERS[you].short} you earn ${r.base}% when they buy Base, ${r.plus}% Plus, and ${r.prime}% Prime.`;
}

export default function ReferralDashPage() {
  const { toast } = useToast();
  const [code, setCode] = useState("");
  const [people, setPeople] = useState<Person[]>([]);
  const [cashback, setCashback] = useState<Cashback[]>([]);
  const [tier, setTier] = useState<TierId | null>(null);

  useEffect(() => {
    const supabase = createClient();
    if (!supabase) return;
    let alive = true;
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return;
      const uid = data.user.id;
      const { data: row, error } = await supabase
        .from("profiles")
        .select("referral_code")
        .eq("id", uid)
        .maybeSingle();
      if (!alive) return;
      if (error) {
        toast(error.message);
        return;
      }
      if (row?.referral_code) setCode(row.referral_code);

      const { data: sub } = await supabase
        .from("subscriptions")
        .select("tier")
        .eq("user_id", uid)
        .eq("active", true)
        .gt("expires_at", new Date().toISOString())
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (sub?.tier && (sub.tier === "base" || sub.tier === "plus" || sub.tier === "prime")) {
        setTier(sub.tier);
      }

      const { data: cashbackRows, error: cashbackError } = await supabase
        .from("wallet_tx")
        .select("amount, note, created_at")
        .eq("user_id", uid)
        .eq("kind", "referral_cashback")
        .order("created_at", { ascending: false });
      if (cashbackError) toast(cashbackError.message);
      if (!cashbackError) {
        setCashback((cashbackRows || []).map((row) => ({
          amount: Number(row.amount || 0),
          note: row.note,
          created_at: row.created_at,
        })));
      }

      const { data: referralMembers, error: referralMembersError } =
        await supabase.rpc("sh_referral_members");
      if (referralMembersError) {
        toast(referralMembersError.message);
      } else if (alive) {
        setPeople((referralMembers || []) as Person[]);
      }
    });
    return () => {
      alive = false;
    };
  }, [toast]);

  const referralLink = typeof window !== "undefined" && code
    ? `${window.location.origin}/login?ref=${encodeURIComponent(code)}`
    : "";

  async function copy() {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      toast("Referral code copied");
    } catch {
      toast(code);
    }
  }

  async function copyLink() {
    if (!referralLink) return;
    try {
      await navigator.clipboard.writeText(referralLink);
      toast("Referral link copied");
    } catch {
      toast(referralLink);
    }
  }

  async function shareLink() {
    if (!referralLink) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: "Join Sure Health",
          text: "Join Sure Health using my referral link.",
          url: referralLink,
        });
      } catch (error) {
        if (error instanceof Error && error.name !== "AbortError") await copyLink();
      }
    } else {
      await copyLink();
    }
  }

  return (
    <main className="grid gap-8">
      <PageHeader eyebrow="Account" title="Referrals">
        {rateLine(tier)} Cashback lands in Health when they buy a plan.
      </PageHeader>

      <section className="grid gap-2">
        <p className="text-sm text-muted">Your code</p>
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-mono text-2xl tracking-wide break-all">
            {code || "Preparing your code"}
          </p>
          <button type="button" className="copy-btn" onClick={copy} aria-label="Copy referral code">
            <Copy className="size-3.5" />
          </button>
        </div>
      </section>

      <section className="grid gap-3 border-t border-border pt-8">
        <div className="grid gap-1">
          <h2 className="text-lg font-semibold">Your referral link</h2>
          <p className="text-sm text-muted">Share this link. It opens account creation with your referral code already filled in.</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="min-w-0 flex-1 rounded-xl border border-border px-3 py-3">
            <p className="break-all text-sm">{referralLink || "Preparing your referral link…"}</p>
          </div>
          <button type="button" className="copy-btn inline-flex items-center justify-center gap-2 px-4 py-3" onClick={copyLink} disabled={!referralLink}>
            <Copy className="size-4" /> Copy link
          </button>
          <button type="button" className="copy-btn inline-flex items-center justify-center gap-2 px-4 py-3" onClick={shareLink} disabled={!referralLink}>
            <Share2 className="size-4" /> Share
          </button>
        </div>
      </section>

      <section className="grid gap-3 border-t border-border pt-8">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg">Referral cashback</h2>
          <p className="font-semibold tabular-nums">{formatHealth(cashback.reduce((sum, row) => sum + row.amount, 0))}</p>
        </div>
        <p className="text-sm text-muted">Total cashback credited to your Health wallet. It is included in your wallet balance and can be withdrawn.</p>
        {cashback.length === 0 ? (
          <p className="text-sm text-muted">No referral cashback has been credited yet.</p>
        ) : (
          <ul className="rows">
            {cashback.slice(0, 5).map((row, index) => (
              <li key={`${row.created_at}-${index}`}>
                <p className="text-sm font-semibold">+{formatHealth(row.amount)}</p>
                <p className="mt-1 text-xs text-muted">{row.note || "Referral cashback"} · {formatWhen(row.created_at)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="grid gap-3 border-t border-border pt-8">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg">People you brought</h2>
          <p className="text-sm text-muted">{people.length} referred</p>
        </div>
        {people.length === 0 ? (
          <p className="text-sm text-muted">
            Nobody has used your code yet. They enter it when they create an account.
          </p>
        ) : (
          <ul className="rows">
            {people.map((p) => (
              <li key={p.referred_id}>
                <p className="font-semibold">{p.name}</p>
                <p className="mt-1 text-sm text-muted">
                  Joined {formatWhen(p.created_at)} · {p.plan}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <details className="border-t border-border pt-8">
        <summary className="cursor-pointer text-sm font-semibold text-primary">
          Full cashback table
        </summary>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[480px] text-left text-sm">
            <thead>
              <tr>
                <th className="py-3 pr-4">You / they buy</th>
                {ORDER.map((id) => (
                  <th key={id} className="py-3 pr-4">
                    {TIERS[id].short}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ORDER.map((you) => (
                <tr key={you} className="border-t border-border">
                  <td className="py-3 pr-4">{TIERS[you].short}</td>
                  {ORDER.map((they) => (
                    <td key={they} className="py-3 pr-4 tabular-nums">
                      {REFERRAL_PERCENT[you][they]}%
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </main>
  );
}
