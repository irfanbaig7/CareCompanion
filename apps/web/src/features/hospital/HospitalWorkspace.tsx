"use client";

import { CalendarDays, ChevronDown, CircleHelp, Receipt, Stethoscope } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";

import { Avatar, Empty, EmptyState, Failure, Field, Loading, Pagination, Panel, Spinner, Status, controlClass, ghostClass, primaryClass, secondaryClass } from "../../components/workspace/WorkspaceUI";
import { isUpcomingAppointment, type Appointment } from "../../lib/appointments";
import type { UserView } from "../../lib/auth-shared";
import { useClientReady } from "../../lib/use-client-ready";
import { workspaceRequest, workspaceResponse, type Page } from "../../lib/workspace-client";

export type HospitalSection = "patients" | "doctors" | "appointments" | "schedule" | "billing" | "support" | "administration";
type Patient = { id: string; patient_number: string; display_name: string; email: string; date_of_birth: string | null; contact: string | null };
type Doctor = { id: string; department_id: string; display_name: string; department: string; specialty: string; active: boolean };
type Slot = { id: string; starts_at: string; ends_at: string; active: boolean };
type Bill = { id: string; bill_number: string; status: string; total: string; items: { id: string; description: string; quantity: number; unit_amount: string }[] };
type Ticket = { id: string; subject: string; description: string; category: string; status: string; priority: string; assigned_to: string | null; events?: { id: string; event_type: string; note: string; created_at: string }[] };
type Department = { id: string; name: string; active: boolean };
type Account = { id: string; display_name: string; role: string; active: boolean };

const dateTime = (value: string) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
const message = (error: unknown) => error instanceof Error ? error.message : "The request failed.";
const value = (form: FormData, name: string) => String(form.get(name) ?? "");
const blankToNull = (form: FormData, name: string) => value(form, name).trim() || null;
const today = () => new Date().toISOString().slice(0, 10);

function readHospital<T>(path: string, signal: AbortSignal) {
  return workspaceRequest<T>("hospital", path, { signal });
}

async function readOptions<T extends { id: string }>(path: string, signal: AbortSignal): Promise<T[]> {
  const prefix = `${path}${path.includes("?") ? "&" : "?"}limit=50&page=`;
  const items = new Map<string, T>();
  for (let page = 1; ; page += 1) {
    const response = await readHospital<Page<T>>(`${prefix}${page}`, signal);
    for (const item of response.items) items.set(item.id, item);
    if (page * response.limit >= response.total || !response.items.length) return [...items.values()];
  }
}

function useRemote<T>(path: string, version = 0, keepPrevious = false, read = readHospital<T>) {
  const key = `${path}:${version}`;
  const [snapshot, setSnapshot] = useState<{ key: string; path: string; data?: T; error?: string }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    read(path, controller.signal).then((data) => {
      if (!controller.signal.aborted) setSnapshot({ key, path, data });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setSnapshot({ key, path, error: message(error) });
    });
    return () => controller.abort();
  }, [path, key, read]);
  return snapshot?.key === key || (keepPrevious && snapshot?.path === path && snapshot.data)
    ? snapshot : undefined;
}

function useOptions<T extends { id: string }>(path: string, version = 0) {
  return useRemote(path, version, false, readOptions<T>);
}

function Results<T>({ path, version, empty, children }: {
  path: string; version: number; empty: ReactNode; children: (rows: T[]) => ReactNode;
}) {
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const state = useRemote<Page<T>>(`${path}${path.includes("?") ? "&" : "?"}page=${page}&limit=12`, version + retry);
  if (!state) return <Loading />;
  if (state.error) return <Failure message={state.error} retry={() => setRetry((n) => n + 1)} />;
  if (!state.data) return <Failure message="The response was unavailable." />;
  return <>{state.data.items.length ? children(state.data.items) : typeof empty === "string" ? <Empty>{empty}</Empty> : empty}
    <Pagination page={page} limit={state.data.limit} total={state.data.total} change={setPage} /></>;
}

function ActionForm({ submit, label, children, done, reset = true }: {
  submit: (data: FormData) => Promise<unknown>; label: string; children?: ReactNode; done: () => void; reset?: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const disabled = !useClientReady() || saving;
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  async function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    setSaving(true);
    setSuccess(false);
    setError("");
    try {
      await submit(new FormData(form));
      if (reset) form.reset();
      setSuccess(true);
      done();
    } catch (failure) {
      setError(message(failure));
    } finally {
      setSaving(false);
    }
  }
  return <form method="post" onSubmit={handle} className="grid gap-3" aria-busy={disabled}>
    {children}
    {error && <Failure message={error} />}
    {success && <p role="status" className="text-sm text-accent-ink">Saved.</p>}
    <button type="submit" className={`${primaryClass} w-fit`} disabled={disabled}>{saving && <Spinner />}{saving ? "Saving…" : label}</button>
  </form>;
}

function Pick<T extends { id: string }>({ name, path, label, display, version = 0 }: {
  name: string; path: string; label: string; display: (row: T) => string; version?: number;
}) {
  const values = useOptions<T>(path, version);
  return <Field label={label}>
    <select className={controlClass} name={name} required aria-busy={!values}>
      <option value="">{values?.error ?? (values?.data ? `Select ${label.toLowerCase()}` : "Loading…")}</option>
      {values?.data?.map((row) => <option value={row.id} key={row.id}>{display(row)}</option>)}
    </select>
    {!values && <Loading className="justify-start">Loading {label.toLowerCase()} options…</Loading>}
    {values?.data && !values.data.length && <span className="text-xs text-muted">No options available.</span>}
  </Field>;
}

function PatientPick({ version }: { version: number }) {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [input]);
  const path = `patients?limit=50${query ? `&query=${encodeURIComponent(query)}` : ""}`;
  const results = useRemote<Page<Patient>>(path, version);
  const searching = input.trim() !== query || !results;
  return <>
    <Field label="Find patient"><input className={controlClass} type="search" value={input}
      onChange={(event) => setInput(event.target.value)} maxLength={100} placeholder="Name or patient number" /></Field>
    <Field label="Patient">
      <select key={path} className={controlClass} name="patient_id" required aria-busy={searching}>
        <option value="">Select patient</option>
        {!searching && results.data?.items.map((patient) => <option value={patient.id} key={patient.id}>{patient.display_name}</option>)}
      </select>
      {searching ? <Loading className="justify-start">Looking up patients…</Loading> : results.error ? <Failure message={results.error} /> :
        results.data?.total === 0 ? <span className="text-xs text-muted">No matching patients.</span> :
          results.data && results.data.total > results.data.limit && <span className="text-xs text-muted">Search by name or patient number to narrow the results.</span>}
    </Field>
  </>;
}
const personFields = <>
  <Field label="Name"><input className={controlClass} name="display_name" required maxLength={100} /></Field>
  <Field label="Email"><input className={controlClass} name="email" type="email" required /></Field>
  <Field label="Temporary password"><input className={controlClass} name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></Field>
</>;
const person = (form: FormData) => ({ display_name: value(form, "display_name"), email: value(form, "email"), password: value(form, "password") });
const mutation = (path: string, data?: unknown, method: "POST" | "PATCH" | "DELETE" = "POST") => workspaceRequest("hospital", path, { method, data, idempotencyKey: crypto.randomUUID() });

function Profile({ version, refresh }: { version: number; refresh: () => void }) {
  const [maxDate] = useState(today);
  const state = useRemote<Patient>("patients/me", version, true);
  if (!state) return <Loading />;
  if (!state.data) return <Failure message={state.error ?? "The profile couldn’t be loaded."} retry={refresh} />;
  const patient = state.data;
  return <Panel title="Contact and personal details" className="w-full">
    <div className="mb-5 flex items-center gap-4 border-b border-edge pb-5">
      <Avatar name={patient.display_name} className="size-12 text-base" />
      <div className="min-w-0"><p className="font-semibold wrap-anywhere">{patient.display_name}</p>
        <p className="mt-1 text-sm wrap-anywhere text-muted">{patient.email}</p>
      </div>
    </div>
    <ActionForm label="Save profile" done={refresh} reset={false} submit={(form) => mutation("patients/me", { contact: blankToNull(form, "contact"), date_of_birth: blankToNull(form, "date_of_birth") }, "PATCH")}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Contact number"><input name="contact" type="tel" autoComplete="tel" defaultValue={patient.contact ?? ""} className={controlClass} maxLength={32} /></Field>
        <Field label="Date of birth"><input name="date_of_birth" autoComplete="bday" defaultValue={patient.date_of_birth ?? ""} className={controlClass} type="date" max={maxDate} /></Field>
      </div>
    </ActionForm>
  </Panel>;
}

function Patients({ user, version, refresh }: { user: UserView; version: number; refresh: () => void }) {
  if (user.role === "patient") return <Profile version={version} refresh={refresh} />;
  return <div className="grid gap-5 lg:grid-cols-[1fr_minmax(0,22rem)]">
    <Panel title={user.role === "doctor" ? "Assigned patients" : "Patient directory"}>
      <Results<Patient> path={user.role === "doctor" ? "doctor/patients" : "patients"} version={version} empty="No patients are available in your scope.">
        {(rows) => <ul className="divide-y divide-edge">{rows.map((row) => <li key={row.id} className="grid gap-1 py-3">
          <p className="font-medium">{row.display_name}</p><p className="break-all text-sm text-muted">{row.patient_number} · {row.email}</p>
          {row.contact && <p className="text-sm text-muted">{row.contact}</p>}
        </li>)}</ul>}
      </Results>
    </Panel>
    {user.role === "staff" && <div className="space-y-5">
      <Panel title="Register a fictional patient"><ActionForm label="Register patient" done={refresh} submit={(form) => mutation("patients", person(form))}>{personFields}</ActionForm></Panel>
      <Panel title="Assign care"><ActionForm label="Assign doctor" done={refresh} submit={(form) => mutation("admin/care-assignments", {
        patient_id: value(form, "patient_id"), doctor_id: value(form, "doctor_id"), active: true,
      })}><PatientPick version={version} /><Pick<Doctor> name="doctor_id" path="doctors" label="Doctor" display={(doctor) => doctor.display_name} /></ActionForm></Panel>
    </div>}
  </div>;
}

function BookSlot({ doctorId, user, version, refresh, appointment }: { doctorId: string; user: UserView; version: number; refresh: () => void; appointment?: Appointment }) {
  return <ActionForm label={appointment ? "Confirm reschedule" : "Book appointment"} done={refresh} submit={(form) => {
    const slot_id = value(form, "slot_id");
    if (appointment) return mutation(`appointments/${appointment.id}/reschedule`, { slot_id, version: appointment.version });
    return mutation("appointments", { slot_id, patient_id: blankToNull(form, "patient_id"), reason: blankToNull(form, "reason") });
  }}>
    <Pick<Slot> name="slot_id" path={`doctors/${doctorId}/slots`} label="Available time" display={(slot) => dateTime(slot.starts_at)} version={version} />
    {user.role === "staff" && !appointment && <PatientPick version={version} />}
    {!appointment && <Field label="Scheduling note (optional)"><input className={controlClass} name="reason" maxLength={240} /></Field>}
  </ActionForm>;
}

const departmentName = (name: string) => name.replace(
  /^General Medicine (?:qa(?:-[a-z]+)*-[a-f0-9]{8,}|preview-[a-f0-9]{8,}|[0-9]{6,}-[0-9]+)$/i, "General Medicine",
);

function DoctorCard({ doctor, user, version, refresh, departmentLabel }: {
  doctor: Doctor; user: UserView; version: number; refresh: () => void; departmentLabel: string;
}) {
  const [visited, setVisited] = useState(false);
  return <Panel className="w-full">
    <div className="mb-4 flex items-start gap-3">
      <Avatar name={doctor.display_name.replace(/^Dr\.?\s+/i, "")} className="size-10 text-sm" />
      <div className="min-w-0">
        <h2 className="font-semibold tracking-tight wrap-anywhere">{doctor.display_name}</h2>
        <p className="mt-1 text-sm text-muted">{doctor.specialty}</p>
        <span className="mt-2 inline-flex rounded-full border border-accent-edge px-2.5 py-1 text-xs text-accent-ink">{departmentLabel}</span>
      </div>
    </div>
    {user.role === "patient" || user.role === "staff" ? <details className="group" onToggle={(event) => {
      if (event.currentTarget.open) setVisited(true);
    }}>
      <summary className={`care-disclosure ${secondaryClass}`}>View and book availability <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden="true" /></summary>
      {visited && <div className="mt-4"><BookSlot doctorId={doctor.id} user={user} version={version} refresh={refresh} /></div>}
    </details> : <Status value={doctor.active ? "active" : "inactive"} />}
  </Panel>;
}

function Doctors({ user, version, refresh }: { user: UserView; version: number; refresh: () => void }) {
  const [department, setDepartment] = useState("");
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const choices = useOptions<Department>("departments", version);
  const directory = useRemote<Page<Doctor>>(`doctors?page=${page}&limit=12${department ? `&department_id=${department}` : ""}`, version + retry);
  const departments = choices?.data ?? [];
  const labels = new Map(departments.map((item) => [item.id, user.role === "patient" ? departmentName(item.name) : item.name]));
  const used = new Map<string, number>();
  for (const item of departments) {
    const label = labels.get(item.id)!;
    const count = (used.get(label) ?? 0) + 1;
    used.set(label, count);
    if (count > 1) labels.set(item.id, `${label} · Team ${count}`);
  }
  return <div className="grid w-full gap-4">
    <Panel className="w-full">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="w-full sm:max-w-xs"><Field label="Filter by department"><select className={controlClass} value={department} onChange={(event) => {
          setDepartment(event.target.value);
          setPage(1);
        }}>
          <option value="">All departments</option>
          {departments.map((item) => <option value={item.id} key={item.id}>{labels.get(item.id)}</option>)}
        </select></Field></div>
        {directory?.data && <p className="rounded-full border border-accent-edge bg-accent-wash px-3 py-1.5 text-sm text-accent-ink" role="status">
          {directory.data.total} {directory.data.total === 1 ? "doctor" : "doctors"}
        </p>}
      </div>
      {!choices && <Loading className="mt-2 justify-start">Loading departments…</Loading>}
      {choices?.error && <p className="mt-2 text-sm text-danger-ink">Departments are temporarily unavailable.</p>}
    </Panel>
    {!directory ? <Loading /> : !directory.data ? <Failure message={directory.error ?? "The directory is unavailable."} retry={() => setRetry((value) => value + 1)} />
      : directory.data.items.length ? <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
        {directory.data.items.map((doctor) => <DoctorCard key={doctor.id} doctor={doctor} user={user} version={version} refresh={refresh}
          departmentLabel={labels.get(doctor.department_id) ?? (user.role === "patient" ? departmentName(doctor.department) : doctor.department)} />)}
      </div> : <Panel><EmptyState icon={Stethoscope} title="No doctors found">Try selecting another department.</EmptyState></Panel>}
    {directory?.data && <Pagination page={page} limit={directory.data.limit} total={directory.data.total} change={setPage} />}
  </div>;
}

function Reschedule({ item, user, version, refresh }: { item: Appointment; user: UserView; version: number; refresh: () => void }) {
  const [selected, setSelected] = useState(item.doctor_id);
  const [visited, setVisited] = useState(false);
  const options = useOptions<Doctor>(visited ? "doctors" : "", version);
  return <details className="group space-y-3" onToggle={(event) => { if (event.currentTarget.open) setVisited(true); }}><summary className={`care-disclosure ${secondaryClass}`}>Reschedule <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden="true" /></summary>
    {visited && <>
      <Field label="Doctor"><select className={controlClass} value={selected} onChange={(event) => setSelected(event.target.value)}>
        <option value={item.doctor_id}>{item.doctor_name}</option>
        {options?.data?.filter((doctor) => doctor.id !== item.doctor_id).map((doctor) => <option key={doctor.id} value={doctor.id}>{doctor.display_name}</option>)}
      </select></Field>
      {!options && <Loading className="justify-start">Loading doctors…</Loading>}
      {options?.error && <Failure message={options.error} />}
      <BookSlot key={selected} doctorId={selected} user={user} version={version} refresh={refresh} appointment={item} />
    </>}
  </details>;
}

function Appointments({ user, version, refresh }: { user: UserView; version: number; refresh: () => void }) {
  const [now] = useState(() => Date.now());
  function list(rows: Appointment[]) {
    return <ul className="grid gap-3">{rows.map((item) => {
      const future = Date.parse(item.starts_at) > now;
      return <li key={item.id} className="care-record grid gap-3 p-4">
        <div className="flex flex-wrap justify-between gap-3"><div>
          <p className="font-semibold">{user.role === "patient" ? item.doctor_name : item.patient_name}</p>
          <p className="text-sm text-muted">{dateTime(item.starts_at)}{user.role === "staff" ? ` · ${item.doctor_name}` : ""}</p>
        </div><Status value={item.status} /></div>
        {isUpcomingAppointment(item, now) && user.role !== "doctor" && <div className="flex flex-wrap items-start gap-3">
          <Reschedule item={item} user={user} version={version} refresh={refresh} />
          <details className="group space-y-3"><summary className={`care-disclosure ${ghostClass} text-danger-ink`}>Cancel appointment <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden="true" /></summary>
            <ActionForm label="Confirm cancellation" done={refresh} submit={() => mutation(`appointments/${item.id}/cancel`, { version: item.version })} />
          </details>
        </div>}
        {item.status === "confirmed" && !future && user.role !== "patient" && <div className="flex flex-wrap gap-2">
          <ActionForm label="Complete" done={refresh} submit={() => mutation(`appointments/${item.id}/complete`, { version: item.version })} />
          <ActionForm label="Mark no-show" done={refresh} submit={() => mutation(`appointments/${item.id}/no-show`, { version: item.version })} />
        </div>}
      </li>;
    })}</ul>;
  }
  const empty = user.role === "patient" ? <EmptyState icon={CalendarDays} title="No appointments yet"
    action={<Link className={secondaryClass} href="/dashboard/patient/doctors">Find a doctor</Link>}>
    Book with a doctor to see your upcoming and past visits here.
  </EmptyState> : "No appointments in your scope.";
  return <Panel title="Appointment records" className="w-full"><Results<Appointment> path="appointments" version={version} empty={empty}>
    {(rows) => {
      if (user.role !== "patient") return list(rows);
      const upcoming = rows.filter((item) => isUpcomingAppointment(item, now)).reverse();
      const past = rows.filter((item) => !isUpcomingAppointment(item, now));
      return <div className="grid gap-5">
        {upcoming.length > 0 && <section aria-label="Upcoming appointments">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold"><span className="size-2 rounded-full bg-accent" aria-hidden="true" />Upcoming</h3>
          {list(upcoming)}
        </section>}
        {past.length > 0 && <section aria-label="Past and cancelled appointments">
          <h3 className="mb-3 text-sm font-semibold text-secondary">Past and cancelled</h3>
          {list(past)}
        </section>}
      </div>;
    }}
  </Results></Panel>;
}

function Schedule({ version, refresh }: { version: number; refresh: () => void }) {
  const interval = (form: FormData) => ({ starts_at: new Date(value(form, "starts_at")).toISOString(), ends_at: new Date(value(form, "ends_at")).toISOString() });
  const localTime = (date: string) => {
    const time = new Date(date);
    return new Date(time.getTime() - time.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  };
  const intervalFields = (slot?: Slot) => <>
    <Field label="Starts"><input name="starts_at" className={controlClass} type="datetime-local" defaultValue={slot ? localTime(slot.starts_at) : undefined} required /></Field>
    <Field label="Ends"><input name="ends_at" className={controlClass} type="datetime-local" defaultValue={slot ? localTime(slot.ends_at) : undefined} required /></Field>
  </>;
  return <div className="grid gap-5 lg:grid-cols-[1fr_minmax(0,20rem)]">
    <Panel title="Your schedule"><Results<Slot> path="doctor/slots" version={version} empty="You have no upcoming slots.">
      {(rows) => <ul className="divide-y divide-edge">{rows.map((slot) => <li className="grid gap-2 py-3" key={slot.id}>
        <div className="flex flex-wrap justify-between gap-2"><span>{dateTime(slot.starts_at)} · {dateTime(slot.ends_at)}</span><Status value={slot.active ? "active" : "closed"} /></div>
        {slot.active && <details><summary className="cursor-pointer font-medium text-accent-ink">Change slot</summary>
          <div className="mt-3 grid gap-3">
            <ActionForm label="Update slot" done={refresh} submit={(form) => mutation(`doctor/slots/${slot.id}`, interval(form), "PATCH")}>{intervalFields(slot)}</ActionForm>
            <ActionForm label="Close slot" done={refresh} submit={() => mutation(`doctor/slots/${slot.id}`, undefined, "DELETE")} />
          </div>
        </details>}
      </li>)}</ul>}
    </Results></Panel>
    <Panel title="Open availability"><ActionForm label="Add slot" done={refresh} submit={(form) => mutation("doctor/slots", interval(form))}>{intervalFields()}</ActionForm></Panel>
  </div>;
}

function Billing({ user, version, refresh }: { user: UserView; version: number; refresh: () => void }) {
  const [lineCount, setLineCount] = useState(1);
  const empty = user.role === "patient" ? <EmptyState icon={Receipt} title="No invoices are available.">
    Itemized charges will appear here when the hospital issues a bill.
  </EmptyState> : "No invoices are available.";
  return <div className={`grid w-full gap-5 ${user.role === "staff" ? "xl:grid-cols-[1fr_minmax(0,22rem)]" : ""}`}>
    <Panel title="Itemized bills"><Results<Bill> path="bills" version={version} empty={empty}>
      {(rows) => <div className="divide-y divide-edge">{rows.map((bill) => <article key={bill.id} className="grid gap-3 py-3">
        <div className="flex flex-wrap justify-between gap-2"><p className="break-all font-medium">{bill.bill_number}</p><Status value={bill.status} /></div>
        <ul className="text-sm text-secondary">{bill.items.map((item) => <li key={item.id}>{item.description} · {item.quantity} × ₹{item.unit_amount}</li>)}</ul>
        <p className="font-semibold">Total ₹{bill.total}</p>
        {user.role === "staff" && bill.status !== "void" && <ActionForm label="Update status" reset={false} done={refresh} submit={(form) => mutation(`bills/${bill.id}/status`, { status: value(form, "status") }, "PATCH")}>
          <Field label="Bill status"><select name="status" aria-label="Bill status" defaultValue={bill.status} className={controlClass}>{["unpaid", "partially_paid", "paid", "void"].map((status) => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}</select></Field>
        </ActionForm>}
      </article>)}</div>}
    </Results></Panel>
    {user.role === "staff" && <Panel title="Create invoice"><ActionForm label="Create invoice" done={refresh} submit={(form) => mutation("bills", {
      patient_id: value(form, "patient_id"), items: form.getAll("description").map((description, i) => ({ description: String(description), quantity: Number(form.getAll("quantity")[i]), unit_amount: String(form.getAll("amount")[i]) })),
    })}><PatientPick version={version} />
      {Array.from({ length: lineCount }, (_, i) => <fieldset className="grid gap-2 rounded-lg border border-edge p-3" key={i}><legend className="px-1 text-sm font-medium">Item {i + 1}</legend>
        <Field label="Description"><input className={controlClass} name="description" maxLength={120} required /></Field>
        <Field label="Quantity"><input className={controlClass} name="quantity" type="number" defaultValue="1" min="1" max="1000" required /></Field>
        <Field label="Unit amount (INR)"><input className={controlClass} name="amount" type="number" min="0" max="9999999.99" step="0.01" required /></Field>
      </fieldset>)}
      <div className="flex flex-wrap gap-2"><button className={secondaryClass} type="button" disabled={lineCount >= 20} onClick={() => setLineCount((n) => n + 1)}>Add line</button>
        {lineCount > 1 && <button className={secondaryClass} type="button" onClick={() => setLineCount((n) => n - 1)}>Remove last line</button>}</div>
    </ActionForm></Panel>}
  </div>;
}

function TicketThread({ id, user, version, refresh }: { id: string; user: UserView; version: number; refresh: () => void }) {
  const state = useRemote<Ticket>(`tickets/${id}`, version, true);
  if (!state) return <Loading>Loading ticket history…</Loading>;
  if (!state.data) return <Failure message={state.error ?? "The ticket is unavailable."} retry={refresh} />;
  const item = state.data;
  const transitions: Record<string, string[]> = { open: ["in_progress", "resolved"], in_progress: ["open", "resolved"], resolved: ["in_progress", "closed"], closed: [] };
  return <div className="space-y-3 pt-3">
    <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold wrap-anywhere">{item.subject}</h3><Status value={item.status} /></div>
    <p className="whitespace-pre-wrap text-sm wrap-anywhere text-secondary">{item.description}</p>
    <ul className="grid gap-2 text-sm text-secondary">{item.events?.map((entry) => <li key={entry.id} className="rounded-lg bg-surface-raised p-3 wrap-anywhere">{entry.note}</li>)}</ul>
    {item.status !== "closed" && <ActionForm label="Send reply" done={refresh} submit={(form) => mutation(`tickets/${item.id}/events`, { note: value(form, "note") })}>
      <Field label="Reply"><textarea className={controlClass} name="note" rows={2} required maxLength={1200} /></Field>
    </ActionForm>}
    {user.role === "staff" && item.status !== "closed" && <div className="grid gap-3 border-t border-edge pt-3">
      <ActionForm label={item.assigned_to === user.id ? "Clear assignment" : "Assign to me"} done={refresh} submit={() => mutation(`tickets/${item.id}`, { assigned_to: item.assigned_to === user.id ? null : user.id }, "PATCH")} />
      <ActionForm label="Update ticket" reset={false} done={refresh} submit={(form) => mutation(`tickets/${item.id}`, { status: value(form, "status"), priority: value(form, "priority") }, "PATCH")}>
        <Field label="Ticket status"><select className={controlClass} name="status" aria-label="Ticket status" defaultValue={item.status}>{[item.status, ...transitions[item.status]].map((status) => <option key={status}>{status}</option>)}</select></Field>
        <Field label="Priority"><select className={controlClass} name="priority" defaultValue={item.priority}><option>normal</option><option>high</option></select></Field>
      </ActionForm>
    </div>}
  </div>;
}

function Support({ user, version, refresh, selectedTicket }: { user: UserView; version: number; refresh: () => void; selectedTicket?: string }) {
  const [open, setOpen] = useState<string>();
  const empty = user.role === "patient" ? <div className="grid flex-1">
    <EmptyState icon={CircleHelp} title="No support tickets yet.">Open a ticket for help with a visit, bill, or hospital service.</EmptyState>
  </div> : "No support tickets yet.";
  return <div className="grid w-full gap-4 xl:grid-cols-2">
    {selectedTicket && <div className="xl:col-span-2"><Panel title="Ticket details">
      <TicketThread id={selectedTicket} user={user} version={version} refresh={refresh} />
    </Panel></div>}
    <Panel title="Ticket inbox" className="flex flex-col"><Results<Ticket> path="tickets" version={version} empty={empty}>
      {(rows) => <div className="divide-y divide-edge">{rows.map((item) => <section key={item.id} className="py-3">
        <button type="button" aria-expanded={open === item.id} onClick={() => setOpen((current) => current === item.id ? undefined : item.id)} className="care-control flex w-full flex-wrap items-center justify-between gap-2 px-2 text-left font-semibold text-accent-ink">
          <span className="min-w-0 wrap-anywhere">{item.subject}</span><Status value={item.status} />
        </button>
        {open === item.id && item.id !== selectedTicket && <TicketThread id={item.id} user={user} version={version} refresh={refresh} />}
      </section>)}</div>}
    </Results></Panel>
    <Panel title="Open a support ticket"><ActionForm label="Open ticket" done={refresh} submit={(form) => mutation("tickets", {
      subject: value(form, "subject"), description: value(form, "description"), category: value(form, "category"), patient_id: blankToNull(form, "patient_id"),
    })}>{user.role === "staff" && <PatientPick version={version} />}
      <Field label="Category"><select name="category" className={controlClass}><option value="general">General</option><option value="appointment">Appointment</option><option value="billing">Billing</option></select></Field>
      <Field label="Subject"><input name="subject" className={controlClass} maxLength={120} required /></Field>
      <Field label="Description"><textarea name="description" className={controlClass} required rows={4} maxLength={1200} /></Field>
    </ActionForm></Panel>
  </div>;
}

function Administration({ version, refresh }: { version: number; refresh: () => void }) {
  const accounts = useOptions<Account>("admin/users", version);
  return <div className="grid gap-5 lg:grid-cols-2">
    <Panel title="Departments">
      <ActionForm label="Add department" done={refresh} submit={(form) => mutation("admin/departments", { name: value(form, "name") })}>
        <Field label="Department name"><input name="name" className={controlClass} maxLength={100} required /></Field>
      </ActionForm>
      <div className="mt-5"><Results<Department> path="departments" version={version} empty="No departments yet.">
        {(rows) => <ul className="divide-y divide-edge">{rows.map((row) => <li className="flex flex-wrap items-center justify-between gap-3 py-2" key={row.id}><span>{row.name}</span><ActionForm label={row.active ? "Deactivate" : "Activate"} done={refresh} submit={() => mutation(`admin/departments/${row.id}`, { name: row.name, active: !row.active }, "PATCH")} /></li>)}</ul>}
      </Results></div>
    </Panel>
    <Panel title="Provision staff account"><ActionForm label="Create account" done={refresh} submit={(form) => mutation("admin/users", { ...person(form), role: value(form, "role") })}>
      {personFields}<Field label="Role"><select className={controlClass} name="role"><option value="doctor">Doctor</option><option value="staff">Staff</option></select></Field>
    </ActionForm></Panel>
    <Panel title="Doctor profiles"><ActionForm label="Add doctor profile" done={refresh} submit={(form) => mutation("admin/doctors", { user_id: value(form, "user_id"), department_id: value(form, "department_id"), specialty: value(form, "specialty") })}>
      <Field label="Doctor account"><select className={controlClass} name="user_id" required aria-busy={!accounts}><option value="">Select a doctor account</option>{accounts?.data?.filter((item) => item.role === "doctor" && item.active).map((item) => <option value={item.id} key={item.id}>{item.display_name}</option>)}</select></Field>
      {!accounts && <Loading className="justify-start">Loading doctor accounts…</Loading>}
      {accounts?.error && <Failure message={accounts.error} />}
      <Pick<Department> name="department_id" path="departments" label="Department" display={(item) => item.name} version={version} />
      <Field label="Specialty"><input className={controlClass} name="specialty" maxLength={120} required /></Field>
    </ActionForm></Panel>
    <Panel title="Operational accounts"><Results<Account> path="admin/users" version={version} empty="No operational accounts yet.">
      {(rows) => <ul className="divide-y divide-edge">{rows.map((account) => <li className="grid gap-2 py-3" key={account.id}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>{account.display_name}</span>
          <div className="flex flex-wrap gap-2"><Status value={account.role} /><Status value={account.active ? "active" : "disabled"} /></div>
        </div>
        {account.role !== "admin" && <ActionForm label={account.active ? "Disable account" : "Enable account"} done={refresh} submit={() =>
          workspaceResponse("hospital", `admin/users/${account.id}`, { method: "PATCH", data: { active: !account.active } })
        } />}
      </li>)}</ul>}
    </Results></Panel>
  </div>;
}

export function HospitalWorkspace({ user, section, selectedTicket }: { user: UserView; section: HospitalSection; selectedTicket?: string }) {
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion((current) => current + 1);
  const props = { user, version, refresh };
  switch (section) {
    case "patients": return <Patients {...props} />;
    case "doctors": return <Doctors {...props} />;
    case "appointments": return <Appointments {...props} />;
    case "schedule": return <Schedule {...props} />;
    case "billing": return <Billing {...props} />;
    case "support": return <Support {...props} selectedTicket={selectedTicket} />;
    case "administration": return <Administration {...props} />;
  }
}
