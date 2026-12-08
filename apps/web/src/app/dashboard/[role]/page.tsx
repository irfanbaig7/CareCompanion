import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { AuthFrame } from "../../../components/auth/AuthFrame";
import { LogoutButton } from "../../../components/auth/LogoutButton";
import { browserSession } from "../../../lib/auth-server";
import { dashboardPath, isRole, roleLabels } from "../../../lib/auth-shared";

export default async function RoleDashboard({ params }: { params: Promise<{ role: string }> }) {
  const { role } = await params;
  if (!isRole(role)) notFound();

  const session = await browserSession();
  if (session.state === "anonymous") redirect(session.canRefresh ? "/session/restore" : "/login");
  if (session.state === "unavailable") {
    return <AuthFrame title="Sign-in service unavailable"><p className="mt-4 text-sm text-stone-600">Refresh the page to try again.</p></AuthFrame>;
  }
  if (session.user.role !== role) redirect(dashboardPath(session.user.role));

  return (
    <main className="mx-auto max-w-5xl px-6 py-12 sm:px-10">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-5">
        <Link href="/" className="font-semibold text-teal-900 hover:underline">CareCompanion</Link>
        <LogoutButton />
      </header>
      <h1 className="mt-12 text-4xl leading-tight font-semibold tracking-tight">{roleLabels[role]} dashboard</h1>
      <dl className="mt-7 grid max-w-md gap-5 rounded-xl border border-stone-200 bg-white p-6 text-sm">
        <div><dt className="text-stone-600">Name</dt><dd className="mt-1 font-medium">{session.user.display_name}</dd></div>
        <div><dt className="text-stone-600">Email</dt><dd className="mt-1 break-all font-medium">{session.user.email}</dd></div>
      </dl>
    </main>
  );
}
