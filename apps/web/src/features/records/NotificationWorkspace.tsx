"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { EmptyState, Failure, Loading, Pagination, Panel, secondaryClass, Status } from "../../components/workspace/WorkspaceUI";
import type { Role } from "../../lib/auth-shared";
import { workspaceRequest, type Page } from "../../lib/workspace-client";
import { dateTime, failureMessage, useRecord } from "./record-client";

type Notice = {
  id: string; type: string; message: string; due_at: string; read_at: string | null; target_id: string | null;
};
type Notices = Page<Notice> & { unread: number; delivery: "on_access" };
const followUpDay = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "Asia/Kolkata" });

export function NotificationWorkspace({ role }: { role: Role }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [action, setAction] = useState<{ busy?: boolean; error?: string }>({});
  const data = useRecord<Notices>("records", `notifications?page=${page}`, revision);
  const refresh = () => setRevision((value) => value + 1);
  async function read(id?: string) {
    setAction({ busy: true });
    try {
      await workspaceRequest("records", `notifications/${id ? `${id}/read` : "read-all"}`, { method: "POST" });
      setAction({});
      refresh();
    } catch (error) {
      setAction({ error: failureMessage(error) });
    }
  }

  return <Panel className="w-full">
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold">Your inbox</h2>
        <p className="text-sm text-muted">Reminders appear when you open this inbox.</p>
      </div>
      {!!data?.data?.unread && <button type="button" className={secondaryClass} onClick={() => read()} disabled={action.busy}>Mark all as read</button>}
    </div>
    {action.error && <Failure message={action.error} />}
    {!data ? <Loading>Loading notifications…</Loading> : data.error !== undefined
      ? <Failure message={data.error} retry={refresh} /> : <>
        {data.data.items.length ? <>
          <p className="mb-2 text-sm font-medium text-secondary">{data.data.unread} unread</p>
          <ul className="divide-y divide-edge">
            {data.data.items.map((notice) => <li key={notice.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div className="min-w-0 space-y-1">
                <p className={`break-words text-sm ${notice.read_at ? "text-secondary" : "font-semibold text-foreground"}`}>{notice.message}</p>
                <p className="text-xs text-muted">{notice.type === "follow_up_reminder"
                  ? followUpDay.format(new Date(notice.due_at)) : dateTime(notice.due_at)}</p>
                {notice.type === "appointment_reminder" && role !== "admin" && <Link className="text-sm text-accent-ink underline" href={`/dashboard/${role}/appointments`}>Open appointments</Link>}
                {notice.type === "follow_up_reminder" && notice.target_id && (role === "patient" || role === "doctor") &&
                  <Link className="text-sm text-accent-ink underline" href={`/dashboard/${role}/documents?document=${notice.target_id}`}>View discharge document</Link>}
              </div>
              {notice.read_at ? <Status value="read" /> : <button type="button" className={secondaryClass} onClick={() => read(notice.id)} disabled={action.busy}>Mark as read</button>}
            </li>)}
          </ul>
        </> : <EmptyState icon={Bell} title="No notifications yet.">Appointment and follow-up reminders will appear here when they are due.</EmptyState>}
        <Pagination page={page} limit={data.data.limit} total={data.data.total} change={setPage} />
      </>}
  </Panel>;
}
