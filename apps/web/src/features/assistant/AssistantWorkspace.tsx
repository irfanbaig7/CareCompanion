"use client";

import { MessagesSquare, Plus, Send } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";

import { Failure, Field, Loading, Panel, controlClass, primaryClass, secondaryClass } from "../../components/workspace/WorkspaceUI";
import { workspaceRequest, workspaceResponse } from "../../lib/workspace-client";
import { ApprovalCard, type Approval } from "./ApprovalCard";

type Conversation = { id: string; title: string };
type Citation = { title: string; page?: number; policy_id?: string; chunk_id?: string; document_id?: string };
type Message = { id: string; role: "user" | "assistant"; content: string; run_id: string; citations?: Citation[] };
type ResultItem = { id?: string; display_name?: string; specialty?: string; doctor_name?: string; starts_at?: string; status?: string };
type ToolResult = { name: string; status: string; transport?: string; items: ResultItem[] };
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

function citationHref(source: Citation) {
  if (source.policy_id && source.chunk_id) {
    const query = new URLSearchParams({ policy: source.policy_id, chunk: source.chunk_id });
    return `/dashboard/patient/policies?${query}`;
  }
  if (source.document_id) {
    const query = new URLSearchParams({ document: source.document_id, sourcePage: String(source.page ?? 1) });
    return `/dashboard/patient/documents?${query}`;
  }
  return null;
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

  return <div className="grid items-start gap-4 xl:grid-cols-[minmax(12rem,15rem)_minmax(0,1fr)] xl:gap-5">
    <Panel title="Conversations">
      <button className={primaryClass} type="button" disabled={busy} onClick={createThread}><Plus className="size-4" aria-hidden="true" />New conversation</button>
      <div className="mt-4 max-h-48 space-y-1 overflow-y-auto px-1 xl:max-h-[55dvh]">{threads?.map((row) => <button key={row.id} type="button" aria-pressed={selected === row.id}
        className={`care-control care-transition w-full border px-3 py-2 text-left text-sm wrap-anywhere ${selected === row.id ? "border-accent-edge bg-accent-wash font-semibold text-foreground" : "border-transparent text-secondary hover:bg-surface-raised"}`}
        disabled={busy} onClick={() => selectThread(row.id)}>{row.title}</button>)}</div>
      {!threads && !error && <Loading />}
      {threads?.length === 0 && <p className="mt-3 text-sm text-muted">No conversations yet.</p>}
    </Panel>
    <Panel className={!selected ? "spatial-highlight" : ""}>
      {!selected && <div className="grid min-h-60 place-content-center justify-items-center gap-4 text-center">
        <span className="spatial-icon size-15 text-accent-ink"><MessagesSquare className="size-7" strokeWidth={1.55} aria-hidden="true" /></span>
        <p className="max-w-[32ch] text-sm leading-relaxed text-secondary">Ask about appointments, hospital policies, published documents, bills or support.</p>
      </div>}
      {selected && <div className="grid min-w-0 gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted">Scheduling and support · fictional records only</p>
          {!removing ? <button type="button" className={secondaryClass} disabled={busy} onClick={() => setRemoving(true)}>Delete conversation</button> :
            <div className="flex flex-wrap gap-2"><button className={`${secondaryClass} border-danger-edge text-danger-ink`} type="button" disabled={busy} onClick={remove}>Confirm deletion</button><button className={secondaryClass} type="button" onClick={() => setRemoving(false)}>Keep conversation</button></div>}
        </div>
        {run?.provider === "fixture" && <p role="status" className="rounded-lg bg-warning-wash p-2 text-sm text-warning-ink">Deterministic test fixture</p>}
        {!messages && !error && <Loading>Loading messages…</Loading>}
        <ol className="grid gap-3" aria-label="Conversation messages">{messages?.map((entry) => <li key={entry.id} className={entry.role === "user" ? "ms-5 min-w-0 rounded-[1.125rem] rounded-ee-md border border-accent-edge bg-accent-wash p-3 sm:ms-14 sm:p-4" : "care-record me-5 rounded-es-md p-3 sm:me-14 sm:p-4"}>
          <span className="text-xs font-semibold text-secondary">{entry.role === "user" ? "You" : "Care assistant"}</span>
          <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed wrap-anywhere">{entry.content}</p>
          {!!entry.citations?.length && <ol className="mt-3 space-y-1 text-xs" aria-label="Sources">
            {entry.citations.map((source, index) => {
              const href = citationHref(source);
              return href && <li key={`${href}-${index}`}>
                <Link href={href} className="inline-flex min-h-8 items-center font-semibold wrap-anywhere text-accent-ink underline underline-offset-2">[{index + 1}] {source.title}{source.page ? ` · Page ${source.page}` : ""}</Link>
              </li>;
            })}
          </ol>}
        </li>)}</ol>
        {streaming && <p className="rounded-xl bg-surface-raised px-4 py-3 text-sm">{streaming}</p>}
        {progress && <p role="status" className="text-sm font-medium text-accent-ink">{progress}</p>}
        {run?.tools.filter((tool) => tool.items.length > 0).map((tool, index) => <div className="rounded-lg border border-edge p-3" key={`${tool.name}-${index}`}>
          <h3 className="mb-2 text-sm font-semibold capitalize">{tool.name.replaceAll("_", " ")}{tool.transport === "mcp" ? " · MCP" : ""}</h3>
          <ul className="space-y-1 text-sm">{tool.items.map((item, index) => <li key={item.id ?? index}>{[item.display_name ?? item.doctor_name, item.specialty, item.starts_at ? dateTime(item.starts_at) : undefined, item.status].filter(Boolean).join(" · ")}</li>)}</ul>
        </div>)}
        {approvals.map((approval) => <ApprovalCard key={approval.id} approval={approval} onChange={(changed) => setApprovals((rows) => rows.map((row) => row.id === changed.id ? changed : row))} />)}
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
        <form method="post" onSubmit={send} className="care-record grid gap-3 p-3 sm:p-4">
          <Field label="Message"><textarea className={controlClass} value={draft} onChange={(event) => setDraft(event.target.value)} rows={3} required maxLength={1800} /></Field>
          <button type="submit" className={`${primaryClass} justify-self-end`} disabled={busy || activeRun(run) || !draft.trim()}><Send className="size-4" aria-hidden="true" />{busy ? "Working…" : "Send message"}</button>
        </form>
      </div>}
      {error && <div className="mt-4"><Failure message={error} retry={() => { setError(""); setRetry((value) => value + 1); }} /></div>}
    </Panel>
  </div>;
}
