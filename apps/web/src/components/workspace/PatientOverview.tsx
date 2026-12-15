"use client";

import { Activity, ArrowRight, CalendarDays, ClipboardCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import type { Approval } from "../../features/assistant/ApprovalCard";
import { dateTime, failureMessage, useRecord } from "../../features/records/record-client";
import { isUpcomingAppointment, type Appointment } from "../../lib/appointments";
import { workspaceRequest, type Page } from "../../lib/workspace-client";
import { linksFor, type Section } from "./navigation";
import { Failure, Loading, Panel, Status, primaryClass } from "./WorkspaceUI";

const links = linksFor("patient");
const base = "/dashboard/patient";
const metricLabels = {
  doctors: ["No providers listed", "In the directory"],
  appointments: ["No visits booked yet", "Across all visit statuses"],
  billing: ["No invoices issued", "Itemized invoices"],
  support: ["No support requests", "Tickets you can access"],
};
type Metric = keyof typeof metricLabels;
type VisitSummary = { next?: Appointment; recent?: Appointment; error?: string };
const isMetric = (section: Section): section is Metric => Object.hasOwn(metricLabels, section);

async function readVisits(signal: AbortSignal): Promise<VisitSummary> {
  const now = Date.now();
  let next: Appointment | undefined;
  let recent: Appointment | undefined;
  for (let page = 1; ; page += 1) {
    const visits = await workspaceRequest<Page<Appointment>>("hospital", `appointments?page=${page}&limit=50`, { signal });
    // The server returns the furthest visits first. Stop once later pages can only contain history.
    for (const item of visits.items) {
      if (isUpcomingAppointment(item, now)) next = item;
      else recent ??= item;
    }
    const oldest = visits.items.at(-1);
    if (!oldest || Date.parse(oldest.starts_at) <= now || page * visits.limit >= visits.total) return { next, recent };
  }
}

export function PatientOverview({ title }: { title: string }) {
  const [revision, setRevision] = useState(0);
  const [visits, setVisits] = useState<VisitSummary>();
  const totals = useRecord<Record<Metric, number>>("hospital", "overview", revision);
  const approvals = useRecord<Approval[]>("assistant", "approvals", revision);
  const refresh = () => {
    setVisits(undefined);
    setRevision((value) => value + 1);
  };

  useEffect(() => {
    const controller = new AbortController();
    readVisits(controller.signal).then((value) => {
      if (!controller.signal.aborted) setVisits(value);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setVisits({ error: failureMessage(error) });
    });
    return () => controller.abort();
  }, [revision]);

  const pending = approvals?.data?.filter(({ status }) => status === "pending").length;
  const recentVisit = visits?.recent;
  const recent = recentVisit ?? approvals?.data?.[0];
  const error = visits?.error || approvals?.error;

  return <div className="grid w-full gap-4">
    <section className="care-surface p-4 sm:p-6" aria-labelledby="patient-overview-title">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="spatial-icon mt-0.5 size-9 text-accent-ink"><Activity className="size-4" aria-hidden="true" /></span>
          <div>
            <h1 id="patient-overview-title" className="spatial-heading">{title}</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted">Your visits, decisions, and care activity at a glance.</p>
          </div>
        </div>
        <Link href={`${base}/assistant`} className={primaryClass}>Care assistant <ArrowRight className="size-4" aria-hidden="true" /></Link>
      </div>
      {error && <div className="mb-4"><Failure message={error} retry={refresh} /></div>}
      <div className="grid gap-3 md:grid-cols-3">
        <Link href={`${base}/appointments`} className="care-record spatial-tile care-transition grid content-start gap-2 p-4">
          <h2 className="flex items-center gap-2 text-sm font-medium text-secondary"><CalendarDays className="size-4 shrink-0 text-accent-ink" aria-hidden="true" />Next appointment</h2>
          {!visits ? <Loading className="min-h-8 justify-start">Loading visits…</Loading>
            : visits.next ? <><p className="font-semibold wrap-anywhere">{visits.next.doctor_name}</p><p className="text-sm text-muted">{dateTime(visits.next.starts_at)}</p></>
            : <p className="text-sm leading-relaxed text-muted">{visits.error ? "Visit details unavailable" : "No upcoming visit"}</p>}
        </Link>
        <Link href={`${base}/approvals`} className="care-record spatial-tile care-transition grid content-start gap-2 p-4">
          <h2 className="flex items-center gap-2 text-sm font-medium text-secondary"><ClipboardCheck className="size-4 shrink-0 text-accent-ink" aria-hidden="true" />Pending approvals</h2>
          {!approvals ? <Loading className="min-h-8 justify-start">Loading approvals…</Loading>
            : pending ? <p className="font-semibold">{pending} awaiting your decision</p>
            : <p className="text-sm leading-relaxed text-muted">{approvals.error ? "Approvals unavailable" : "Nothing needs your review"}</p>}
        </Link>
        <Link href={`${base}/${recentVisit ? "appointments" : "approvals"}`} className="care-record spatial-tile care-transition grid content-start gap-2 p-4">
          <h2 className="flex items-center gap-2 text-sm font-medium text-secondary"><Activity className="size-4 shrink-0 text-accent-ink" aria-hidden="true" />Recent status</h2>
          {recent ? <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
            {recentVisit ? "Appointment" : "Assistant action"} <Status value={recent.status} />
          </div> : !visits || !approvals ? <Loading className="min-h-8 justify-start">Loading activity…</Loading>
            : <p className="text-sm leading-relaxed text-muted">{error ? "Activity unavailable" : "No recent visit or approval updates"}</p>}
        </Link>
      </div>
    </section>

    <Panel title="Workspace totals">
      {!totals ? <Loading>Loading totals…</Loading> : totals.error !== undefined ? <Failure message={totals.error} retry={refresh} />
        : <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {links.map(({ section, title, href }) => isMetric(section) && <Link key={section} href={href}
            className="care-record spatial-tile care-transition grid content-start gap-1 p-3 sm:p-4">
            <h3 className="text-sm font-medium text-secondary">{title}</h3>
            <p className="text-2xl font-semibold tracking-tight tabular-nums">{totals.data[section].toLocaleString()}</p>
            <p className="text-xs leading-relaxed text-muted">{metricLabels[section][totals.data[section] === 0 ? 0 : 1]}</p>
          </Link>)}
        </div>}
    </Panel>

    <Panel title="Workspace shortcuts">
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {links.filter(({ section }) => !isMetric(section) && !["overview", "account", "assistant"].includes(section))
          .map(({ section, navTitle, href, icon: Icon }) => <Link key={section} href={href}
            className="care-record spatial-tile care-transition flex min-h-11 items-center gap-2.5 px-3 py-2 text-sm font-medium text-secondary">
            <Icon className="size-4 shrink-0 text-accent-ink" strokeWidth={1.65} aria-hidden="true" />{navTitle}
            <ArrowRight className="ms-auto size-4 shrink-0 text-muted" aria-hidden="true" />
          </Link>)}
      </div>
    </Panel>
  </div>;
}
