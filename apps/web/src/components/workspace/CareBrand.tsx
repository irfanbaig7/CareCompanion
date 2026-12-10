import { Activity } from "lucide-react";
import Link from "next/link";

export function CareBrand({ className = "" }: { className?: string }) {
  return <Link href="/" className={`inline-flex min-h-11 items-center gap-2.5 rounded-xl text-sm font-semibold tracking-tight ${className}`}>
    <span className="spatial-brand-mark size-9">
      <Activity className="size-5" strokeWidth={1.8} aria-hidden="true" />
    </span>
    CareCompanion
  </Link>;
}

export function CareSymbol() {
  return <div className="spatial-symbol" aria-hidden="true">
    <span><Activity strokeWidth={1.35} /></span>
  </div>;
}
