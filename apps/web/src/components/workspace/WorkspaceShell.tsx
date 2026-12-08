import { Menu } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { roleLabels, type UserView } from "../../lib/auth-shared";
import { LogoutButton } from "../auth/LogoutButton";
import { linksFor, workspaceIcon as WorkspaceIcon, type Section } from "./navigation";

function Navigation({ user, section }: { user: UserView; section: Section }) {
  return <nav aria-label="Workspace navigation" className="space-y-1">
    {linksFor(user.role).map(({ section: item, title, href, icon: Icon }) => (
      <Link key={item} href={href} aria-current={item === section ? "page" : undefined}
        className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-teal-600 ${item === section ? "bg-teal-50 text-teal-950" : "text-stone-700 hover:bg-stone-100"}`}>
        <Icon className="size-4 shrink-0" aria-hidden="true" />{title}
      </Link>
    ))}
  </nav>;
}

export function WorkspaceShell({ user, section, title, children }: {
  user: UserView; section: Section; title: string; children: ReactNode;
}) {
  return <div className="min-h-dvh bg-stone-50 md:grid md:grid-cols-[15.5rem_minmax(0,1fr)]">
    <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-30 focus:rounded-lg focus:bg-white focus:p-3">Skip to content</a>
    <aside className="hidden border-r border-stone-200 bg-white px-4 py-6 md:block">
      <div className="sticky top-6 space-y-7">
        <Link href="/" className="flex items-center gap-3 px-2 text-sm font-bold text-teal-950">
          <span className="grid size-9 place-items-center rounded-lg bg-teal-800 text-white"><WorkspaceIcon className="size-5" aria-hidden="true" /></span>
          CareCompanion
        </Link>
        <Navigation user={user} section={section} />
      </div>
    </aside>
    <div className="min-w-0">
      <header className="flex min-h-20 flex-wrap items-center gap-x-4 gap-y-3 border-b border-stone-200 bg-white px-4 py-3 sm:px-7 lg:px-10">
        <details className="relative md:hidden">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg border border-stone-300 px-3 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-teal-600 [&::-webkit-details-marker]:hidden">
            <Menu className="size-4" aria-hidden="true" /> Menu
          </summary>
          <div className="absolute z-20 mt-2 w-56 max-w-[80vw] rounded-xl border border-stone-200 bg-white p-2 shadow-lg">
            <Navigation user={user} section={section} />
          </div>
        </details>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-stone-900">{user.display_name}</p>
          <p className="text-xs text-stone-600">{roleLabels[user.role]} workspace</p>
        </div>
        <LogoutButton />
      </header>
      <main id="main-content" className="mx-auto max-w-6xl px-4 pt-7 pb-12 sm:px-7 lg:px-10">
        <h1 className="mb-6 text-3xl font-semibold tracking-tight text-stone-950 sm:text-4xl">{title}</h1>
        {children}
      </main>
    </div>
  </div>;
}
