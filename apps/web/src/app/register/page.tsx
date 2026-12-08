import { redirect } from "next/navigation";

import { AuthForm } from "../../components/auth/AuthForm";
import { AuthFrame } from "../../components/auth/AuthFrame";
import { browserSession } from "../../lib/auth-server";
import { dashboardPath } from "../../lib/auth-shared";

export default async function Register() {
  const session = await browserSession();
  if (session.state === "authenticated") redirect(dashboardPath(session.user.role));

  return <AuthFrame title="Create a patient account"><AuthForm mode="register" /></AuthFrame>;
}
