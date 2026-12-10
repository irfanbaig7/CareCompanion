import { ArrowRight, CalendarDays, FileText, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { CareBrand, CareSymbol } from "../components/workspace/CareBrand";
import { primaryClass, secondaryClass } from "../components/workspace/WorkspaceUI";
import { readHealth } from "../lib/health";

export const dynamic = "force-dynamic";

const healthLabels = {
  ready: "API, database and Redis are ready.",
  waiting: "API is running. Database or Redis setup is pending.",
  unreachable: "The API is unavailable or starting. Refresh to check again.",
  unconfigured: "The API address hasn’t been configured.",
};
const workspaceAreas = [
  { icon: CalendarDays, label: "Appointments and availability" },
  { icon: FileText, label: "Reviewed discharge records" },
  { icon: ShieldCheck, label: "Role-based access and approvals" },
];

async function ServiceStatus() {
  const health = await readHealth();

  return (
    <p role="status" className="flex items-center gap-3 text-sm text-secondary">
      <span
        aria-hidden="true"
        className={`size-2 shrink-0 rounded-full ${health === "ready" ? "bg-success-ink" : "bg-warning-ink"}`}
      />
      {healthLabels[health]}
    </p>
  );
}

export default function Home() {
  return (
    <div className="spatial-frame flex min-h-dvh max-w-320 flex-col gap-3 sm:gap-4">
      <header className="spatial-bar flex items-center justify-between gap-4 px-4 py-2 sm:px-5">
        <CareBrand />
        <span className="text-end text-xs text-muted sm:text-sm">Fictional demo</span>
      </header>
      <main className="spatial-window spatial-content grid flex-1 items-center gap-6 md:grid-cols-[1.1fr_minmax(0,1fr)] lg:gap-10">
        <div className="min-w-0 py-2 md:py-6">
          <h1 className="spatial-heading max-w-[13ch] text-balance md:text-[clamp(3.25rem,5.6vw,5.5rem)]">Hospital care coordination</h1>
          <p className="mt-4 max-w-[37ch] leading-relaxed text-secondary sm:mt-5 sm:text-lg">
            Book visits, share reviewed discharge records, and coordinate day-to-day hospital work in one workspace.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link href="/login" className={primaryClass}>Sign in<ArrowRight className="size-4" aria-hidden="true" /></Link>
            <Link href="/register" className={secondaryClass}>Create a patient account</Link>
          </div>
        </div>
        <section className="care-surface spatial-highlight p-4 sm:p-6" aria-labelledby="workspace-summary">
          <div className="hidden sm:block"><CareSymbol /></div>
          <div className="px-2">
            <h2 id="workspace-summary" className="text-lg font-semibold">Care workspace</h2>
            <p className="mt-1 text-sm text-muted">Patients, doctors, staff, and administrators</p>
          </div>
          <ul className="mt-4 grid gap-2">
            {workspaceAreas.map(({ icon: Icon, label }) => <li key={label} className="care-record flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-secondary">
              <span className="spatial-icon size-8 text-accent-ink"><Icon className="size-4" strokeWidth={1.65} aria-hidden="true" /></span>{label}
            </li>)}
          </ul>
          <div className="mt-4 border-t border-edge px-2 pt-4">
            <h3 className="mb-2 text-sm font-semibold">Service status</h3>
            <Suspense fallback={<p role="status" className="text-sm text-muted">Checking the API…</p>}><ServiceStatus /></Suspense>
          </div>
        </section>
      </main>
    </div>
  );
}
