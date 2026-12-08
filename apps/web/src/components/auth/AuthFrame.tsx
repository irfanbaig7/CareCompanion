import Link from "next/link";
import type { ReactNode } from "react";

export function AuthFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-6 py-14 sm:py-20">
      <Link href="/" className="self-start text-sm font-semibold text-teal-900 hover:underline">
        CareCompanion
      </Link>
      <section className="mt-8 rounded-2xl border border-stone-200 bg-white p-6 sm:p-8">
        <h1 className="text-3xl font-semibold tracking-tight text-stone-950">{title}</h1>
        {children}
      </section>
    </main>
  );
}
