import { Activity, CalendarDays, FileText, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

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
    <p role="status" className="flex items-center gap-3 text-sm text-stone-700">
      <span
        aria-hidden="true"
        className={`size-2.5 shrink-0 rounded-full ${health === "ready" ? "bg-teal-600" : "bg-amber-600"}`}
      />
      {healthLabels[health]}
    </p>
  );
}

export default function Home() {
  return (
    <>
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-320 items-center justify-between gap-4 px-4 py-3 sm:px-8">
          <span className="flex items-center gap-3 font-semibold text-teal-950">
            <span className="grid size-9 place-items-center rounded-lg bg-teal-800 text-white"><Activity className="size-5" aria-hidden="true" /></span>CareCompanion
          </span>
          <span className="text-sm text-stone-600">Fictional demo</span>
        </div>
      </header>
      <main className="mx-auto grid max-w-320 items-center gap-8 px-4 py-12 sm:px-8 md:grid-cols-[1.15fr_minmax(0,1fr)] lg:gap-16 lg:py-24">
        <div className="min-w-0">
          <h1 className="max-w-xl text-4xl leading-tight font-semibold tracking-tight text-balance sm:text-6xl">Hospital care coordination</h1>
          <p className="mt-5 max-w-lg text-base leading-relaxed text-stone-700 sm:text-lg">
            Book visits, share reviewed discharge records, and coordinate day-to-day hospital work in one workspace.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Link href="/login" className={primaryClass}>Sign in</Link>
            <Link href="/register" className={secondaryClass}>Create a patient account</Link>
          </div>
        </div>
        <section className="care-surface overflow-hidden" aria-labelledby="workspace-summary">
          <div className="border-b border-teal-100 bg-teal-50 p-5 sm:p-6">
            <h2 id="workspace-summary" className="text-lg font-semibold text-teal-950">Care workspace</h2>
            <p className="mt-1 text-sm text-stone-700">Patients, doctors, staff, and administrators</p>
          </div>
          <ul className="divide-y divide-stone-200 px-5 sm:px-6">
            {workspaceAreas.map(({ icon: Icon, label }) => <li key={label} className="flex items-center gap-3 py-4 text-sm font-medium text-stone-800"><Icon className="size-5 shrink-0 text-teal-800" aria-hidden="true" />{label}</li>)}
          </ul>
          <div className="border-t border-stone-200 bg-stone-50 px-5 py-4 sm:px-6">
            <h3 className="mb-2 text-sm font-semibold">Service status</h3>
            <Suspense fallback={<p role="status" className="text-sm text-stone-600">Checking the API…</p>}><ServiceStatus /></Suspense>
          </div>
        </section>
      </main>
    </>
  );
}
