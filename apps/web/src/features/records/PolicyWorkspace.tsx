"use client";

import { ArrowRight, BookOpen } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";

import { controlClass, Empty, Failure, Field, Loading, Pagination, Panel, primaryClass, secondaryClass, Status } from "../../components/workspace/WorkspaceUI";
import type { Role } from "../../lib/auth-shared";
import { workspaceResponse, type Page } from "../../lib/workspace-client";
import { dateTime, failureMessage, useRecord } from "./record-client";

type PolicySource = { id: string; text: string; page: number | null; section: string | null };
type Policy = {
  id: string; title: string; version: string; status: string; audience: string;
  filename: string; effective_at: string | null; published_at: string | null;
  chunk_count: number; error_code: string | null;
};
type PolicyDetails = Policy & { source?: PolicySource; sources?: PolicySource[] };
type PolicyAction = "ingest" | "publish" | "archive";

function versionLabel(version: string) {
  const numeric = /^(?:fictional-)?v?(\d+)(\.\d+(?:\.\d+)*)?$/i.exec(version);
  return numeric ? `v${numeric[1]}${numeric[2] ?? ".0"}` : version;
}

function sourceLocation(source: PolicySource) {
  return [source.section, source.page ? `Page ${source.page}` : ""].filter(Boolean).join(" · ");
}

function PolicyDetailsPanel({ policyId, chunkId, admin, revision, refresh }: {
  policyId: string; chunkId?: string; admin: boolean; revision: number; refresh: () => void;
}) {
  const path = admin ? `admin/policies/${policyId}/status` : `policies/${policyId}${chunkId ? `?chunk=${chunkId}` : ""}`;
  const state = useRecord<PolicyDetails>("records", path, revision);
  if (!state) return <Loading>Loading policy details…</Loading>;
  if (state.error !== undefined) return <Failure message={state.error} retry={refresh} />;
  const { data } = state;
  const sources = data.source ? [data.source] : (data.sources ?? []);
  return <Panel title={data.title}>
    <div className="mb-4 flex flex-wrap items-center gap-2 text-sm text-muted">
      <span className="rounded-full bg-surface-raised px-2.5 py-1 text-xs">{admin ? data.version : versionLabel(data.version)}</span><Status value={data.status} />
      {data.effective_at && <span>Effective {dateTime(data.effective_at)}</span>}
    </div>
    {data.error_code && <Failure message={`Policy indexing status: ${data.error_code.replaceAll("_", " ")}.`} />}
    {sources.length > 0 ? <div className="space-y-3">
      {sources.map((source) => <article key={source.id} className="rounded-lg border border-edge bg-surface-inset p-4">
        {sourceLocation(source) && <h3 className="mb-1 text-sm font-semibold">{sourceLocation(source)}</h3>}
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-secondary">{source.text}</p>
      </article>)}
    </div> : <p className="text-sm text-muted">{data.chunk_count} indexed sections</p>}
  </Panel>;
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("The policy file could not be read."));
    reader.onload = () => {
      if (typeof reader.result !== "string" || !reader.result.includes(",")) {
        reject(new Error("The policy file could not be read."));
        return;
      }
      resolve(reader.result.slice(reader.result.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

function PolicyUpload({ complete }: { complete: () => void }) {
  const [state, setState] = useState<{ busy?: boolean; error?: string; success?: string }>({});

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const file = fields.get("file");
    if (!(file instanceof File) || !file.size || file.size > 2_000_000) {
      setState({ error: "Choose a PDF, TXT, or Markdown file up to 2 MB." });
      return;
    }
    setState({ busy: true });
    try {
      const effective = String(fields.get("effective_at") || "");
      await workspaceResponse("records", "admin/policies", {
        method: "POST",
        data: {
          title: String(fields.get("title")),
          version: String(fields.get("version")),
          audience: String(fields.get("audience")),
          filename: file.name,
          content_base64: await readFile(file),
          ...(effective ? { effective_at: new Date(effective).toISOString() } : {}),
        },
      });
      form.reset();
      setState({ success: "Policy uploaded. Index it before publishing." });
      complete();
    } catch (error) {
      setState({ error: failureMessage(error) });
    }
  }

  return <Panel title="Upload a policy">
    <form onSubmit={submit} className="space-y-3" aria-busy={state.busy}>
      <Field label="Policy title"><input className={controlClass} name="title" required maxLength={160} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Version"><input className={controlClass} name="version" defaultValue="1" maxLength={32} pattern="[a-zA-Z0-9._\-]+" required /></Field>
        <Field label="Audience"><select className={controlClass} name="audience">
          <option value="all">All roles</option><option value="patient">Patients</option><option value="staff">Care team</option>
        </select></Field>
      </div>
      <Field label="Effective date and time (optional)"><input className={controlClass} name="effective_at" type="datetime-local" /></Field>
      <Field label="Policy file"><input className={controlClass} name="file" type="file" accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown" required /></Field>
      {state.error && <Failure message={state.error} />}
      {state.success && <p role="status" className="text-sm text-accent-ink">{state.success}</p>}
      <button type="submit" className={primaryClass} disabled={state.busy}>{state.busy ? "Uploading…" : "Upload policy"}</button>
    </form>
  </Panel>;
}

export function PolicyWorkspace({ role, policyId, chunkId }: {
  role: Role; policyId?: string; chunkId?: string;
}) {
  const admin = role === "admin";
  const base = `/dashboard/${role}/policies`;
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [action, setAction] = useState<{ id?: string; error?: string; success?: string }>({});
  const refresh = () => setRevision((current) => current + 1);
  const path = `${admin ? "admin/" : ""}policies?page=${page}`;
  const policies = useRecord<Page<Policy>>("records", path, revision);

  async function change(policy: Policy, operation: PolicyAction) {
    setAction({ id: policy.id });
    try {
      await workspaceResponse("records", `admin/policies/${policy.id}/${operation}`, { method: "POST" });
      setAction({ success: operation === "ingest" ? "Indexing request submitted." : (operation === "archive" ? "Policy archived." : "Policy published.") });
      refresh();
    } catch (error) {
      setAction({ error: failureMessage(error) });
    }
  }

  return <div className={`grid w-full gap-5 ${policyId ? "xl:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]" : ""}`}>
    <div className="grid content-start gap-5">
      <Panel title={admin ? "Policy library" : "Published policies"}>
        {admin && <button type="button" className={`${secondaryClass} mb-3`} onClick={refresh}>Refresh policies</button>}
        {action.error && <Failure message={action.error} />}
        {action.success && <p role="status" className="mb-2 text-sm text-accent-ink">{action.success}</p>}
        {!policies ? <Loading>Loading policies…</Loading> : policies.error !== undefined
          ? <Failure message={policies.error} retry={refresh} /> : <>
            {!policies.data.items.length && <Empty>{admin ? "No policy versions have been uploaded." : "No policies are published for your workspace."}</Empty>}
            <ul className={admin ? "divide-y divide-edge" : "grid gap-2.5"}>
              {policies.data.items.map((policy) => admin ? <li key={policy.id} className="space-y-2 py-3 first:pt-0">
                <Link href={`${base}?policy=${policy.id}`} className="text-sm font-semibold text-accent-ink underline-offset-4 hover:underline" aria-current={policy.id === policyId ? "true" : undefined}>{policy.title}</Link>
                <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
                  <span>Version {policy.version}</span><Status value={policy.status} />
                  {admin && <span>{policy.audience === "all" ? "All roles" : policy.audience === "patient" ? "Patients" : "Care team"}</span>}
                </div>
                {admin && <div className="flex flex-wrap gap-2">
                  {["draft", "failed"].includes(policy.status) && <button type="button" className={secondaryClass} disabled={!!action.id} onClick={() => change(policy, "ingest")}>Index policy</button>}
                  {policy.status === "ready" && <button type="button" className={primaryClass} disabled={!!action.id} onClick={() => change(policy, "publish")}>Publish</button>}
                  {policy.status === "published" && <button type="button" className={secondaryClass} disabled={!!action.id} onClick={() => change(policy, "archive")}>Archive</button>}
                </div>}
              </li> : <li key={policy.id}>
                <Link href={`${base}?policy=${policy.id}`} aria-current={policy.id === policyId ? "true" : undefined}
                  className={`care-record spatial-tile care-transition flex min-h-16 items-center gap-3 p-3 ${policy.id === policyId ? "ring-1 ring-accent-edge" : ""}`}>
                  <span className="spatial-icon size-9 text-accent-ink"><BookOpen className="size-4" aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold wrap-anywhere">{policy.title}</p>
                    <p className="mt-1 text-xs text-muted">{versionLabel(policy.version)}</p>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-2 text-sm font-medium text-accent-ink">
                    <span className="hidden sm:inline" aria-hidden="true">Read</span><ArrowRight className="size-4" aria-hidden="true" />
                  </span>
                </Link>
              </li>)}
            </ul>
            <Pagination page={page} limit={policies.data.limit} total={policies.data.total} change={setPage} />
          </>}
      </Panel>
      {admin && <PolicyUpload complete={refresh} />}
    </div>
    {policyId && <div className="min-w-0">
      <PolicyDetailsPanel policyId={policyId} chunkId={chunkId} admin={admin} revision={revision} refresh={refresh} />
    </div>}
  </div>;
}
