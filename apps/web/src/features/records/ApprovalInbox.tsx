"use client";

import Link from "next/link";
import { useState } from "react";

import { Empty, Failure, Loading, Panel, secondaryClass } from "../../components/workspace/WorkspaceUI";
import { ApprovalCard, type Approval } from "../assistant/ApprovalCard";
import { useRecord } from "./record-client";

export function ApprovalInbox() {
  const [revision, setRevision] = useState(0);
  const state = useRecord<Approval[]>("assistant", "approvals", revision);
  const refresh = () => setRevision((value) => value + 1);

  return <Panel title="Assistant action history">
    <div className="mb-4 flex flex-wrap gap-2">
      <Link href="/dashboard/patient/assistant" className={secondaryClass}>Open care assistant</Link>
      <button className={secondaryClass} type="button" onClick={refresh}>Refresh approvals</button>
    </div>
    {!state ? <Loading>Loading approvals…</Loading> : state.error !== undefined
      ? <Failure message={state.error} retry={refresh} /> : state.data.length
      ? <div className="grid gap-3">
        {state.data.map((approval) => <ApprovalCard key={approval.id} approval={approval} onChange={refresh} />)}
      </div>
      : <Empty>Proposed actions from the care assistant will appear here for your decision.</Empty>}
  </Panel>;
}
