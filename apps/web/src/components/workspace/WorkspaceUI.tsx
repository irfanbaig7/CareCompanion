import { LoaderCircle, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export const controlClass = "care-control care-input care-transition px-3 py-2 text-base sm:text-sm";
export const primaryClass = "care-control care-action-primary care-transition inline-flex max-w-full items-center justify-center gap-2 px-4 py-2 text-center text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60";
export const secondaryClass = "care-control care-action care-transition inline-flex max-w-full items-center justify-center gap-2 px-3 py-2 text-center text-sm font-semibold text-foreground disabled:cursor-not-allowed disabled:opacity-60";
export const ghostClass = "care-control care-transition inline-flex max-w-full items-center justify-center gap-2 rounded-xl border border-transparent px-3 py-2 text-center text-sm font-medium text-secondary hover:border-edge hover:bg-surface-raised hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60";

export function Avatar({ name, className = "size-9" }: { name: string; className?: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  return <span aria-hidden="true" className={`spatial-icon border-accent-edge bg-accent-wash font-semibold text-accent-ink ${className}`}>{initials}</span>;
}

export function Panel({ title, children, className = "" }: { title?: string; children: ReactNode; className?: string }) {
  return <section className={`care-surface p-4 sm:p-6 ${className}`}>
    {title && <h2 className="mb-4 text-lg leading-snug font-semibold wrap-break-word">{title}</h2>}
    {children}
  </section>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-2 text-sm font-medium text-secondary">{label}{children}</label>;
}

export function Status({ value }: { value: string }) {
  const tone = ["confirmed", "paid", "resolved", "completed", "executed", "active"].includes(value)
    ? "bg-success-wash text-success-ink" : ["failed", "cancelled", "rejected", "void"].includes(value)
    ? "bg-danger-wash text-danger-ink" : ["pending", "open", "unpaid", "in_progress", "partially_paid"].includes(value)
    ? "bg-warning-wash text-warning-ink" : "bg-surface-raised text-secondary";
  return <span className={`inline-flex items-center gap-1.5 rounded-full border border-current/25 px-2.5 py-1 text-xs font-semibold capitalize ${tone}`}>
    <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current opacity-60" />{value.replaceAll("_", " ")}
  </span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-edge-strong bg-surface-inset px-4 py-6 text-sm leading-relaxed text-muted">{children}</p>;
}

export function EmptyState({ icon: Icon, title, children, action }: {
  icon: LucideIcon; title: string; children: ReactNode; action?: ReactNode;
}) {
  return <div className="grid min-h-44 place-content-center justify-items-center gap-2 px-3 py-6 text-center sm:px-6">
    <span className="spatial-icon mb-1 size-11 border-accent-edge text-accent-ink">
      <Icon className="size-5" strokeWidth={1.65} aria-hidden="true" />
    </span>
    <p className="font-semibold tracking-tight">{title}</p>
    <div className="max-w-[42ch] text-sm leading-relaxed text-muted">{children}</div>
    {action && <div className="mt-2">{action}</div>}
  </div>;
}

export function Failure({ message, retry }: { message: string; retry?: () => void }) {
  return <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger-edge bg-danger-wash px-4 py-3 text-sm text-danger-ink">
    <p>{message}</p>{retry && <button type="button" className={secondaryClass} onClick={retry}>Retry</button>}
  </div>;
}

export function Spinner({ className = "size-4" }: { className?: string }) {
  return <LoaderCircle aria-hidden="true" strokeWidth={2} className={`shrink-0 motion-safe:animate-spin ${className}`} />;
}

export function Loading({ children = "Loading…", className = "min-h-16 justify-center" }: { children?: ReactNode; className?: string }) {
  return <div role="status" className={`flex items-center text-accent-ink ${className}`}>
    <Spinner className="size-5" />
    <span className="sr-only">{children}</span>
  </div>;
}

export function Pagination({ page, limit, total, change }: { page: number; limit: number; total: number; change: (page: number) => void }) {
  if (total <= limit) return null;
  return <nav aria-label="List pages" className="mt-4 flex flex-wrap items-center gap-3 text-sm text-muted">
    <button type="button" className={secondaryClass} disabled={page <= 1} onClick={() => change(page - 1)}>Previous</button>
    <span>Page {page} of {Math.ceil(total / limit)}</span>
    <button type="button" className={secondaryClass} disabled={page * limit >= total} onClick={() => change(page + 1)}>Next</button>
  </nav>;
}
