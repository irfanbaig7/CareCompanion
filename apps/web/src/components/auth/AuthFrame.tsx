import { Activity } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

export function AuthFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-116 flex-col justify-center gap-6 px-4 py-10 sm:px-6 sm:py-16">
      <Link href="/" className="flex min-h-11 items-center gap-3 self-start rounded-lg text-base font-semibold text-teal-950 focus-visible:outline-2 focus-visible:outline-teal-700">
        <span className="grid size-9 place-items-center rounded-lg bg-teal-800 text-white"><Activity className="size-5" aria-hidden="true" /></span>
        CareCompanion
      </Link>
      <section className="care-surface p-5 sm:p-8">
        <h1 className="text-3xl font-semibold tracking-tight text-stone-950">{title}</h1>
        {children}
      </section>
    </main>
  );
}
