import { redirect } from "next/navigation";

import { AuthFrame } from "../../../components/auth/AuthFrame";
import { SessionRestore } from "../../../components/auth/SessionRestore";
import { browserSession } from "../../../lib/auth-server";
import { dashboardPath } from "../../../lib/auth-shared";

export default async function Restore() {
  const session = await browserSession();
  if (session.state === "authenticated") redirect(dashboardPath(session.user.role));
  if (session.state === "anonymous" && !session.canRefresh) redirect("/login?expired=1");
  return <AuthFrame title="Restore your session"><SessionRestore /></AuthFrame>;
}
