"use client";

import { ArrowUp, BookOpen, CalendarDays, ChevronDown, LifeBuoy, MessageCircle, Plus, Square, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";

import { Failure, Loading, ghostClass, primaryClass, secondaryClass } from "../../components/workspace/WorkspaceUI";
import { AuthRequestError } from "../../lib/auth-client";
import { useClientReady } from "../../lib/use-client-ready";
import { workspaceRequest, workspaceResponse } from "../../lib/workspace-client";
import { ApprovalCard, type Approval } from "./ApprovalCard";

type Conversation = { id: string; title: string };
type Citation = { title: string; page?: number; policy_id?: string; chunk_id?: string; document_id?: string };
type ResultItem = { id?: string; display_name?: string; specialty?: string; department?: string; doctor_count?: number; doctor_name?: string; starts_at?: string; status?: string };
type Message = { id: string; role: "user" | "assistant"; content: string; run_id: string; citations?: Citation[]; doctor_directory?: ResultItem[] };
type ToolResult = { name: string; status: string; transport?: string; items: ResultItem[] };
type Run = {
  id: string; status: string; provider: "fixture" | "gemini" | "groq" | "database" | "local"; label: string;
  tools: ToolResult[]; approval?: Approval; retryable: boolean; conversation_title?: string;
};
type RunEvent = { text?: string };
type ThreadSnapshot = { messages: Message[]; approvals: Approval[]; run: Run | null };
type CachedThread = { data: ThreadSnapshot; fetchedAt: number };

const emptyThread: ThreadSnapshot = { messages: [], approvals: [], run: null };
const freshFor = 30_000;
const retainFor = 300_000;

const dateTime = (date: string) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(date));
const describe = (error: unknown) => error instanceof Error ? error.message : "The request could not be completed.";
const activeRun = (run?: Run | null) => run?.status === "queued" || run?.status === "running";
const defaultTitle = "New conversation";
const starters = [
  { icon: CalendarDays, label: "View my appointments", prompt: "What appointments do I have coming up?" },
  { icon: BookOpen, label: "Check visiting hours", prompt: "What are the hospital visiting hours?" },
  { icon: LifeBuoy, label: "Get support", prompt: "How can I contact hospital support?" },
];

function cacheThread(cache: Map<string, CachedThread>, id: string, data: ThreadSnapshot) {
  cache.delete(id);
  if (activeRun(data.run)) return;
  if (cache.size >= 12) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(id, { data, fetchedAt: Date.now() });
}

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

function DoctorDirectory({ doctors }: { doctors: ResultItem[] }) {
  return <section aria-label="Doctor directory" className="care-record min-w-0 p-3 sm:ml-10">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h3 className="text-sm font-semibold">Doctor directory</h3>
      <p className="text-xs text-muted">{doctors.length} {doctors.length === 1 ? "doctor" : "doctors"}</p>
    </div>
    {doctors.length > 0 ? <ul aria-label="Doctors" tabIndex={0}
      className="mt-2 max-h-40 divide-y divide-edge overflow-y-auto overscroll-contain rounded-lg outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-accent-ink sm:max-h-64">
      {doctors.map((doctor, index) => <li key={doctor.id ?? index} className="px-2 py-2 text-sm wrap-anywhere">
        <p className="font-medium text-foreground">{doctor.display_name}</p>
        <p className="text-xs leading-relaxed text-secondary">{[...new Set([doctor.specialty, doctor.department])].filter(Boolean).join(" · ")}</p>
      </li>)}
    </ul> : <p className="mt-2 text-sm text-muted">No active doctors in the directory.</p>}
  </section>;
}

function ChatBubble({ entry, pending = false }: { entry: Pick<Message, "role" | "content" | "citations" | "doctor_directory">; pending?: boolean }) {
  const sent = entry.role === "user";
  return <li className="grid min-w-0 gap-2.5">
    <div className={`flex min-w-0 items-start gap-2.5 ${sent ? "justify-end" : ""}`}>
      {!sent && <AssistantAvatar />}
      <div className={sent
        ? "w-fit max-w-[75%] min-w-0 rounded-2xl rounded-ee-sm border border-accent-edge/60 bg-accent-wash px-4 py-2.5"
        : "w-fit max-w-[80%] min-w-0 rounded-2xl rounded-ss-sm border border-edge bg-surface-raised px-4 py-2.5"}>
        <span className="sr-only">{pending ? "Sending message" : sent ? "Sent message" : "Care assistant"}</span>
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
    </div>
    {entry.doctor_directory && <DoctorDirectory doctors={entry.doctor_directory} />}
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
  const [snapshot, setSnapshot] = useState<ThreadSnapshot>();
  const messages = snapshot?.messages;
  const run = snapshot?.run ?? undefined;
  const approvals = snapshot?.approvals ?? emptyThread.approvals;
  const [draft, setDraft] = useState("");
  const [pendingMessage, setPendingMessage] = useState("");
  const [streaming, setStreaming] = useState("");
  const [error, setError] = useState("");
  const [operation, setOperation] = useState<"thread" | "reply">();
  const busy = !!operation;
  const [removing, setRemoving] = useState(false);
  const [retry, setRetry] = useState(0);
  const [showThreads, setShowThreads] = useState(false);
  const ready = useClientReady();
  const recentThreads = useRef(new Map<string, CachedThread>());
  const openThread = useRef<string | undefined>(undefined);
  const threadLoad = useRef<AbortController | null>(null);
  const feed = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const followLatest = useRef(true);
  const focusDraft = useRef(false);
  const focusNewThread = useRef(false);
  const lastMessage = messages?.at(-1);
  const assistantWorking = !!selected && !pendingMessage && lastMessage?.role === "user"
    && lastMessage.run_id === run?.id && activeRun(run);

  useEffect(() => {
    const controller = new AbortController();
    workspaceRequest<Conversation[]>("assistant", "conversations", { signal: controller.signal })
      .then((rows) => { if (!controller.signal.aborted) setThreads(rows); })
      .catch((failure) => { if (!controller.signal.aborted) setError(describe(failure)); });
    return () => controller.abort();
  }, [retry]);

  useEffect(() => {
    if (!selected) return;
    const cached = recentThreads.current.get(selected);
    if (cached && Date.now() - cached.fetchedAt < freshFor
      && !cached.data.approvals.some((approval) => approval.status === "pending")) return;
    const controller = new AbortController();
    threadLoad.current = controller;
    workspaceRequest<ThreadSnapshot>("assistant", `conversations/${selected}`, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        cacheThread(recentThreads.current, selected, data);
        setSnapshot(data);
      }).catch((failure) => {
        if (controller.signal.aborted) return;
        if (failure instanceof AuthRequestError && [401, 403, 404].includes(failure.status)) {
          recentThreads.current.delete(selected);
          setSnapshot(undefined);
        }
        setError(describe(failure));
      });
    return () => controller.abort();
  }, [selected, retry]);

  useLayoutEffect(() => {
    const timeline = feed.current;
    if (timeline && followLatest.current) timeline.scrollTop = timeline.scrollHeight;
  }, [selected, messages, pendingMessage, streaming, assistantWorking, approvals, run, error]);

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
    threadLoad.current?.abort();
    openThread.current = id;
    followLatest.current = true;
    setSelected(id);
    const cached = id ? recentThreads.current.get(id) : undefined;
    setSnapshot(cached && Date.now() - cached.fetchedAt < retainFor ? cached.data : undefined);
    setError("");
    setRemoving(false);
    setStreaming("");
    setShowThreads(false);
  }

  async function createThread(prompt?: string) {
    setOperation("thread");
    try {
      const row = await workspaceRequest<Conversation>("assistant", "conversations", { method: "POST", data: {} });
      setThreads((current) => [row, ...(current ?? [])]);
      if (prompt) {
        setDraft(prompt);
        focusDraft.current = true;
      }
      cacheThread(recentThreads.current, row.id, emptyThread);
      selectThread(row.id);
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setOperation(undefined);
    }
  }

  async function syncThread(threadId: string) {
    if (openThread.current !== threadId) return;
    threadLoad.current?.abort();
    const controller = new AbortController();
    threadLoad.current = controller;
    try {
      const data = await workspaceRequest<ThreadSnapshot>("assistant", `conversations/${threadId}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      cacheThread(recentThreads.current, threadId, data);
      setSnapshot(data);
      setStreaming("");
    } catch (failure) {
      if (!controller.signal.aborted) throw failure;
    }
  }

  async function follow(runId: string, threadId: string) {
    try {
      const response = await workspaceResponse("assistant", `runs/${runId}/events`);
      await consume(response, (name, data) => {
        if (name === "delta" && data.text) setStreaming((current) => current + data.text);
      });
    } catch {
      // The durable run status and its saved messages are still readable after a stream disconnects.
    }
    await syncThread(threadId);
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = draft.trim();
    if (!selected || !messages || !message || busy || assistantWorking) return;
    threadLoad.current?.abort();
    recentThreads.current.delete(selected);
    followLatest.current = true;
    setError("");
    setStreaming("");
    setPendingMessage(message);
    setDraft("");
    setOperation("reply");
    let accepted = false;
    try {
      const next = await workspaceRequest<Run>("assistant", `conversations/${selected}/runs`, { method: "POST", data: { message } });
      accepted = true;
      setThreads((rows) => {
        const thread = rows?.find(({ id }) => id === selected);
        return thread && rows
          ? [{ ...thread, title: next.conversation_title ?? thread.title }, ...rows.filter(({ id }) => id !== selected)]
          : rows;
      });
      setSnapshot((current) => ({
        ...(current ?? emptyThread),
        run: next,
        messages: [...(current?.messages ?? []), { id: next.id, role: "user", content: message, run_id: next.id }],
      }));
      setPendingMessage("");
      await follow(next.id, selected);
    } catch (failure) {
      if (!accepted) {
        setPendingMessage("");
        setDraft(draft);
      }
      setError(describe(failure));
    } finally {
      setOperation(undefined);
    }
  }

  async function retryFailedRun() {
    if (!selected || !run?.retryable || busy) return;
    threadLoad.current?.abort();
    recentThreads.current.delete(selected);
    followLatest.current = true;
    setError("");
    setStreaming("");
    setOperation("reply");
    try {
      const next = await workspaceRequest<Run>("assistant", `runs/${run.id}/retry`, { method: "POST" });
      setSnapshot((current) => ({
        ...(current ?? emptyThread),
        run: next,
        messages: (current?.messages ?? []).map((message) => message.role === "user" && message.run_id === run.id
          ? { ...message, run_id: next.id } : message),
      }));
      await follow(next.id, selected);
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setOperation(undefined);
    }
  }

  async function remove() {
    if (!selected) return;
    setOperation("thread");
    try {
      await workspaceResponse("assistant", `conversations/${selected}`, { method: "DELETE" });
      recentThreads.current.delete(selected);
      setThreads((current) => current?.filter((row) => row.id !== selected));
      focusNewThread.current = true;
      selectThread();
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setOperation(undefined);
    }
  }

  const untitled = new Map(threads?.filter(({ title }) => title === defaultTitle).reverse()
    .map(({ id }, index) => [id, index + 1]));
  const threadTitle = (thread: Conversation) => thread.title === defaultTitle
    ? (untitled.size > 1 ? `Untitled chat ${untitled.get(thread.id)}` : "Untitled chat")
    : thread.title;
  const active = threads?.find((row) => row.id === selected);
  const canSend = ready && !!selected && !!messages && !busy && !assistantWorking && !!draft.trim();
  const starting = !selected || (messages?.length === 0 && !busy && !assistantWorking && !error);
  const showTyping = assistantWorking && !streaming && !draft.trim();
  const loadingMessages = !!selected && !messages && !error;
  const runError = run?.status === "failed" ? run.label : "";
  const visibleError = error || (!busy ? runError : "");
  const canRetry = !busy && (!!run?.retryable || !!error);
  const directoryInMessages = messages?.some((message) => message.run_id === run?.id && message.doctor_directory);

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
        }} /> : loadingMessages ? <Loading className="min-h-full justify-center">Loading messages…</Loading> : <div className="grid gap-3">
          {run?.provider === "fixture" && <p role="status" className="w-fit rounded-lg bg-warning-wash px-2.5 py-1 text-xs text-warning-ink">Deterministic test fixture</p>}
          {(!!messages?.length || !!pendingMessage) && <ol className="grid gap-3" aria-label="Conversation messages">
            {messages?.map((entry) => <ChatBubble key={entry.id} entry={entry} />)}
            {pendingMessage && <ChatBubble entry={{ role: "user", content: pendingMessage }} pending />}
          </ol>}
          {assistantWorking && streaming && <div className="flex min-w-0 items-start gap-2.5">
            <AssistantAvatar />
            <p className="w-fit max-w-[80%] min-w-0 rounded-2xl rounded-ss-sm border border-edge bg-surface-raised px-4 py-2.5 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">{streaming}</p>
          </div>}
          {showTyping && <div role="status" className="flex items-center gap-2.5">
            <AssistantAvatar />
            <span className="sr-only">Care assistant is replying</span>
            <span aria-hidden="true" className="inline-flex h-8 items-center gap-1.5 rounded-2xl rounded-ss-sm border border-edge bg-surface-raised px-3 text-muted motion-safe:animate-pulse">
              <span className="size-1.5 rounded-full bg-current" />
              <span className="size-1.5 rounded-full bg-current" />
              <span className="size-1.5 rounded-full bg-current" />
            </span>
          </div>}
          {!pendingMessage && !assistantWorking && run?.tools.map((tool, index) => {
            if (tool.name === "list_doctors") {
              return !directoryInMessages && tool.status === "completed"
                ? <DoctorDirectory key={index} doctors={tool.items} /> : null;
            }
            return tool.items.length > 0 && <div className="care-record p-3" key={`${tool.name}-${index}`}>
              <h3 className="mb-2 text-sm font-semibold capitalize">{tool.name.replaceAll("_", " ")}{tool.transport === "mcp" ? " · MCP" : ""}</h3>
              <ul className="space-y-1 text-sm text-secondary">{tool.items.map((item, index) => <li key={item.id ?? index}>{[item.display_name ?? item.doctor_name, item.specialty, item.doctor_count === undefined ? undefined : `${item.doctor_count} ${item.doctor_count === 1 ? "doctor" : "doctors"}`, item.starts_at ? dateTime(item.starts_at) : undefined, item.status].filter(Boolean).join(" · ")}</li>)}</ul>
            </div>;
          })}
          {approvals.map((approval) => <ApprovalCard key={approval.id} approval={approval} onChange={(changed) => {
            if (selected) recentThreads.current.delete(selected);
            if (openThread.current !== selected) return;
            threadLoad.current?.abort();
            setSnapshot((current) => current && {
              ...current,
              approvals: current.approvals.map((row) => row.id === changed.id ? changed : row),
            });
          }} />)}
          {!busy && assistantWorking && <button className={`${secondaryClass} w-fit`} type="button" onClick={async () => {
            if (!run || !selected) return;
            setOperation("reply");
            setError("");
            try { await follow(run.id, selected); } catch (failure) { setError(describe(failure)); } finally { setOperation(undefined); }
          }}>Resume reply</button>}
        </div>}
        {visibleError && <div className="mt-3"><Failure message={visibleError} retry={canRetry ? () => {
          if (run?.retryable) void retryFailedRun();
          else {
            if (selected) recentThreads.current.delete(selected);
            setError("");
            setRetry((value) => value + 1);
          }
        } : undefined} /></div>}
      </div>
      {selected && <form method="post" onSubmit={send} className="shrink-0 border-t border-edge px-3 py-3 sm:px-5">
        <div className="care-transition flex min-w-0 items-end gap-2 rounded-2xl border border-edge-strong bg-surface-inset p-1 focus-within:border-accent-edge focus-within:ring-1 focus-within:ring-accent-edge">
          <label htmlFor="assistant-message" className="sr-only">Message</label>
          <textarea ref={composer} id="assistant-message" aria-describedby="assistant-keyboard-help" name="message" className="max-h-28 min-h-11 min-w-0 flex-1 resize-none px-3 py-2.5 text-base leading-6 text-foreground outline-none [field-sizing:content] placeholder:text-muted focus-visible:outline-none sm:text-sm"
            placeholder="Message CareCompanion" value={draft} onChange={(event) => setDraft(event.target.value)} rows={1} required maxLength={1800} readOnly={!!pendingMessage}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (canSend) event.currentTarget.form?.requestSubmit();
              }
            }} />
          {run && assistantWorking ? <button type="button" aria-label="Stop reply" title="Stop reply"
            className={`${secondaryClass} size-11 shrink-0 rounded-xl p-0`} onClick={async () => {
              try {
                await workspaceRequest("assistant", `runs/${run.id}/cancel`, { method: "POST" });
                await syncThread(selected);
              } catch (failure) { setError(describe(failure)); }
            }}>
            <Square className="size-3.5 fill-current" aria-hidden="true" />
          </button> : <button type="submit" aria-label="Send message" title="Send message" className={`${primaryClass} size-11 shrink-0 rounded-xl p-0`} disabled={!canSend}>
            <ArrowUp className="size-5" strokeWidth={2} aria-hidden="true" />
          </button>}
        </div>
        <p id="assistant-keyboard-help" className="sr-only sm:not-sr-only sm:mt-1.5 sm:px-1 sm:text-xs sm:text-muted">Enter to send · Shift + Enter for a new line</p>
      </form>}
    </section>
  </div>;
}
