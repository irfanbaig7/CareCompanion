"use client";

import { ArrowRight, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import type { Role } from "../../lib/auth-shared";
import { workspaceRequest } from "../../lib/workspace-client";
import { CareSymbol } from "./CareBrand";
import { linksFor, type Section } from "./navigation";
import { Failure, primaryClass } from "./WorkspaceUI";

const metrics = new Set<Section>(["appointments", "billing", "support", "doctors", "administration"]);
const number = new Intl.NumberFormat();
const roleIntro: Record<Role, { action: Section; description: string }> = {
  patient: { action: "assistant", description: "Manage your visits, review discharge records, and get help with hospital services." },
  doctor: { action: "schedule", description: "Manage your availability, see appointments, and review patient discharge records." },
  staff: { action: "patients", description: "Coordinate patients, appointments, invoices, and support requests." },
  admin: { action: "monitoring", description: "Manage hospital settings and policies, and review operational activity." },
};

export function Overview({ role, title }: { role: Role; title: string }) {
  const [counts, setCounts] = useState<Partial<Record<Section, number>> | null>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    workspaceRequest<Partial<Record<Section, number>>>("hospital", "overview", { signal: controller.signal }).then((summary) => {
      if (!controller.signal.aborted) setCounts(summary);
    }).catch(() => { if (!controller.signal.aborted) setCounts(null); });
    return () => controller.abort();
  }, [revision]);

  const links = linksFor(role);
  const intro = roleIntro[role];
  const action = links.find(({ section }) => section === intro.action);
  const shortcuts = links.filter(({ section }) => !metrics.has(section) && section !== "overview" && section !== "account" && section !== intro.action);

  return <div className="grid items-start gap-4 md:grid-cols-[1fr_minmax(0,1fr)] xl:grid-cols-[1.1fr_minmax(0,1fr)] xl:gap-5">
    <section className="care-surface spatial-highlight grid content-start gap-4 p-5 sm:p-6 xl:p-8">
      <h1 className="spatial-heading max-w-[13ch]">{title}</h1>
      <p className="max-w-[35ch] text-sm leading-relaxed text-secondary sm:text-base">{intro.description}</p>
      <div className="mx-auto w-full max-w-36 sm:max-w-48 xl:max-w-60"><CareSymbol /></div>
      {action && <Link href={action.href} className={`${primaryClass} w-fit`}>
        {action.title}<ArrowRight className="size-4" aria-hidden="true" />
      </Link>}
    </section>

    <div className="grid min-w-0 gap-4 xl:gap-5">
      <section className="care-surface p-4 sm:p-5" aria-labelledby="workspace-totals">
        <h2 id="workspace-totals" className="mb-3 flex items-center gap-2.5 font-semibold">
          <span aria-hidden="true" className="size-2 rounded-full bg-accent" /> Workspace totals
        </h2>
        {counts === null && <div className="mb-4"><Failure message="Workspace totals are unavailable" retry={() => {
          setCounts(undefined);
          setRevision((value) => value + 1);
        }} /></div>}
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
          {links.filter(({ section }) => metrics.has(section)).map(({ section, title, href, icon: Icon }) => {
            const value = counts?.[section];
            return <Link href={href} key={section} className="care-record spatial-tile care-transition grid content-start gap-2 p-3 sm:p-4">
              <span className="flex items-center justify-between gap-2" aria-hidden="true">
                <Icon className="size-[1.125rem] text-accent-ink" strokeWidth={1.65} />
                <ArrowUpRight className="size-3.5 text-muted" />
              </span>
              <h3 className="text-xs font-medium wrap-break-word text-secondary sm:text-sm">{title}</h3>
              {value !== undefined && <p className="text-2xl font-medium tracking-tight tabular-nums sm:text-3xl">{number.format(value)}</p>}
              {counts === undefined && <p className="text-xs text-muted" role="status">Loading count…</p>}
            </Link>;
          })}
        </div>
      </section>

      <section aria-labelledby="workspace-shortcuts">
        <h2 id="workspace-shortcuts" className="mb-3 flex items-center gap-2.5 font-semibold">
          <span aria-hidden="true" className="size-2 rounded-full bg-accent" /> Workspace shortcuts
        </h2>
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
          {shortcuts.map(({ section, title, href, icon: Icon }) => <Link href={href} key={section}
            className="care-surface spatial-tile care-transition flex min-h-16 items-center gap-2 px-2.5 py-2 sm:gap-2.5 sm:px-3">
            <span className="spatial-icon size-8 text-accent-ink"><Icon className="size-4" strokeWidth={1.65} aria-hidden="true" /></span>
            <h3 className="min-w-0 flex-1 text-xs font-semibold wrap-break-word sm:text-sm">{title}</h3>
            <ArrowUpRight className="hidden size-4 shrink-0 text-muted xl:block" aria-hidden="true" />
          </Link>)}
        </div>
      </section>
    </div>
  </div>;
}
