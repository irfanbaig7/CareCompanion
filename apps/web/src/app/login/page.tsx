import { redirect } from "next/navigation";

import { AuthForm } from "../../components/auth/AuthForm";
import { AuthFrame } from "../../components/auth/AuthFrame";
import { browserSession } from "../../lib/auth-server";
import { dashboardPath } from "../../lib/auth-shared";

export default async function Login({ searchParams }: { searchParams: Promise<{ expired?: string }> }) {
  const session = await browserSession();
  if (session.state === "authenticated") redirect(dashboardPath(session.user.role));

  const { expired } = await searchParams;
  return <AuthFrame title="Sign in"><AuthForm mode="login" expired={expired === "1"} /></AuthFrame>;
}
