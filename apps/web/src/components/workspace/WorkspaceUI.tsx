import type { ReactNode } from "react";

export const controlClass = "w-full rounded-lg border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-60";
export const primaryClass = "inline-flex items-center justify-center gap-2 rounded-lg bg-teal-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:cursor-not-allowed disabled:opacity-50";
export const secondaryClass = "inline-flex items-center justify-center gap-2 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-800 hover:bg-stone-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:cursor-not-allowed disabled:opacity-50";

export function Panel({ title, children }: { title?: string; children: ReactNode }) {
  return <section className="min-w-0 rounded-xl border border-stone-200 bg-white p-4 sm:p-6">
    {title && <h2 className="mb-4 text-lg font-semibold tracking-tight text-stone-950">{title}</h2>}
    {children}
  </section>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid gap-1.5 text-sm font-medium text-stone-800">{label}{children}</label>;
}

export function Status({ value }: { value: string }) {
  const tone = ["confirmed", "paid", "resolved", "completed", "executed", "active"].includes(value)
    ? "bg-teal-50 text-teal-900" : ["failed", "cancelled", "rejected", "void"].includes(value)
    ? "bg-red-50 text-red-800" : ["pending", "open", "unpaid", "in_progress", "partially_paid"].includes(value)
    ? "bg-amber-50 text-amber-950" : "bg-stone-100 text-stone-700";
  return <span className={`inline-flex rounded-md px-2 py-1 text-xs font-semibold capitalize ${tone}`}>{value.replaceAll("_", " ")}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed border-stone-300 px-4 py-6 text-center text-sm text-stone-600">{children}</p>;
}

export function Failure({ message, retry }: { message: string; retry?: () => void }) {
  return <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-900">
    <p>{message}</p>{retry && <button type="button" className={secondaryClass} onClick={retry}>Retry</button>}
  </div>;
}

export function Loading({ children = "Loading…" }: { children?: ReactNode }) {
  return <p role="status" className="rounded-lg bg-stone-100 p-4 text-sm text-stone-600">{children}</p>;
}

export function Pagination({ page, limit, total, change }: { page: number; limit: number; total: number; change: (page: number) => void }) {
  if (total <= limit) return null;
  return <nav aria-label="List pages" className="mt-4 flex flex-wrap items-center gap-3 text-sm text-stone-600">
    <button type="button" className={secondaryClass} disabled={page <= 1} onClick={() => change(page - 1)}>Previous</button>
    <span>Page {page} of {Math.ceil(total / limit)}</span>
    <button type="button" className={secondaryClass} disabled={page * limit >= total} onClick={() => change(page + 1)}>Next</button>
  </nav>;
}
