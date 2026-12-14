"use client";

import { useState } from "react";

import { controlClass, Empty, Failure, Field, Loading, Pagination, Panel, primaryClass, secondaryClass, Status } from "../../components/workspace/WorkspaceUI";
import { workspaceRequest, type Page } from "../../lib/workspace-client";
import { dateTime, failureMessage, useRecord } from "./record-client";

type Metrics = {
  window_days: number; runs: number; completed: number; failed: number; cancelled: number; active: number;
  avg_latency_ms: number | null; input_tokens: number | null; output_tokens: number | null;
  token_samples: number; tool_calls: number; approval_counts: Record<string, number>;
  status_counts: Record<string, number>;
};
type Run = {
  id: string; status: string; provider: string; model: string; error_code: string | null;
  created_at: string; finished_at: string | null; latency_ms: number | null;
  input_tokens: number | null; output_tokens: number | null;
};
type RunDetail = Run & {
  approval_status: string | null;
  provider_attempts?: {
    provider: string; model: string; outcome: string; fallback: boolean; error_code?: string;
    http_status?: number | null; latency_ms?: number; input_tokens?: number | null; output_tokens?: number | null;
    retry_after_seconds?: number;
  }[];
  tools: { id: string; name: string; status: string; transport?: string | null; created_at: string; latency_ms: number | null }[];
};
type Audit = { id: string; action: string; entity_type: string | null; outcome: string; request_id: string | null; created_at: string };
type Evaluation = {
  total: number; passed: number; critical_total: number; critical_passed: number; scope: string;
  checks: { id: string; category: string; passed: boolean; critical: boolean }[];
};

const count = new Intl.NumberFormat();
const displayNumber = (value: number | null | undefined) => value == null ? "Unavailable" : count.format(value);
const latency = (value: number | null | undefined) => value == null ? "Unavailable" : `${displayNumber(value)} ms`;

function MetricsPanel({ revision, refresh }: { revision: number; refresh: () => void }) {
  const [windowDays, setWindowDays] = useState(30);
  const metrics = useRecord<Metrics>("records", `admin/metrics?window_days=${windowDays}`, revision);
  return <Panel>
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <h2 className="text-lg font-semibold">Assistant activity</h2>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Time window"><select className={controlClass} value={windowDays} onChange={(event) => setWindowDays(Number(event.target.value))}>
          <option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option>
        </select></Field>
        <button className={secondaryClass} type="button" onClick={refresh}>Refresh data</button>
      </div>
    </div>
    {!metrics ? <Loading>Loading metrics…</Loading> : metrics.error !== undefined
      ? <Failure message={metrics.error} retry={refresh} /> : <>
        <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["Runs", displayNumber(metrics.data.runs)],
            ["Completed", displayNumber(metrics.data.completed)],
            ["Failed", displayNumber(metrics.data.failed)],
            ["Cancelled", displayNumber(metrics.data.cancelled)],
            ["Active", displayNumber(metrics.data.active)],
            ["Tool calls", displayNumber(metrics.data.tool_calls)],
            ["Average latency", latency(metrics.data.avg_latency_ms)],
            ["Runs with token counts", displayNumber(metrics.data.token_samples)],
            ["Input tokens", displayNumber(metrics.data.input_tokens)],
            ["Output tokens", displayNumber(metrics.data.output_tokens)],
          ].map(([label, value]) => <div className="rounded-lg border border-edge p-3" key={label}>
            <dt className="text-sm text-muted">{label}</dt><dd className="font-semibold tabular-nums text-foreground">{value}</dd>
          </div>)}
        </dl>
        {Object.keys(metrics.data.approval_counts).length > 0 && <div className="mt-4">
          <h3 className="mb-2 text-sm font-semibold">Approval outcomes</h3>
          <dl className="flex flex-wrap gap-3">
            {Object.entries(metrics.data.approval_counts).map(([status, amount]) => <div className="flex items-center gap-1.5" key={status}>
              <dt><Status value={status} /></dt><dd className="text-sm tabular-nums">{displayNumber(amount)}</dd>
            </div>)}
          </dl>
        </div>}
      </>}
  </Panel>;
}

function RunDetails({ id, revision, refresh }: { id: string; revision: number; refresh: () => void }) {
  const state = useRecord<RunDetail>("records", `admin/agent-runs/${id}`, revision);
  if (!state) return <Loading>Loading run trace…</Loading>;
  if (state.error !== undefined) return <Failure message={state.error} retry={refresh} />;
  const run = state.data;
  return <div className="min-w-0">
    <Panel title="Run trace">
      <p className="mb-3 break-all text-xs text-muted">{run.id}</p>
      <dl className="mb-5 grid gap-3 text-sm sm:grid-cols-2">
        <div><dt>Status</dt><dd><Status value={run.status} /></dd></div>
        <div><dt>Model</dt><dd className="break-words">{run.model}</dd></div>
        <div><dt>Provider</dt><dd>{run.provider}</dd></div>
        <div><dt>Duration</dt><dd>{latency(run.latency_ms)}</dd></div>
        <div><dt>Start</dt><dd>{dateTime(run.created_at)}</dd></div>
        {run.finished_at && <div><dt>Finish</dt><dd>{dateTime(run.finished_at)}</dd></div>}
        <div><dt>Input tokens</dt><dd>{displayNumber(run.input_tokens)}</dd></div>
        <div><dt>Output tokens</dt><dd>{displayNumber(run.output_tokens)}</dd></div>
        {run.approval_status && <div><dt>Approval</dt><dd><Status value={run.approval_status} /></dd></div>}
        {run.error_code && <div><dt>Error</dt><dd>{run.error_code.replaceAll("_", " ")}</dd></div>}
      </dl>
      {!!run.provider_attempts?.length && <div className="mb-5">
        <h3 className="mb-2 font-semibold">Model attempts</h3>
        <ol className="divide-y divide-edge">
          {run.provider_attempts.map((attempt, index) => <li key={index} className="space-y-1 py-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="break-all font-medium">{attempt.provider} · {attempt.model}</span>
              <Status value={attempt.outcome} />
              {attempt.fallback && <span className="text-xs font-semibold text-accent-ink">Fallback</span>}
            </div>
            <p className="text-xs text-muted">{[
              attempt.latency_ms == null ? null : latency(attempt.latency_ms),
              attempt.error_code?.replaceAll("_", " "),
              attempt.http_status ? `HTTP ${attempt.http_status}` : null,
              attempt.retry_after_seconds ? `Upstream retry after ${count.format(attempt.retry_after_seconds)} s` : null,
              attempt.input_tokens != null && attempt.output_tokens != null
                ? `${displayNumber(attempt.input_tokens)} in / ${displayNumber(attempt.output_tokens)} out tokens` : null,
            ].filter(Boolean).join(" · ")}</p>
          </li>)}
        </ol>
      </div>}
      <h3 className="mb-2 font-semibold">Tool calls</h3>
      {run.tools.length ? <ul className="divide-y divide-edge">
        {run.tools.map((tool) => <li className="flex flex-wrap items-center gap-2 py-2 text-sm" key={tool.id}>
          <span className="break-words font-medium">{tool.name}</span>
          <Status value={tool.status} />
          {tool.transport === "mcp" && <span className="text-xs font-semibold text-accent-ink">MCP</span>}
          <span className="text-muted">{latency(tool.latency_ms)}</span>
        </li>)}
      </ul> : <Empty>This run has no recorded tool calls.</Empty>}
    </Panel>
  </div>;
}

function RunHistory({ revision, refresh }: { revision: number; refresh: () => void }) {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string>();
  const state = useRecord<Page<Run>>("records", `admin/agent-runs?page=${page}&limit=12`, revision);

  return <div className={selected ? "grid gap-5 xl:grid-cols-2" : ""}>
    <Panel title="Recent runs">
      {!state ? <Loading>Loading runs…</Loading> : state.error !== undefined
        ? <Failure message={state.error} retry={refresh} /> : <>
          {!state.data.items.length && <Empty>No assistant runs recorded.</Empty>}
          <ul className="divide-y divide-edge">
            {state.data.items.map((run) => <li key={run.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="break-words text-sm font-medium">{run.model} <Status value={run.status} /></p>
                <p className="text-xs text-muted">{dateTime(run.created_at)}</p>
              </div>
              <button className={secondaryClass} type="button" onClick={() => setSelected(run.id)} aria-pressed={run.id === selected}>View trace</button>
            </li>)}
          </ul>
          <Pagination page={page} limit={state.data.limit} total={state.data.total} change={setPage} />
        </>}
    </Panel>
    {selected && <RunDetails id={selected} revision={revision} refresh={refresh} />}
  </div>;
}

function AuditHistory({ revision, refresh }: { revision: number; refresh: () => void }) {
  const [page, setPage] = useState(1);
  const state = useRecord<Page<Audit>>("records", `admin/audit-logs?page=${page}&limit=12`, revision);
  return <Panel title="Audit events">
    {!state ? <Loading>Loading audit events…</Loading> : state.error !== undefined
      ? <Failure message={state.error} retry={refresh} /> : <>
        {!state.data.items.length && <Empty>No audit events recorded.</Empty>}
        <ul className="divide-y divide-edge">
          {state.data.items.map((entry) => <li className="py-2 text-sm" key={entry.id}>
            <div className="flex flex-wrap items-center justify-between gap-2"><p className="break-words font-semibold">{entry.action}</p><Status value={entry.outcome} /></div>
            <p className="text-muted">{dateTime(entry.created_at)}{entry.entity_type ? ` · ${entry.entity_type}` : ""}</p>
            {entry.request_id && <p className="break-all text-xs text-muted">Request {entry.request_id}</p>}
          </li>)}
        </ul>
        <Pagination page={page} limit={state.data.limit} total={state.data.total} change={setPage} />
      </>}
  </Panel>;
}

function EvaluationPanel() {
  const [result, setResult] = useState<{ busy?: boolean; data?: Evaluation; error?: string }>({});
  async function run() {
    setResult({ busy: true });
    try {
      setResult({ data: await workspaceRequest<Evaluation>("records", "admin/evaluations/run", { method: "POST" }) });
    } catch (error) {
      setResult({ error: failureMessage(error) });
    }
  }

  return <Panel title="Regression evaluations">
    <p className="mb-3 text-sm text-secondary">Run deterministic checks against fictional cases using the application’s rules.</p>
    <button className={primaryClass} type="button" disabled={result.busy} onClick={run}>{result.busy ? "Running evaluations…" : "Run evaluations"}</button>
    {result.error && <div className="mt-3"><Failure message={result.error} /></div>}
    {result.data && <div className="mt-4 space-y-3">
      <p role="status" className="text-sm font-semibold">{result.data.passed} of {result.data.total} passed. {result.data.critical_passed} of {result.data.critical_total} critical checks passed.</p>
      {result.data.scope && <p className="text-sm text-muted">{result.data.scope}</p>}
      <details>
        <summary className="cursor-pointer font-medium text-accent-ink">View individual results</summary>
        <ul className="mt-2 grid gap-2 sm:grid-cols-2">
          {result.data.checks.map((check) => <li className="flex flex-wrap items-center gap-2 rounded-lg border border-edge p-2 text-sm" key={check.id}>
            <span className="break-words">{check.id}</span><Status value={check.passed ? "passed" : "failed"} />
            {check.critical && <span className="text-xs text-muted">Critical</span>}
          </li>)}
        </ul>
      </details>
    </div>}
  </Panel>;
}

export function MonitoringWorkspace() {
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((value) => value + 1);
  return <div className="grid gap-5">
    <MetricsPanel revision={revision} refresh={refresh} />
    <RunHistory revision={revision} refresh={refresh} />
    <AuditHistory revision={revision} refresh={refresh} />
    <EvaluationPanel />
  </div>;
}
