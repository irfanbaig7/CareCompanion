"use client";

import { ArrowUp, BookOpen, CalendarDays, ChevronDown, LifeBuoy, MessageCircle, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";

import { Failure, Loading, ghostClass, primaryClass, secondaryClass } from "../../components/workspace/WorkspaceUI";
import { useClientReady } from "../../lib/use-client-ready";
import { workspaceRequest, workspaceResponse } from "../../lib/workspace-client";
import { ApprovalCard, type Approval } from "./ApprovalCard";

type Conversation = { id: string; title: string };
type Citation = { title: string; page?: number; policy_id?: string; chunk_id?: string; document_id?: string };
type Message = { id: string; role: "user" | "assistant"; content: string; run_id: string; citations?: Citation[] };
type ResultItem = { id?: string; display_name?: string; specialty?: string; doctor_name?: string; starts_at?: string; status?: string };
type ToolResult = { name: string; status: string; transport?: string; items: ResultItem[] };
type Run = {
  id: string; status: string; provider: "fixture" | "gemini" | "groq" | "database" | "local"; label: string;
  tools: ToolResult[]; approval?: Approval; retryable: boolean; conversation_title?: string;
};
type RunEvent = { status?: string; label?: string; provider?: string; text?: string };

const dateTime = (date: string) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(date));
const describe = (error: unknown) => error instanceof Error ? error.message : "The request could not be completed.";
const activeRun = (run?: Run) => run?.status === "queued" || run?.status === "running";
const defaultTitle = "New conversation";
const starters = [
  { icon: CalendarDays, label: "View my appointments", prompt: "What appointments do I have coming up?" },
  { icon: BookOpen, label: "Check visiting hours", prompt: "What are the hospital visiting hours?" },
  { icon: LifeBuoy, label: "Get support", prompt: "How can I contact hospital support?" },
];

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

function AssistantAvatar({ large = false }: { large?: boolean }) {
  return <span className={`spatial-icon border-accent-edge text-accent-ink ${large ? "size-12" : "size-8"}`} aria-hidden="true">
    <MessageCircle className={large ? "size-6" : "size-4"} strokeWidth={1.7} />
  </span>;
}

function ChatBubble({ entry }: { entry: Message }) {
  const sent = entry.role === "user";
  return <li className={`flex min-w-0 items-start gap-2.5 ${sent ? "justify-end" : ""}`}>
    {!sent && <AssistantAvatar />}
    <div className={sent
      ? "w-fit max-w-[75%] min-w-0 rounded-2xl rounded-ee-sm border border-accent-edge/60 bg-accent-wash px-4 py-2.5"
      : "w-fit max-w-[80%] min-w-0 rounded-2xl rounded-ss-sm border border-edge bg-surface-raised px-4 py-2.5"}>
      <span className="sr-only">{sent ? "Sent message" : "Care assistant"}</span>
      <p className="whitespace-pre-wrap text-sm leading-relaxed wrap-anywhere">{entry.content}</p>
      {!!entry.citations?.length && <ol className="mt-2.5 space-y-1 border-t border-edge pt-2 text-xs" aria-label="Sources">
        {entry.citations.map((source, index) => {
          const href = citationHref(source);
          return href && <li key={`${href}-${index}`}>
            <Link href={href} className="inline-flex min-h-8 items-center font-medium wrap-anywhere text-accent-ink underline underline-offset-2">[{index + 1}] {source.title}{source.page ? ` · Page ${source.page}` : ""}</Link>
          </li>;
        })}
      </ol>}
    </div>
  </li>;
}

function Starter({ choose, disabled }: { choose: (prompt: string) => void; disabled: boolean }) {
  return <div className="mx-auto grid min-h-full max-w-md content-center justify-items-center gap-3 py-5 text-center">
    <AssistantAvatar large />
    <div>
      <h3 className="text-xl font-semibold tracking-tight">How can I help?</h3>
      <p className="mt-1.5 text-sm leading-relaxed text-muted">Ask about visits, hospital policies, or help finding the right service.</p>
    </div>
    <div className="mt-1 flex flex-wrap justify-center gap-2" role="group" aria-label="Suggested questions">
      {starters.map(({ icon: Icon, label, prompt }) => <button key={label} type="button" disabled={disabled}
        onClick={() => choose(prompt)}
        className="care-transition inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-xl border border-edge px-3 py-2 text-sm text-secondary hover:border-accent-edge hover:bg-accent-wash disabled:opacity-60">
        <Icon className="size-4 shrink-0 text-accent-ink" strokeWidth={1.7} aria-hidden="true" />{label}
      </button>)}
    </div>
  </div>;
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
  const [showThreads, setShowThreads] = useState(false);
  const ready = useClientReady();
  const feed = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const followLatest = useRef(true);
  const focusDraft = useRef(false);
  const focusNewThread = useRef(false);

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

  useLayoutEffect(() => {
    const timeline = feed.current;
    if (timeline && followLatest.current) timeline.scrollTop = timeline.scrollHeight;
  }, [selected, messages, streaming, progress, approvals, run, error]);

  useLayoutEffect(() => {
    if (!busy && focusNewThread.current) {
      newButton.current?.focus();
      focusNewThread.current = false;
    }
    const input = composer.current;
    if (!input) return;
    if (!CSS.supports("field-sizing", "content")) {
      input.style.height = "auto";
      input.style.height = `${input.scrollHeight}px`;
    }
    if (focusDraft.current) {
      input.focus();
      focusDraft.current = false;
    }
  }, [draft, selected, busy]);

  function selectThread(id?: string) {
    followLatest.current = true;
    setSelected(id);
    setMessages(undefined);
    setRun(undefined);
    setApprovals([]);
    setError("");
    setProgress("");
    setRemoving(false);
    setStreaming("");
    setShowThreads(false);
  }

  async function createThread(prompt?: string) {
    setBusy(true);
    try {
      const row = await workspaceRequest<Conversation>("assistant", "conversations", { method: "POST", data: {} });
      setThreads((current) => [row, ...(current ?? [])]);
      if (prompt) {
        setDraft(prompt);
        focusDraft.current = true;
      }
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
    if (!selected || !draft.trim() || busy || activeRun(run)) return;
    followLatest.current = true;
    setError("");
    setProgress("");
    setStreaming("");
    setBusy(true);
    try {
      const next = await workspaceRequest<Run>("assistant", `conversations/${selected}/runs`, { method: "POST", data: { message: draft } });
      setRun(next);
      setThreads((rows) => {
        const thread = rows?.find(({ id }) => id === selected);
        return thread && rows
          ? [{ ...thread, title: next.conversation_title ?? thread.title }, ...rows.filter(({ id }) => id !== selected)]
          : rows;
      });
      setMessages((rows) => rows?.some((row) => row.run_id === next.id)
        ? rows : [...(rows ?? []), { id: next.id, role: "user", content: draft, run_id: next.id }]);
      setDraft("");
      setProgress(next.label);
      await follow(next.id, selected);
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  }

  async function retryFailedRun() {
    if (!selected || !run?.retryable || busy) return;
    followLatest.current = true;
    setError("");
    setStreaming("");
    setBusy(true);
    try {
      const next = await workspaceRequest<Run>("assistant", `runs/${run.id}/retry`, { method: "POST" });
      setRun(next);
      setProgress(next.label);
      await follow(next.id, selected);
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
      focusNewThread.current = true;
      selectThread();
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(false);
    }
  }

  const untitled = new Map(threads?.filter(({ title }) => title === defaultTitle).reverse()
    .map(({ id }, index) => [id, index + 1]));
  const threadTitle = (thread: Conversation) => thread.title === defaultTitle
    ? (untitled.size > 1 ? `Untitled chat ${untitled.get(thread.id)}` : "Untitled chat")
    : thread.title;
  const active = threads?.find((row) => row.id === selected);
  const canSend = ready && !!selected && !busy && !activeRun(run) && !!draft.trim();
  const starting = !selected || (messages?.length === 0 && !busy && !activeRun(run) && !error);
  const assistantWorking = !!selected && (busy || activeRun(run));
  const runError = run?.status === "failed" ? run.label : "";
  const visibleError = error || (!busy ? runError : "");
  const canRetry = !busy && (!!run?.retryable || !!error);

  return <div className="assistant-workspace grid min-w-0 gap-3 md:grid-cols-[clamp(11.5rem,20vw,16rem)_minmax(0,1fr)] md:gap-4">
    <section className="assistant-glass assistant-threads flex min-w-0 flex-col p-3 md:p-4" aria-label="Conversations">
      <div className="flex flex-wrap items-center justify-between gap-2 md:flex-col md:items-stretch md:gap-3">
        <h2 className="hidden text-sm font-semibold md:block">Conversations</h2>
        <button type="button" className={`${ghostClass} max-sm:px-2 md:hidden`} aria-label="Conversations" aria-controls="assistant-thread-list" aria-expanded={showThreads}
          onClick={() => setShowThreads((open) => !open)}>
          <MessageCircle className="hidden size-4 shrink-0 text-accent-ink min-[400px]:block" aria-hidden="true" /> Chats
          <ChevronDown className={`size-3.5 shrink-0 ${showThreads ? "rotate-180" : ""}`} aria-hidden="true" />
        </button>
        <button ref={newButton} className={`${primaryClass} whitespace-nowrap max-sm:px-2.5 max-sm:text-xs md:w-full`}
          type="button" disabled={!ready || busy} onClick={() => createThread()}>
          <Plus className="size-4 shrink-0" strokeWidth={2} aria-hidden="true" />New conversation
        </button>
      </div>
      <div id="assistant-thread-list" className={`mt-3 max-h-40 min-h-0 overflow-y-auto overscroll-contain p-1 md:block md:max-h-none md:flex-1 ${showThreads ? "block" : "hidden"}`}>
        {threads === undefined && !error && <Loading>Loading conversations…</Loading>}
        {threads?.length === 0 && <p className="px-2 py-2 text-sm leading-relaxed text-muted">No conversations yet</p>}
        {!!threads?.length && <ul className="grid gap-1">
          {threads.map((row) => {
            const title = threadTitle(row);
            return <li key={row.id} className="min-w-0">
              <button type="button" aria-pressed={selected === row.id} title={title}
                className={`care-control care-transition flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left text-sm md:min-h-9 ${
                  selected === row.id ? "border-accent-edge bg-accent-wash font-medium text-foreground" : "border-transparent text-secondary hover:bg-surface-raised"
                }`} disabled={busy} onClick={() => row.id === selected ? setShowThreads(false) : selectThread(row.id)}>
                <MessageCircle className="size-4 shrink-0 text-accent-ink" strokeWidth={1.65} aria-hidden="true" />
                <span className="min-w-0 truncate">{title}</span>
              </button>
            </li>;
          })}
        </ul>}
      </div>
    </section>

    <section className="assistant-glass assistant-stage flex min-w-0 flex-col" aria-label="Chat">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-edge px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold tracking-tight" title={active ? threadTitle(active) : undefined}>
            {active ? threadTitle(active) : "Patient chat"}
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">Scheduling and hospital support</p>
        </div>
        {selected && <button ref={deleteButton} type="button" aria-label="Delete conversation" title="Delete conversation"
          aria-expanded={removing} aria-controls="assistant-delete-confirmation" disabled={busy}
          className={`${ghostClass} size-11 shrink-0 p-0 hover:text-danger-ink`} onClick={() => setRemoving((open) => !open)}>
          <Trash2 className="size-4" strokeWidth={1.7} aria-hidden="true" />
        </button>}
      </header>
      <div id="assistant-delete-confirmation" hidden={!removing} className="shrink-0">
        {removing && <div className="flex flex-wrap items-center justify-between gap-2 border-b border-danger-edge bg-danger-wash px-4 py-2.5 sm:px-5">
          <p className="text-sm font-medium text-danger-ink">Delete this conversation?</p>
          <div className="flex flex-wrap gap-1.5">
            <button className={ghostClass} type="button" onClick={() => { setRemoving(false); deleteButton.current?.focus(); }}>Keep conversation</button>
            <button className={`${secondaryClass} border-danger-edge text-danger-ink`} type="button" disabled={busy} onClick={remove}>Confirm deletion</button>
          </div>
        </div>}
      </div>
      <div ref={feed} role="region" aria-label="Message feed" tabIndex={0}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 outline-offset-[-3px] focus-visible:outline-2 focus-visible:outline-accent-ink sm:px-5"
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          followLatest.current = scrollHeight - scrollTop - clientHeight < 64;
        }}>
        {starting ? <Starter disabled={!ready || busy} choose={(prompt) => {
          if (!selected) void createThread(prompt);
          else {
            setDraft(prompt);
            composer.current?.focus();
          }
        }} /> : <div className="grid gap-3">
          {run?.provider === "fixture" && <p role="status" className="w-fit rounded-lg bg-warning-wash px-2.5 py-1 text-xs text-warning-ink">Deterministic test fixture</p>}
          {selected && !messages && !error && <Loading>Loading messages…</Loading>}
          {!!messages?.length && <ol className="grid gap-3" aria-label="Conversation messages">
            {messages.map((entry) => <ChatBubble key={entry.id} entry={entry} />)}
          </ol>}
          {streaming && <div className="flex min-w-0 items-start gap-2.5">
            <AssistantAvatar />
            <p className="w-fit max-w-[80%] min-w-0 rounded-2xl rounded-ss-sm border border-edge bg-surface-raised px-4 py-2.5 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">{streaming}</p>
          </div>}
          {assistantWorking && <p role="status" className="flex items-center gap-2 text-xs font-medium text-accent-ink">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-accent-ink" />{progress || "Preparing a reply…"}
          </p>}
          {run?.tools.filter((tool) => tool.items.length > 0).map((tool, index) => <div className="care-record p-3" key={`${tool.name}-${index}`}>
            <h3 className="mb-2 text-sm font-semibold capitalize">{tool.name.replaceAll("_", " ")}{tool.transport === "mcp" ? " · MCP" : ""}</h3>
            <ul className="space-y-1 text-sm text-secondary">{tool.items.map((item, index) => <li key={item.id ?? index}>{[item.display_name ?? item.doctor_name, item.specialty, item.starts_at ? dateTime(item.starts_at) : undefined, item.status].filter(Boolean).join(" · ")}</li>)}</ul>
          </div>)}
          {approvals.map((approval) => <ApprovalCard key={approval.id} approval={approval} onChange={(changed) => setApprovals((rows) => rows.map((row) => row.id === changed.id ? changed : row))} />)}
          {!busy && activeRun(run) && <button className={`${secondaryClass} w-fit`} type="button" onClick={async () => {
            if (!run || !selected) return;
            setBusy(true);
            setError("");
            try { await follow(run.id, selected); } catch (failure) { setError(describe(failure)); } finally { setBusy(false); }
          }}>Check saved run</button>}
          {activeRun(run) && <button type="button" className={`${ghostClass} w-fit`} onClick={async () => {
            if (!run || !selected) return;
            try {
              await workspaceRequest("assistant", `runs/${run.id}/cancel`, { method: "POST" });
              await syncRun(run.id, selected);
            } catch (failure) { setError(describe(failure)); }
          }}>Stop request</button>}
        </div>}
        {visibleError && <div className="mt-3"><Failure message={visibleError} retry={canRetry ? () => {
          if (run?.retryable) void retryFailedRun();
          else { setError(""); setRetry((value) => value + 1); }
        } : undefined} /></div>}
      </div>
      {selected && <form method="post" onSubmit={send} className="shrink-0 border-t border-edge px-3 py-3 sm:px-5">
        <div className="care-transition flex min-w-0 items-end gap-2 rounded-2xl border border-edge-strong bg-surface-inset p-1 focus-within:border-accent-edge focus-within:ring-1 focus-within:ring-accent-edge">
          <label htmlFor="assistant-message" className="sr-only">Message</label>
          <textarea ref={composer} id="assistant-message" aria-describedby="assistant-keyboard-help" name="message" className="max-h-28 min-h-11 min-w-0 flex-1 resize-none px-3 py-2.5 text-base leading-6 text-foreground outline-none [field-sizing:content] placeholder:text-muted focus-visible:outline-none sm:text-sm"
            placeholder="Message CareCompanion" value={draft} onChange={(event) => setDraft(event.target.value)} rows={1} required maxLength={1800}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (canSend) event.currentTarget.form?.requestSubmit();
              }
            }} />
          <button type="submit" aria-label="Send message" title="Send message" className={`${primaryClass} size-11 shrink-0 rounded-xl p-0`} disabled={!canSend}>
            <ArrowUp className="size-5" strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
        <p id="assistant-keyboard-help" className="sr-only sm:not-sr-only sm:mt-1.5 sm:px-1 sm:text-xs sm:text-muted">Enter to send · Shift + Enter for a new line</p>
      </form>}
    </section>
  </div>;
}
