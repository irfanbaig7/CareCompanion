"use client";

import Link from "next/link";
import { useState } from "react";

import { Failure, primaryClass, secondaryClass, Status } from "../../components/workspace/WorkspaceUI";
import { workspaceRequest } from "../../lib/workspace-client";
import { dateTime, failureMessage } from "../records/record-client";

export type Approval = {
  id: string; run_id: string; action_type: string; status: string;
  payload: {
    starts_at?: string; current_start?: string; doctor_name?: string; current_doctor?: string;
    title?: string; subject?: string; description?: string;
  };
  expires_at: string; version: number; payload_hash: string;
  appointment_id?: string | null; ticket_id?: string | null;
};

const labels: Record<string, string> = {
  book: "Book appointment",
  reschedule: "Reschedule appointment",
  cancel: "Cancel appointment",
  ticket: "Create support ticket",
  escalation: "Send a request to hospital staff",
};

export function ApprovalCard({ approval, onChange }: {
  approval: Approval; onChange: (approval: Approval) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const label = Object.hasOwn(labels, approval.action_type) ? labels[approval.action_type] : "Proposed action";
  const appointment = ["book", "reschedule", "cancel"].includes(approval.action_type);

  async function decide(decision: "approve" | "reject") {
    setError("");
    setSaving(true);
    try {
      onChange(await workspaceRequest<Approval>("assistant", `approvals/${approval.id}/${decision}`, {
        method: "POST",
        data: { version: approval.version, payload_hash: approval.payload_hash },
      }));
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  return <article className="grid gap-2 rounded-lg border border-accent-edge bg-accent-wash/40 p-4" aria-label={appointment ? "Appointment proposal" : "Support proposal"}>
    <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold">{label}</h3><Status value={approval.status} /></div>
    {approval.payload.current_start && <p className="text-sm text-secondary">Current: {approval.payload.current_doctor} · {dateTime(approval.payload.current_start)}</p>}
    {approval.payload.starts_at && <p className="text-sm text-secondary">Proposed: {approval.payload.doctor_name} · {dateTime(approval.payload.starts_at)}</p>}
    {(approval.payload.title || approval.payload.subject) && <p className="break-words text-sm font-semibold text-foreground">{approval.payload.title || approval.payload.subject}</p>}
    {approval.payload.description && <p className="whitespace-pre-wrap break-words text-sm text-secondary">{approval.payload.description}</p>}
    {approval.status === "pending" && <>
      <p className="text-sm text-muted">Confirm by {dateTime(approval.expires_at)}.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryClass} disabled={saving} onClick={() => decide("approve")}>Confirm action</button>
        <button type="button" className={secondaryClass} disabled={saving} onClick={() => decide("reject")}>Reject proposal</button>
      </div>
    </>}
    {approval.status === "executed" && approval.appointment_id && <Link href="/dashboard/patient/appointments" className="text-sm font-semibold text-accent-ink underline">View appointment record</Link>}
    {approval.status === "executed" && approval.ticket_id && <Link href={`/dashboard/patient/support?ticket=${approval.ticket_id}`} className="text-sm font-semibold text-accent-ink underline">View support ticket</Link>}
    {approval.status === "failed" && <p role="status" className="text-sm text-secondary">The action could not be completed. Request a new proposal if you still want to proceed.</p>}
    {error && <Failure message={error} />}
  </article>;
}
