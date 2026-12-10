"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import type { Role } from "../../lib/auth-shared";
import { workspaceRequest } from "../../lib/workspace-client";
import { linksFor, type Section } from "./navigation";
import { Failure } from "./WorkspaceUI";

const metrics = new Set<Section>(["appointments", "billing", "support", "doctors", "administration"]);
const number = new Intl.NumberFormat();

export function Overview({ role }: { role: Role }) {
  const [counts, setCounts] = useState<Partial<Record<Section, number>> | null>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    workspaceRequest<Partial<Record<Section, number>>>("hospital", "overview", { signal: controller.signal }).then((summary) => {
      if (!controller.signal.aborted) setCounts(summary);
    }).catch(() => { if (!controller.signal.aborted) setCounts(null); });
    return () => controller.abort();
  }, [revision]);

  return <div className="space-y-4">
    {counts === null && <Failure message="Workspace totals are unavailable" retry={() => {
      setCounts(undefined);
      setRevision((value) => value + 1);
    }} />}
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {linksFor(role).filter(({ section }) => section !== "overview" && section !== "account").map(({ section, title, href, icon: Icon }) => {
        const value = counts?.[section];
        return <Link href={href} key={section} className="care-surface care-transition group flex min-h-24 items-start gap-3 p-4 hover:border-teal-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 sm:min-h-28 sm:p-5">
          <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${value !== undefined ? "bg-teal-50 text-teal-900" : "bg-stone-100 text-stone-700"}`}>
            <Icon className="size-5" strokeWidth={1.8} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold wrap-break-word text-stone-900">{title}</h2>
            {value !== undefined && <p className="mt-1 text-2xl font-semibold tabular-nums text-teal-950">{number.format(value)}</p>}
            {metrics.has(section) && counts === undefined && <p className="mt-1 text-xs text-stone-600" role="status">Loading count…</p>}
          </div>
          <ArrowUpRight className="size-4 shrink-0 text-stone-500 group-hover:text-teal-900" aria-hidden="true" />
        </Link>;
      })}
    </div>
  </div>;
}
