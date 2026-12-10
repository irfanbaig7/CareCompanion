import type { ReactNode } from "react";

import { CareBrand, CareSymbol } from "../workspace/CareBrand";

export function AuthFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-224 flex-col justify-center gap-3 px-4 py-6 sm:px-6 sm:py-10">
      <header className="spatial-bar flex items-center justify-between gap-3 px-4 py-2">
        <CareBrand />
        <span className="text-end text-xs text-muted sm:text-sm">Fictional demo</span>
      </header>
      <div className="spatial-window grid gap-4 p-4 sm:p-6 md:grid-cols-[0.85fr_minmax(0,1fr)]">
        <div className="care-surface spatial-highlight hidden place-items-center p-5 md:grid"><CareSymbol /></div>
        <section className="care-surface p-5 sm:p-7">
          <h1 className="spatial-heading">{title}</h1>
          {children}
        </section>
      </div>
    </main>
  );
}
