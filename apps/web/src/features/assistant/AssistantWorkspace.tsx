"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";

import { Empty, Failure, Field, Loading, Panel, Status, controlClass, primaryClass, secondaryClass } from "../../components/workspace/WorkspaceUI";
import { workspaceRequest, workspaceResponse } from "../../lib/workspace-client";

type Conversation = { id: string; title: string };
type Message = { id: string; role: "user" | "assistant"; content: string; run_id: string };
type ResultItem = { id?: string; display_name?: string; specialty?: string; doctor_name?: string; starts_at?: string; status?: string };
type ToolResult = { name: string; status: string; items: ResultItem[] };
type Approval = {
  id: string; run_id: string; action_type: "book" | "reschedule" | "cancel"; status: string;
  payload: { starts_at?: string; current_start?: string; doctor_name?: string; current_doctor?: string };
  expires_at: string; version: number; payload_hash: string; appointment_id?: string;
};
type Run = { id: string; status: string; provider: "fixture" | "gemini"; label: string; tools: ToolResult[]; approval?: Approval };
type RunEvent = { status?: string; label?: string; provider?: string; text?: string };

const dateTime = (date: string) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(date));
const describe = (error: unknown) => error instanceof Error ? error.message : "The request could not be completed.";
const activeRun = (run?: Run) => run?.status === "queued" || run?.status === "running";

async function consume(response: Response, onEvent: (name: string, data: RunEvent) => void) {
  if (!response.body) throw new Error("The assistant stream was unavailable.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        const lines = frame.split("\n");
        const name = lines.find((line) => line.startsWith("event: "))?.slice(7);
        const data = lines.find((line) => line.startsWith("data: "))?.slice(6);
        if (name && data) onEvent(name, JSON.parse(data) as RunEvent);
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function Proposal({ approval, onChange }: { approval: Approval; onChange: (approval: Approval) => void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const label = { book: "Book appointment", reschedule: "Reschedule appointment", cancel: "Cancel appointment" }[approval.action_type];
  async function decide(decision: "approve" | "reject") {
    setError("");
    setSaving(true);
    try {
      const changed = await workspaceRequest<Approval>("assistant", `approvals/${approval.id}/${decision}`, {
        method: "POST", data: { version: approval.version, payload_hash: approval.payload_hash },
      });
      onChange(changed);
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setSaving(false);
    }
  }
  return <article className="mt-4 grid gap-2 rounded-lg border border-teal-200 bg-teal-50/40 p-4" aria-label="Appointment proposal">
    <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold">{label}</h3><Status value={approval.status} /></div>
    {approval.payload.current_start && <p className="text-sm text-stone-700">Current: {approval.payload.current_doctor} · {dateTime(approval.payload.current_start)}</p>}
    {approval.payload.starts_at && <p className="text-sm text-stone-700">Proposed: {approval.payload.doctor_name} · {dateTime(approval.payload.starts_at)}</p>}
    {approval.status === "pending" && <>
      <p className="text-sm text-stone-600">Confirm by {dateTime(approval.expires_at)}.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryClass} disabled={saving} onClick={() => decide("approve")}>Confirm action</button>
        <button type="button" className={secondaryClass} disabled={saving} onClick={() => decide("reject")}>Reject proposal</button>
      </div>
    </>}
    {approval.status === "executed" && <Link href="/dashboard/patient/appointments" className="text-sm font-semibold text-teal-900 underline">View appointment record</Link>}
    {approval.status === "failed" && <p role="status" className="text-sm text-stone-700">The appointment or slot changed. Request a new proposal.</p>}
    {error && <Failure message={error} />}
  </article>;
}

export function AssistantWorkspace() {
  const [threads, setThreads] = useState<Conversation[]>();
  const [selected, setSelected] = useState<string>();
  const [messages, setMessages] = useState<Message[]>();
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [run, setRun] = useState<Run>();
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState("");
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    workspaceRequest<Conversation[]>("assistant", "conversations", { signal: controller.signal })
      .then((rows) => { if (!controller.signal.aborted) setThreads(rows); })
      .catch((failure) => { if (!controller.signal.aborted) setError(describe(failure)); });
    return () => controller.abort();
  }, [retry]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    Promise.all([
      workspaceRequest<Message[]>("assistant", `conversations/${selected}/messages`, options),
      workspaceRequest<Approval[]>("assistant", "approvals", options),
    ]).then(([rows, decisions]) => {
      if (controller.signal.aborted) return;
      setMessages(rows);
      setApprovals(decisions.filter((item) => rows.some((row) => row.run_id === item.run_id)));
      const last = rows.at(-1);
      if (last) workspaceRequest<Run>("assistant", `runs/${last.run_id}`, options).then((saved) => {
        if (!controller.signal.aborted) setRun(saved);
      }).catch((failure) => { if (!controller.signal.aborted) setError(describe(failure)); });
    }).catch((failure) => { if (!controller.signal.aborted) setError(describe(failure)); });
    return () => controller.abort();
  }, [selected, retry]);

  function selectThread(id?: string) {
    setSelected(id);
    setMessages(undefined);
    setRun(undefined);
    setApprovals([]);
    setError("");
    setProgress("");
    setRemoving(false);
    setStreaming("");
  }

  async function createThread() {
    setBusy(true);
    try {
      const row = await workspaceRequest<Conversation>("assistant", "conversations", { method: "POST", data: {} });
      setThreads((current) => [row, ...(current ?? [])]);
      selectThread(row.id);
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  }

  async function syncRun(runId: string, threadId: string) {
    const [current, rows] = await Promise.all([
      workspaceRequest<Run>("assistant", `runs/${runId}`),
      workspaceRequest<Message[]>("assistant", `conversations/${threadId}/messages`),
    ]);
    setRun(current);
    setMessages(rows);
    setProgress(current.label);
    setStreaming("");
    if (current.approval) {
      const approval = current.approval;
      setApprovals((previous) => [...previous.filter((item) => item.id !== approval.id), approval]);
    }
    if (current.status === "failed") setError(current.label);
  }

  async function follow(runId: string, threadId: string) {
    try {
      const response = await workspaceResponse("assistant", `runs/${runId}/events`);
      await consume(response, (name, data) => {
        if (name === "status" && data.label) setProgress(data.label);
        if (name === "delta" && data.text) setStreaming((current) => current + data.text);
      });
    } catch {
      // The durable run status and its saved messages are still readable after a stream disconnects.
    }
    await syncRun(runId, threadId);
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !draft.trim() || busy) return;
    setError("");
    setProgress("");
    setStreaming("");
    setBusy(true);
    try {
      const next = await workspaceRequest<Run>("assistant", `conversations/${selected}/runs`, { method: "POST", data: { message: draft } });
      setRun(next);
      setDraft("");
      setProgress(next.label);
      await follow(next.id, selected);
      setRetry((current) => current + 1);
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!selected) return;
    setBusy(true);
    try {
      await workspaceResponse("assistant", `conversations/${selected}`, { method: "DELETE" });
      setThreads((current) => current?.filter((row) => row.id !== selected));
      selectThread();
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  }

  return <div className="grid items-start gap-5 lg:grid-cols-[15rem_minmax(0,1fr)]">
    <Panel title="Conversations">
      <button className={primaryClass} type="button" disabled={busy} onClick={createThread}>New conversation</button>
      <div className="mt-4 space-y-1">{threads?.map((row) => <button key={row.id} type="button" aria-pressed={selected === row.id}
        className={`w-full break-words rounded-lg px-3 py-2 text-left text-sm ${selected === row.id ? "bg-teal-50 font-semibold text-teal-950" : "hover:bg-stone-100"}`}
        disabled={busy} onClick={() => selectThread(row.id)}>{row.title}</button>)}</div>
      {!threads && !error && <Loading />}
      {threads?.length === 0 && <p className="mt-3 text-sm text-stone-600">No conversations yet.</p>}
    </Panel>
    <Panel>
      {!selected && <Empty>Start a conversation about available doctors or appointments.</Empty>}
      {selected && <div className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-stone-600">Scheduling and support · fictional records only</p>
          {!removing ? <button type="button" className={secondaryClass} disabled={busy} onClick={() => setRemoving(true)}>Delete conversation</button> :
            <div className="flex flex-wrap gap-2"><button className={secondaryClass} type="button" disabled={busy} onClick={remove}>Confirm deletion</button><button className={secondaryClass} type="button" onClick={() => setRemoving(false)}>Keep conversation</button></div>}
        </div>
        {run?.provider === "fixture" && <p role="status" className="rounded-lg bg-amber-100 p-2 text-sm text-amber-950">Deterministic test fixture</p>}
        {!messages && !error && <Loading>Loading messages…</Loading>}
        <ol className="space-y-3" aria-label="Conversation messages">{messages?.map((entry) => <li key={entry.id} className={entry.role === "user" ? "ml-6 rounded-xl bg-teal-50 px-4 py-3" : "mr-6 rounded-xl bg-stone-100 px-4 py-3"}>
          <span className="text-xs font-semibold text-stone-700">{entry.role === "user" ? "You" : "Care assistant"}</span>
          <p className="mt-1 break-words whitespace-pre-wrap text-sm leading-relaxed">{entry.content}</p>
        </li>)}</ol>
        {streaming && <p className="rounded-xl bg-stone-100 px-4 py-3 text-sm">{streaming}</p>}
        {progress && <p role="status" className="text-sm font-medium text-teal-950">{progress}</p>}
        {run?.tools.filter((tool) => tool.items.length > 0).map((tool, index) => <div className="rounded-lg border border-stone-200 p-3" key={`${tool.name}-${index}`}>
          <h3 className="mb-2 text-sm font-semibold capitalize">{tool.name.replaceAll("_", " ")}</h3>
          <ul className="space-y-1 text-sm">{tool.items.map((item, index) => <li key={item.id ?? index}>{[item.display_name ?? item.doctor_name, item.specialty, item.starts_at ? dateTime(item.starts_at) : undefined, item.status].filter(Boolean).join(" · ")}</li>)}</ul>
        </div>)}
        {approvals.map((approval) => <Proposal key={approval.id} approval={approval} onChange={(changed) => setApprovals((rows) => rows.map((row) => row.id === changed.id ? changed : row))} />)}
        {!busy && activeRun(run) && <button className={secondaryClass} type="button" onClick={async () => {
          if (!run || !selected) return;
          setBusy(true);
          setError("");
          try { await follow(run.id, selected); } catch (failure) { setError(describe(failure)); } finally { setBusy(false); }
        }}>Check saved run</button>}
        {activeRun(run) && <button type="button" className={`${secondaryClass} w-fit`} onClick={async () => {
          if (!run || !selected) return;
          try {
            await workspaceRequest("assistant", `runs/${run.id}/cancel`, { method: "POST" });
            await syncRun(run.id, selected);
          } catch (failure) { setError(describe(failure)); }
        }}>Stop request</button>}
        <form onSubmit={send} className="grid gap-3 border-t border-stone-200 pt-4">
          <Field label="Message"><textarea className={controlClass} value={draft} onChange={(event) => setDraft(event.target.value)} rows={3} required maxLength={1800} /></Field>
          <button type="submit" className={`${primaryClass} w-fit`} disabled={busy || activeRun(run) || !draft.trim()}>{busy ? "Working…" : "Send message"}</button>
        </form>
      </div>}
      {error && <div className="mt-4"><Failure message={error} retry={() => { setError(""); setRetry((value) => value + 1); }} /></div>}
    </Panel>
  </div>;
}
