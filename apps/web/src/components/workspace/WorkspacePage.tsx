import { notFound, redirect } from "next/navigation";

import { AssistantWorkspace } from "../../features/assistant/AssistantWorkspace";
import { HospitalWorkspace } from "../../features/hospital/HospitalWorkspace";
import { browserSession } from "../../lib/auth-server";
import { dashboardPath, isRole, roleLabels } from "../../lib/auth-shared";
import { AuthFrame } from "../auth/AuthFrame";
import { linksFor } from "./navigation";
import { Overview } from "./Overview";
import { WorkspaceShell } from "./WorkspaceShell";
import { Panel } from "./WorkspaceUI";

export async function WorkspacePage({ role, requested }: { role: string; requested: string }) {
  if (!isRole(role)) notFound();
  const session = await browserSession();
  if (session.state === "anonymous") redirect(session.canRefresh ? "/session/restore" : "/login");
  if (session.state === "unavailable") {
    return <AuthFrame title="Sign-in service unavailable"><p className="mt-4 text-sm text-stone-600">Refresh the page to try again.</p></AuthFrame>;
  }
  const user = session.user;
  if (user.role !== role) redirect(dashboardPath(user.role));
  const link = linksFor(role).find(({ section }) => section === requested);
  if (!link) notFound();

  const { section, title } = link;
  return <WorkspaceShell user={user} section={section} title={section === "overview" ? `${roleLabels[role]} dashboard` : title}>
    {section === "overview" ? <Overview role={role} /> : section === "assistant" ? <AssistantWorkspace /> : section === "account" ?
      <Panel title="Your sign-in profile"><dl className="grid gap-4 text-sm sm:grid-cols-2">
        <div><dt className="text-stone-600">Name</dt><dd className="mt-1 font-medium">{user.display_name}</dd></div>
        <div><dt className="text-stone-600">Email</dt><dd className="mt-1 break-all font-medium">{user.email}</dd></div>
        <div><dt className="text-stone-600">Role</dt><dd className="mt-1 font-medium">{roleLabels[role]}</dd></div>
      </dl></Panel> : <HospitalWorkspace user={user} section={section} />}
  </WorkspaceShell>;
}
