"use client";

import { Menu } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { roleLabels, type UserView } from "../../lib/auth-shared";
import { useClientReady } from "../../lib/use-client-ready";
import { LogoutButton } from "../auth/LogoutButton";
import { secondaryClass } from "./WorkspaceUI";
import { linksFor, workspaceIcon as WorkspaceIcon, type Section } from "./navigation";

function Navigation({ user, section, close }: { user: UserView; section: Section; close?: () => void }) {
  return <nav aria-label="Workspace navigation" className="space-y-0.5">
    {linksFor(user.role).map(({ section: item, title, href, icon: Icon }) => (
      <Link key={item} href={href} onClick={close} aria-current={item === section ? "page" : undefined}
        className={`care-transition flex min-h-11 items-center gap-3 rounded-lg border-s-2 px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-teal-700 lg:min-h-9 ${item === section ? "border-teal-700 bg-teal-50 font-semibold text-teal-950" : "border-transparent text-stone-700 hover:bg-stone-100"}`}>
        <Icon className="size-4 shrink-0" aria-hidden="true" />{title}
      </Link>
    ))}
  </nav>;
}

export function WorkspaceShell({ user, section, title, children }: {
  user: UserView; section: Section; title: string; children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const ready = useClientReady();
  return <div className="min-h-dvh bg-stone-50 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[16rem_minmax(0,1fr)]">
    <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-30 focus:rounded-lg focus:bg-white focus:p-3">Skip to content</a>
    <aside className="hidden border-r border-stone-200 bg-white px-4 py-5 lg:block">
      <div className="sticky top-5 max-h-[calc(100dvh-2.5rem)] space-y-6 overflow-y-auto px-1">
        <Link href="/" className="flex items-center gap-3 px-2 text-sm font-bold text-teal-950">
          <span className="grid size-9 place-items-center rounded-lg bg-teal-800 text-white"><WorkspaceIcon className="size-5" aria-hidden="true" /></span>
          CareCompanion
        </Link>
        <Navigation user={user} section={section} />
      </div>
    </aside>
    <div className="min-w-0">
      <header className="flex min-h-16 flex-wrap items-center gap-3 border-b border-stone-200 bg-white px-4 py-2 sm:px-6 lg:px-8">
        <div className="relative lg:hidden">
          <button type="button" disabled={!ready} aria-expanded={menuOpen} aria-controls="mobile-workspace-menu"
            onClick={() => setMenuOpen((open) => !open)}
            className={secondaryClass}>
            <Menu className="size-4" aria-hidden="true" /> Menu
          </button>
          <div id="mobile-workspace-menu" hidden={!menuOpen}
            className="care-surface absolute z-20 mt-2 max-h-[75dvh] w-64 max-w-[85vw] overflow-y-auto p-2">
            <Navigation user={user} section={section} close={() => setMenuOpen(false)} />
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-stone-900">{user.display_name}</p>
          <p className="text-xs text-stone-600">{roleLabels[user.role]} workspace</p>
        </div>
        <LogoutButton />
      </header>
      <main id="main-content" className="mx-auto max-w-360 px-4 pt-6 pb-12 sm:px-6 lg:px-8 lg:pt-8">
        <h1 className="mb-6 text-3xl leading-tight font-semibold tracking-tight wrap-break-word text-stone-950 sm:text-4xl">{title}</h1>
        {children}
      </main>
    </div>
  </div>;
}
