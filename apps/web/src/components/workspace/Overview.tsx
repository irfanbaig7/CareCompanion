"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import type { Role } from "../../lib/auth-shared";
import { workspaceRequest, type Page } from "../../lib/workspace-client";
import { linksFor, type Section } from "./navigation";
import { Panel } from "./WorkspaceUI";

const metrics: Partial<Record<Section, string>> = {
  appointments: "appointments",
  billing: "bills",
  support: "tickets",
  doctors: "doctors",
  administration: "departments",
};

function Count({ path }: { path: string }) {
  const [count, setCount] = useState<number | null>();
  useEffect(() => {
    const controller = new AbortController();
    workspaceRequest<Page<unknown>>("hospital", `${path}?limit=1`, { signal: controller.signal }).then((page) => {
      if (!controller.signal.aborted) setCount(page.total);
    }).catch(() => { if (!controller.signal.aborted) setCount(null); });
    return () => controller.abort();
  }, [path]);
  if (count === undefined) return <p className="text-xs text-stone-600" role="status">Loading count…</p>;
  if (count === null) return <p className="text-xs text-stone-600">Count unavailable</p>;
  return <p className="text-2xl font-semibold tabular-nums text-teal-950">{count}</p>;
}

export function Overview({ role }: { role: Role }) {
  return <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
    {linksFor(role).filter(({ section }) => section !== "overview" && section !== "account").map(({ section, title, href, icon: Icon }) => (
      <Panel key={section}>
        <Link href={href} className="group grid gap-4 rounded-lg focus-visible:outline-2 focus-visible:outline-teal-700">
          <div className="flex items-start justify-between gap-3">
            <span className="grid size-10 place-items-center rounded-lg bg-teal-50 text-teal-900"><Icon className="size-5" aria-hidden="true" /></span>
            <ArrowUpRight className="size-4 text-stone-500 group-hover:text-teal-900" aria-hidden="true" />
          </div>
          <div><h2 className="font-semibold text-stone-900">{title}</h2>{metrics[section] && <Count path={metrics[section]} />}</div>
        </Link>
      </Panel>
    ))}
  </div>;
}
