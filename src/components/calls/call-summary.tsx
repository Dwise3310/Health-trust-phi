"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle2, Clock3, FileText, ShieldCheck, Wallet } from "lucide-react";

type Person = { name: string; role: string; status: string; funding_source: string; duration_seconds: number; health_spent: number; quota_spent: number };
type Summary = { call_id: string; status: string; started_at: string | null; ended_at: string | null; end_reason: string | null; participants: Person[] };
const duration = (value: number) => { const n=Math.max(0,Math.floor(value||0)); return [Math.floor(n/3600),Math.floor(n%3600/60),n%60].map(v=>String(v).padStart(2,"0")).join(":"); };
export function CallSummary() {
  const params=useParams<{callId:string}>(); const router=useRouter();
  const [data,setData]=useState<Summary|null>(null); const [error,setError]=useState("");
  useEffect(()=>{let active=true; void fetch("/api/calls/summary",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({callId:params.callId}),cache:"no-store"}).then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d.error||"Summary unavailable.");if(active)setData(d as Summary);}).catch(e=>{if(active)setError(e instanceof Error?e.message:"Summary unavailable.");});return()=>{active=false;};},[params.callId]);
  const me=data?.participants[0];
  return <main className="mx-auto grid min-h-[75vh] max-w-3xl content-start gap-5 px-4 py-8">
    <button type="button" onClick={()=>router.push("/dashboard/appointments")} className="inline-flex min-h-11 w-fit items-center gap-2 rounded-full border border-border px-4 text-sm"><ArrowLeft size={16}/>Appointments</button>
    <section className="overflow-hidden rounded-3xl border border-border bg-surface">
      <div className="bg-[#10251e] px-6 py-8 text-white sm:px-9">
        <div className="grid size-12 place-items-center rounded-2xl bg-emerald-300/15 text-emerald-200"><CheckCircle2 size={25}/></div>
        <p className="mt-5 text-xs font-semibold uppercase tracking-[0.2em] text-emerald-200">Sure Health · Consultation record</p>
        <h1 className="mt-2 text-3xl font-semibold">Call summary</h1>
        <p className="mt-2 text-sm text-white/65">Your audio consultation has ended. Here is the recorded session and billing summary.</p>
      </div>
      {error?<p className="p-6 text-sm text-danger">{error}</p>:!data?<div className="grid min-h-40 place-items-center text-sm text-muted">Loading call summary…</div>:<div className="grid gap-6 p-5 sm:p-8">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-border p-4"><p className="text-xs text-muted">Call duration</p><p className="mt-2 inline-flex items-center gap-2 text-2xl font-semibold tabular-nums"><Clock3 size={19}/>{duration(me?.duration_seconds||0)}</p></div>
          <div className="rounded-2xl border border-border p-4"><p className="text-xs text-muted">Funding source</p><p className="mt-2 inline-flex items-center gap-2 text-lg font-semibold"><Wallet size={18}/>{me?.funding_source==="care_quota"?"Care Quota":"Health wallet"}</p></div>
        </div>
        <div><h2 className="font-semibold">Your charges</h2><div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl bg-bg p-4"><p className="text-xs text-muted">Health spent</p><p className="mt-1 text-2xl font-semibold tabular-nums">{Number(me?.health_spent||0).toFixed(2)} <span className="text-sm font-medium text-muted">Health</span></p></div>
          <div className="rounded-2xl bg-bg p-4"><p className="text-xs text-muted">Care Quota spent</p><p className="mt-1 text-2xl font-semibold tabular-nums">{Number(me?.quota_spent||0).toFixed(3)} <span className="text-sm font-medium text-muted">points</span></p></div>
        </div></div>
        <div className="border-t border-border pt-4"><h2 className="inline-flex items-center gap-2 font-semibold"><FileText size={17}/>Session details</h2><dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2"><div><dt className="text-xs text-muted">Started</dt><dd>{data.started_at?new Date(data.started_at).toLocaleString():"Not recorded"}</dd></div><div><dt className="text-xs text-muted">Ended</dt><dd>{data.ended_at?new Date(data.ended_at).toLocaleString():"Not recorded"}</dd></div><div><dt className="text-xs text-muted">Session status</dt><dd className="capitalize">{data.status}</dd></div><div><dt className="text-xs text-muted">End reason</dt><dd>{data.end_reason||"Participant left"}</dd></div></dl></div>
        <p className="inline-flex items-start gap-2 rounded-xl bg-bg p-3 text-xs leading-relaxed text-muted"><ShieldCheck size={16} className="mt-0.5 shrink-0 text-primary"/>Only your own billing totals are shown here. Charges are based on verified connected time.</p>
        <button type="button" onClick={()=>router.push("/dashboard/appointments")} className="min-h-12 rounded-full bg-primary px-5 text-sm font-semibold text-primary-fg">Back to appointments</button>
      </div>}
    </section>
  </main>;
}
