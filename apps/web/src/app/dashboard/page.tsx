import { redirect } from "next/navigation";

import { AuthFrame } from "../../components/auth/AuthFrame";
import { browserSession } from "../../lib/auth-server";
import { dashboardPath } from "../../lib/auth-shared";

export default async function Dashboard() {
  const session = await browserSession();
  if (session.state === "authenticated") redirect(dashboardPath(session.user.role));
  if (session.state === "anonymous") redirect(session.canRefresh ? "/session/restore" : "/login");
  return <AuthFrame title="Sign-in service unavailable"><p className="mt-4 text-sm text-stone-600">Refresh the page to try again.</p></AuthFrame>;
}
