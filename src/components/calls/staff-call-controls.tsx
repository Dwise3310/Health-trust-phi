"use client";

import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/toast";

type Participant = {
  user_id: string; name: string; username: string | null; status: string; role: string;
  health_charged: number; quota_charged: number;
};
type Invite = { id: string; name: string; username: string | null; status: string; admin_approved: boolean; expires_at: string };
type Snapshot = { participants: Participant[]; invites: Invite[] };

export function StaffCallControls({ callId }: { callId: string }) {
  const { toast } = useToast();
  const [snapshot, setSnapshot] = useState<Snapshot>({ participants: [], invites: [] });
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    const response = await fetch("/api/calls/participants", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ callId }),
    });
    const data = await response.json();
    if (response.ok) setSnapshot({
      participants: Array.isArray(data.participants) ? data.participants : [],
      invites: Array.isArray(data.invites) ? data.invites : [],
    });
  }, [callId]);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 8000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function review(inviteId: string, approve: boolean) {
    setBusy(inviteId);
    try {
      const response = await fetch("/api/calls/manage-invite", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ inviteId, approve }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not review invitation.");
      toast(approve ? "Member approved." : "Invitation rejected.");
      await load();
    } catch (error) { toast(error instanceof Error ? error.message : "Could not review invitation."); }
    finally { setBusy(null); }
  }

  async function remove(userId: string) {
    setBusy(userId);
    try {
      const response = await fetch("/api/calls/remove", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callId, userId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not remove participant.");
      toast("Participant removed.");
      await load();
    } catch (error) { toast(error instanceof Error ? error.message : "Could not remove participant."); }
    finally { setBusy(null); }
  }

  return (
    <div className="grid gap-3 border-t border-border pt-3">
      <div><h3 className="text-sm font-semibold">Participant control</h3><p className="mt-1 text-xs text-muted">Review member requests and remove participants. Staff are not billed.</p></div>
      {snapshot.invites.length ? <div className="grid gap-2">
        <p className="text-xs font-semibold text-muted">Invitations awaiting review</p>
        {snapshot.invites.map((invite) => <div key={invite.id} className="grid gap-2 border-b border-border pb-2">
          <div className="text-sm"><span className="font-medium">{invite.name}</span><span className="ml-1 text-xs text-muted">@{invite.username || "member"}</span><p className="text-xs text-muted">{invite.status === "accepted" ? "Member accepted" : "Waiting for member response"} · {invite.admin_approved ? "Approved" : "Not approved"}</p></div>
          <div className="flex gap-2">
            <button type="button" disabled={busy === invite.id || invite.status !== "accepted"} onClick={() => void review(invite.id, true)} className="rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-fg disabled:opacity-40">Approve</button>
            <button type="button" disabled={busy === invite.id || invite.status !== "pending"} onClick={() => void review(invite.id, false)} className="rounded-full border border-border px-3 py-1.5 text-xs disabled:opacity-40">Reject</button>
          </div>
        </div>)}
      </div> : <p className="text-xs text-muted">No invitations awaiting review.</p>}
      <div className="grid gap-2"><p className="text-xs font-semibold text-muted">Participants</p>
        {snapshot.participants.map((person) => <div key={person.user_id} className="flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0"><p className="truncate font-medium">{person.name}</p><p className="text-muted">{person.role} · {person.status}</p>
            {person.role === "member" ? <p className="text-muted">Charged {Number(person.health_charged).toFixed(2)} Health · {Number(person.quota_charged).toFixed(3)} quota</p> : null}
          </div>
          {person.role === "member" && (person.status === "joined" || person.status === "invited") ? <button type="button" disabled={busy === person.user_id} onClick={() => void remove(person.user_id)} className="shrink-0 text-danger disabled:opacity-40">Remove</button> : null}
        </div>)}
      </div>
    </div>
  );
}
