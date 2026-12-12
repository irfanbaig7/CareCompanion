"use client";

import { Menu, X } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";

import { roleLabels, type UserView } from "../../lib/auth-shared";
import { useClientReady } from "../../lib/use-client-ready";
import { LogoutButton } from "../auth/LogoutButton";
import { CareBrand } from "./CareBrand";
import { Avatar, secondaryClass } from "./WorkspaceUI";
import { linksFor, sections, type Section } from "./navigation";

function Navigation({ user, section, close }: { user: UserView; section: Section; close?: () => void }) {
  return <nav aria-label="Workspace navigation" className="grid gap-0.5">
    {linksFor(user.role).map(({ section: item, navTitle, href, icon: Icon }) => (
      <Link key={item} href={href} onClick={close} aria-current={item === section ? "page" : undefined}
        className="spatial-nav-link care-transition flex min-h-11 items-center gap-2.5 rounded-xl border border-transparent px-2 py-1 text-sm font-medium text-secondary hover:bg-surface-raised lg:min-h-9">
        <span className="spatial-icon size-8 lg:size-6"><Icon className="size-4" strokeWidth={1.65} aria-hidden="true" /></span>
        <span className="min-w-0 whitespace-nowrap">{navTitle}</span>
      </Link>
    ))}
  </nav>;
}

export function WorkspaceShell({ user, section, title, children }: {
  user: UserView; section: Section; title: string; children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const ready = useClientReady();
  const SectionIcon = sections[section].icon;
  return <div className={`workspace-frame ${user.role === "patient" ? "patient-workspace" : ""}`}>
    <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-xl focus:bg-canvas focus:p-3">Skip to content</a>
    <header className="spatial-bar relative z-20 mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 p-2.5 sm:px-4 lg:mb-4">
      <div className="hidden shrink-0 sm:block"><CareBrand /></div>
      <div className="relative lg:hidden" onKeyDown={(event) => {
        if (event.key === "Escape" && menuOpen) {
          setMenuOpen(false);
          menuButton.current?.focus();
        }
      }}>
        <button ref={menuButton} type="button" disabled={!ready} aria-expanded={menuOpen} aria-controls="mobile-workspace-menu"
            onClick={() => setMenuOpen((open) => !open)}
            className={secondaryClass}>
          {menuOpen ? <X className="size-4" aria-hidden="true" /> : <Menu className="size-4" aria-hidden="true" />} Menu
        </button>
        <div id="mobile-workspace-menu" hidden={!menuOpen}
          className="spatial-menu absolute start-0 z-20 mt-3 max-h-[75dvh] w-64 max-w-[calc(100vw-3rem)] overflow-y-auto p-2">
          <div className="mb-2 px-2 sm:hidden"><CareBrand /></div>
          <Navigation user={user} section={section} close={() => setMenuOpen(false)} />
        </div>
      </div>
      <div className="ms-auto flex min-w-0 flex-1 items-center justify-end gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="hidden md:block"><Avatar name={user.display_name} /></span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{user.display_name}</p>
            {user.role === "patient"
              ? <p className="truncate text-xs text-muted" title={user.email}>{user.email}</p>
              : <p className="text-xs text-muted">{roleLabels[user.role]} workspace</p>}
          </div>
        </div>
        <LogoutButton />
      </div>
    </header>
    <div className="spatial-layout">
      <aside className="spatial-dock hidden p-2 lg:block">
        <Navigation user={user} section={section} />
      </aside>
      <main id="main-content" tabIndex={-1} className="spatial-window spatial-content">
        {section !== "overview" && <div className="mb-5 flex min-w-0 items-center gap-3 sm:mb-7 sm:gap-4">
          <span className="spatial-icon size-11 text-accent-ink sm:size-13"><SectionIcon className="size-5 sm:size-6" strokeWidth={1.65} aria-hidden="true" /></span>
          <h1 className="spatial-heading">{title}</h1>
        </div>}
        {children}
      </main>
    </div>
  </div>;
}
