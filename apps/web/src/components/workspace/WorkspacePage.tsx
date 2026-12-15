import { notFound, redirect } from "next/navigation";

import { AssistantWorkspace } from "../../features/assistant/AssistantWorkspace";
import { HospitalWorkspace } from "../../features/hospital/HospitalWorkspace";
import { ApprovalInbox } from "../../features/records/ApprovalInbox";
import { DocumentWorkspace } from "../../features/records/DocumentWorkspace";
import { MonitoringWorkspace } from "../../features/records/MonitoringWorkspace";
import { NotificationWorkspace } from "../../features/records/NotificationWorkspace";
import { PolicyWorkspace } from "../../features/records/PolicyWorkspace";
import { browserSession } from "../../lib/auth-server";
import { dashboardPath, isRole, roleLabels } from "../../lib/auth-shared";
import { AuthFrame } from "../auth/AuthFrame";
import { linksFor } from "./navigation";
import { Overview } from "./Overview";
import { PatientOverview } from "./PatientOverview";
import { WorkspaceShell } from "./WorkspaceShell";
import { Avatar, Panel } from "./WorkspaceUI";

type Search = Record<string, string | string[] | undefined>;

function identifier(value: Search[string]) {
  return typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
    ? value.toLowerCase()
    : undefined;
}

export async function WorkspacePage({ role, requested, search = {} }: {
  role: string; requested: string; search?: Search;
}) {
  if (!isRole(role)) notFound();
  const session = await browserSession();
  if (session.state === "anonymous") redirect(session.canRefresh ? "/session/restore" : "/login");
  if (session.state === "unavailable") {
    return <AuthFrame title="Sign-in service unavailable"><p className="mt-4 text-sm text-muted">Refresh the page to try again.</p></AuthFrame>;
  }
  const user = session.user;
  if (user.role !== role) redirect(dashboardPath(user.role));
  const link = linksFor(role).find(({ section }) => section === requested);
  if (!link) notFound();

  const { section, title: sectionTitle } = link;
  const title = section === "overview" ? `${roleLabels[role]} dashboard` : sectionTitle;
  let content;
  switch (section) {
    case "overview":
      content = role === "patient" ? <PatientOverview title={title} /> : <Overview role={role} title={title} />;
      break;
    case "assistant":
      content = <AssistantWorkspace key={user.id} />;
      break;
    case "approvals":
      content = <ApprovalInbox />;
      break;
    case "policies":
      content = <PolicyWorkspace role={role} policyId={identifier(search.policy)} chunkId={identifier(search.chunk)} />;
      break;
    case "documents": {
      const sourcePage = typeof search.sourcePage === "string" && /^[1-9][0-9]{0,2}$/.test(search.sourcePage)
        ? Number(search.sourcePage)
        : undefined;
      content = <DocumentWorkspace doctor={role === "doctor"} documentId={identifier(search.document)} sourcePage={sourcePage} />;
      break;
    }
    case "notifications":
      content = <NotificationWorkspace role={role} />;
      break;
    case "monitoring":
      content = <MonitoringWorkspace />;
      break;
    case "account":
      content = <Panel title="Your sign-in profile" className="w-full">
        <div className="flex items-center gap-4 border-b border-edge pb-5">
          <Avatar name={user.display_name} className="size-12 text-base" />
          <div className="min-w-0">
            <p className="text-base font-semibold wrap-anywhere">{user.display_name}</p>
            <p className="text-sm text-muted">{roleLabels[role]} account</p>
          </div>
        </div>
        <dl className="grid gap-3 pt-5 text-sm sm:grid-cols-2">
          <div className="care-record p-4"><dt className="text-muted">Name</dt><dd className="mt-1 font-medium wrap-anywhere">{user.display_name}</dd></div>
          <div className="care-record p-4"><dt className="text-muted">Email</dt><dd className="mt-1 font-medium wrap-anywhere">{user.email}</dd></div>
        </dl>
      </Panel>;
      break;
    default:
      content = <HospitalWorkspace user={user} section={section} selectedTicket={identifier(search.ticket)} />;
  }
  return <WorkspaceShell user={user} section={section} title={title}>
    {content}
  </WorkspaceShell>;
}
