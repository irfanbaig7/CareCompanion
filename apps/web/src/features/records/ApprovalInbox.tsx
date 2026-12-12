"use client";

import { ClipboardCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { EmptyState, Failure, Loading, Panel, primaryClass, secondaryClass } from "../../components/workspace/WorkspaceUI";
import { ApprovalCard, type Approval } from "../assistant/ApprovalCard";
import { useRecord } from "./record-client";

export function ApprovalInbox() {
  const [revision, setRevision] = useState(0);
  const state = useRecord<Approval[]>("assistant", "approvals", revision);
  const refresh = () => setRevision((value) => value + 1);

  return <Panel title="Assistant action history">
    <div className="mb-4 flex flex-wrap gap-2">
      {(state?.data === undefined || state.data.length > 0) && <Link href="/dashboard/patient/assistant" className={secondaryClass}>Open care assistant</Link>}
      <button className={secondaryClass} type="button" onClick={refresh}>Refresh approvals</button>
    </div>
    {!state ? <Loading>Loading approvals…</Loading> : state.error !== undefined
      ? <Failure message={state.error} retry={refresh} /> : state.data.length
      ? <div className="grid gap-3">
        {state.data.map((approval) => <ApprovalCard key={approval.id} approval={approval} onChange={refresh} />)}
      </div>
      : <EmptyState icon={ClipboardCheck} title="No actions to review"
        action={<Link href="/dashboard/patient/assistant" className={primaryClass}>Open care assistant</Link>}>
        When the care assistant proposes an action, you can review and decide on it here.
      </EmptyState>}
  </Panel>;
}
