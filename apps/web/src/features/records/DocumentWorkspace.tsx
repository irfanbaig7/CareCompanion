"use client";

import { FileText } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";

import { controlClass, Empty, EmptyState, Failure, Field, Loading, Pagination, Panel, primaryClass, secondaryClass, Status } from "../../components/workspace/WorkspaceUI";
import { workspaceRequest, workspaceResponse, type Page } from "../../lib/workspace-client";
import { dateTime, failureMessage, useRecord } from "./record-client";

type Summary = {
  title: string | null; discharge_date: string | null; follow_up_date: string | null;
  follow_up_at: string | null; instructions: string[]; department: string | null; contact: string | null;
  plain_language: string | null; source_pages: number[]; review_status: string; published_at: string | null;
};
type Document = {
  id: string; patient_id: string; filename: string; size_bytes: number; status: string;
  version: number; page_count: number | null; error_code: string | null; created_at: string; updated_at: string;
  summary: Summary | null;
};
type AssignedPatient = { id: string; patient_number: string; display_name: string };
type Action = { busy?: boolean; error?: string; success?: string };

function DocumentUpload({ refresh }: { refresh: () => void }) {
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [action, setAction] = useState<Action>({});
  const patients = useRecord<Page<AssignedPatient>>("records", `documents/patients?page=${page}&limit=25`, retry);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get("file");
    if (!(file instanceof File) || !file.size || file.size > 10 * 1024 * 1024 || !/\.pdf$/i.test(file.name)) {
      setAction({ error: "Choose a PDF of 10 MB or less." });
      return;
    }
    data.set("synthetic_confirmed", "true");
    setAction({ busy: true });
    try {
      await workspaceRequest<Document>("records", "documents", { method: "POST", data });
      form.reset();
      setAction({ success: "PDF uploaded. Select it to extract and review a summary." });
      refresh();
    } catch (error) {
      setAction({ error: failureMessage(error) });
    }
  }

  return <Panel title="Upload a synthetic PDF">
    {!patients ? <Loading>Loading assigned patients…</Loading> : patients.error !== undefined
      ? <Failure message={patients.error} retry={() => setRetry((value) => value + 1)} /> : <>
        {patients.data.items.length ? <form className="space-y-3" onSubmit={upload} aria-busy={action.busy}>
          <Field label="Assigned patient"><select className={controlClass} name="patient_id" required defaultValue="">
            <option value="">Choose a patient</option>
            {patients.data.items.map((patient) => <option key={patient.id} value={patient.id}>{patient.display_name} · {patient.patient_number}</option>)}
          </select></Field>
          <Field label="Discharge PDF"><input type="file" name="file" accept="application/pdf,.pdf" className={controlClass} required /></Field>
          <label className="flex items-start gap-2 text-sm text-secondary">
            <input type="checkbox" required className="mt-0.5 accent-accent" />
            <span>I confirm this file contains fictional patient information only.</span>
          </label>
          {action.error && <Failure message={action.error} />}
          {action.success && <p role="status" className="text-sm text-accent-ink">{action.success}</p>}
          <button className={primaryClass} type="submit" disabled={action.busy}>{action.busy ? "Uploading…" : "Upload PDF"}</button>
        </form> : <Empty>Assign this clinician to a patient before uploading a document.</Empty>}
        <Pagination page={page} change={setPage} total={patients.data.total} limit={patients.data.limit} />
      </>}
  </Panel>;
}

function SourcePdf({ id, filename, sourcePage }: { id: string; filename: string; sourcePage?: number }) {
  const [result, setResult] = useState<{ url?: string; error?: string }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    workspaceResponse("records", `documents/${id}/download`, { signal: controller.signal })
      .then((response) => {
        if (response.headers.get("content-type")?.split(";")[0] !== "application/pdf") {
          throw new Error("The original PDF is unavailable.");
        }
        return response.blob();
      })
      .then((blob) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setResult({ url });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setResult({ error: failureMessage(error) });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, retry]);

  return <Panel title="Original PDF">
    {result?.url ? <>
      <div className="mb-3 flex flex-wrap gap-2">
        <a className={secondaryClass} href={result.url} download={filename}>Download PDF</a>
        <a className={secondaryClass} href={`${result.url}#page=${sourcePage ?? 1}`} target="_blank" rel="noreferrer">Open PDF in a new tab</a>
      </div>
      <iframe key={sourcePage ?? 1} src={`${result.url}#page=${sourcePage ?? 1}`} title="Original discharge PDF" className="h-[32rem] w-full rounded-lg border border-edge" />
    </> : result?.error ? <Failure message={result.error} retry={() => {
      setResult(undefined);
      setRetry((value) => value + 1);
    }} /> : <Loading>Loading the original PDF…</Loading>}
  </Panel>;
}

function localDateTime(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.valueOf() - offset).toISOString().slice(0, 16);
}

function ReviewForm({ document, onSave, busy }: {
  document: Document; onSave: (data: object) => void; busy: boolean;
}) {
  const summary = document.summary;
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const field = (name: string) => String(values.get(name) ?? "").trim() || null;
    const followUp = field("follow_up_at");
    onSave({
      version: document.version,
      title: field("title"),
      discharge_date: field("discharge_date"),
      follow_up_date: field("follow_up_date"),
      follow_up_at: followUp ? new Date(followUp).toISOString() : null,
      instructions: field("instructions")?.split("\n").map((value) => value.trim()).filter(Boolean) ?? [],
      department: field("department"),
      contact: field("contact"),
      plain_language: field("plain_language"),
      source_pages: field("source_pages")?.split(",").map((value) => Number(value.trim())) ?? [],
    });
  }

  return <form className="space-y-3" onSubmit={save}>
    <p className="text-sm text-secondary">Compare each field with the original before saving. Preserve the source wording for instructions and leave undocumented fields empty.</p>
    <Field label="Document title"><input className={controlClass} name="title" defaultValue={summary?.title ?? ""} maxLength={200} /></Field>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Discharge date"><input className={controlClass} name="discharge_date" type="date" defaultValue={summary?.discharge_date ?? ""} /></Field>
      <Field label="Follow-up date"><input className={controlClass} name="follow_up_date" type="date" defaultValue={summary?.follow_up_date ?? ""} /></Field>
    </div>
    <Field label="Follow-up date and time, if documented"><input className={controlClass} name="follow_up_at" type="datetime-local" defaultValue={localDateTime(summary?.follow_up_at)} /></Field>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Department"><input className={controlClass} name="department" defaultValue={summary?.department ?? ""} maxLength={160} /></Field>
      <Field label="Contact"><input className={controlClass} name="contact" defaultValue={summary?.contact ?? ""} maxLength={180} /></Field>
    </div>
    <Field label="Original instructions, one per line"><textarea className={controlClass} name="instructions" defaultValue={summary?.instructions.join("\n") ?? ""} rows={4} maxLength={48_039} /></Field>
    <Field label="Plain-language summary"><textarea className={controlClass} name="plain_language" defaultValue={summary?.plain_language ?? ""} rows={5} maxLength={3000} /></Field>
    <Field label="Source page numbers, separated by commas"><input className={controlClass} name="source_pages" defaultValue={summary?.source_pages.join(", ") ?? ""} pattern="[0-9]+(, *[0-9]+)*" required /></Field>
    <button className={primaryClass} type="submit" disabled={busy}>Save reviewed summary</button>
  </form>;
}

function SummaryReadOnly({ summary, setSourcePage }: { summary: Summary; setSourcePage: (page: number) => void }) {
  const fields: [string, ReactNode][] = [
    ["Discharge date", summary.discharge_date],
    ["Follow-up", summary.follow_up_at ? dateTime(summary.follow_up_at) : summary.follow_up_date],
    ["Department", summary.department],
    ["Contact", summary.contact],
  ];
  return <div className="space-y-4 text-sm text-secondary">
    {summary.title && <p className="font-semibold">{summary.title}</p>}
    {summary.plain_language && <p className="whitespace-pre-wrap break-words leading-relaxed">{summary.plain_language}</p>}
    <dl className="grid gap-3 sm:grid-cols-2">{fields.filter(([, value]) => value).map(([label, value]) =>
      <div key={label}><dt className="text-muted">{label}</dt><dd className="break-words font-medium">{value}</dd></div>,
    )}</dl>
    {summary.instructions.length > 0 && <div>
      <h3 className="mb-2 font-semibold">Original instructions</h3>
      <ul className="list-disc space-y-1 pl-5">{summary.instructions.map((instruction, index) => <li key={index} className="break-words">{instruction}</li>)}</ul>
    </div>}
    {summary.source_pages.length > 0 && <div className="flex flex-wrap gap-2">
      {summary.source_pages.map((page) => <button className={secondaryClass} key={page} type="button" onClick={() => setSourcePage(page)}>View source page {page}</button>)}
    </div>}
    {summary.published_at && <p className="text-muted">Published {dateTime(summary.published_at)}</p>}
  </div>;
}

function DocumentDetails({ id, doctor, firstPage, revision, refresh }: {
  id: string; doctor: boolean; firstPage?: number; revision: number; refresh: () => void;
}) {
  const [sourcePage, setSourcePage] = useState(firstPage);
  const [action, setAction] = useState<Action>({});
  const [now, setNow] = useState(() => Date.now());
  const state = useRecord<Document>("records", `documents/${id}`, revision);
  if (!state) return <Loading>Loading discharge record…</Loading>;
  if (state.error !== undefined) return <Failure message={state.error} retry={refresh} />;
  const document = state.data;
  const summary = document.summary;
  const editing = doctor && ["review_required", "failed"].includes(document.status);
  const staleExtraction = document.status === "processing" && now - new Date(document.updated_at).valueOf() > 120_000;
  const extractable = doctor && (document.status === "uploaded" || staleExtraction || (document.status === "failed" && document.error_code !== "unreadable_pdf"));
  async function mutate(operation: "extract" | "summary" | "publish", data: object = { version: document.version }) {
    setAction({ busy: true });
    try {
      const updated = await workspaceRequest<Document>("records", `documents/${id}/${operation}`, { method: operation === "summary" ? "PATCH" : "POST", data });
      const success = operation === "publish" ? "Document published to the patient."
        : operation === "summary" ? "Clinician review saved."
        : updated.status === "review_required" ? "Draft extracted and ready for review." : undefined;
      setAction({ success });
      refresh();
    } catch (error) {
      setAction({ error: failureMessage(error) });
    }
  }

  return <div className="grid gap-5 xl:grid-cols-2">
    <div className="min-w-0"><SourcePdf id={id} filename={document.filename} sourcePage={sourcePage} /></div>
    <div className="min-w-0">
      <Panel title={doctor ? "Clinician review" : "Reviewed discharge summary"}>
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm text-muted">
          <Status value={document.status} />
          <span>{document.page_count ? `${document.page_count} PDF pages` : document.filename}</span>
        </div>
        {document.error_code === "unreadable_pdf" && <p className="mb-3 text-sm text-secondary">This PDF has no readable text. Review the original and enter the documented details manually.</p>}
        {document.error_code && document.error_code !== "unreadable_pdf" && <Failure message={`Extraction status: ${document.error_code.replaceAll("_", " ")}.`} />}
        {action.error && <div className="mb-3"><Failure message={action.error} retry={refresh} /></div>}
        {action.success && <p role="status" className="mb-3 text-sm text-accent-ink">{action.success}</p>}
        {extractable && <button className={primaryClass} type="button" disabled={action.busy} onClick={() => mutate("extract")}>{staleExtraction ? "Retry stalled extraction" : "Extract draft"}</button>}
        {doctor && document.status === "processing" && <button className={secondaryClass} type="button" onClick={() => {
          setNow(Date.now());
          refresh();
        }}>Check extraction status</button>}
        {editing && <ReviewForm key={document.version} document={document} busy={!!action.busy} onSave={(data) => mutate("summary", data)} />}
        {editing && summary?.review_status === "reviewed" && <form className="mt-5 space-y-3 border-t border-edge pt-4" onSubmit={(event) => {
          event.preventDefault();
          void mutate("publish");
        }}>
          <label className="flex items-start gap-2 text-sm text-secondary">
            <input type="checkbox" required className="mt-0.5 accent-accent" />
            <span>I reviewed the saved summary against the source PDF and approve it for the patient.</span>
          </label>
          <button type="submit" className={primaryClass} disabled={action.busy}>Publish reviewed document</button>
        </form>}
        {document.status === "published" && summary && <SummaryReadOnly summary={summary} setSourcePage={setSourcePage} />}
        {editing && summary && summary.source_pages.length > 0 && <div className="mt-3 flex flex-wrap gap-2">
          {summary.source_pages.map((page) => <button key={page} type="button" className={secondaryClass} onClick={() => setSourcePage(page)}>View source page {page}</button>)}
        </div>}
      </Panel>
    </div>
  </div>;
}

export function DocumentWorkspace({ doctor, documentId, sourcePage }: {
  doctor: boolean; documentId?: string; sourcePage?: number;
}) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((value) => value + 1);
  const records = useRecord<Page<Document>>("records", `documents?page=${page}`, revision);
  const base = `/dashboard/${doctor ? "doctor" : "patient"}/documents`;

  return <div className="space-y-5">
    <div className={doctor ? "grid gap-5 lg:grid-cols-2" : ""}>
      <Panel title={doctor ? "Assigned patient documents" : "Your published documents"} className="w-full">
        {!records ? <Loading>Loading documents…</Loading> : records.error !== undefined
          ? <Failure message={records.error} retry={refresh} /> : <>
            {!records.data.items.length && (doctor ? <Empty>No documents are available for your assigned patients.</Empty>
              : <EmptyState icon={FileText} title="No discharge documents yet">Your reviewed discharge documents will appear here after publication.</EmptyState>)}
            <ul className="divide-y divide-edge">
              {records.data.items.map((document) => <li key={document.id} className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0">
                <div>
                  <Link href={`${base}?document=${document.id}`} aria-current={document.id === documentId ? "true" : undefined} className="break-all text-sm font-semibold text-accent-ink underline-offset-4 hover:underline">
                    {document.summary?.title ?? document.filename}
                  </Link>
                  <p className="text-xs text-muted">{dateTime(document.created_at)}</p>
                </div>
                <Status value={document.status} />
              </li>)}
            </ul>
            <Pagination page={page} limit={records.data.limit} total={records.data.total} change={setPage} />
          </>}
      </Panel>
      {doctor && <DocumentUpload refresh={refresh} />}
    </div>
    {documentId && <DocumentDetails key={`${documentId}:${sourcePage ?? 1}`} id={documentId} doctor={doctor} firstPage={sourcePage} revision={revision} refresh={refresh} />}
  </div>;
}
