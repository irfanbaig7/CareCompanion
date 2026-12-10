"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { authenticate, AuthRequestError } from "../../lib/auth-client";
import { dashboardPath, type UserView } from "../../lib/auth-shared";
import { primaryClass } from "../workspace/WorkspaceUI";

let inFlight: Promise<UserView> | null = null;

function refreshOnce(): Promise<UserView> {
  inFlight ??= authenticate("refresh").finally(() => { inFlight = null; });
  return inFlight;
}

export function SessionRestore() {
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    refreshOnce().then((user) => {
      if (active) window.location.replace(dashboardPath(user.role));
    }).catch((failure: unknown) => {
      if (!active) return;
      if (failure instanceof AuthRequestError && failure.status === 401) {
        window.location.replace("/login?expired=1");
      } else {
        setError("We couldn’t renew your session. Try again or sign in.");
      }
    });
    return () => { active = false; };
  }, [retry]);

  if (!error) return <p role="status" className="mt-4 text-sm text-muted">Renewing your session…</p>;

  return (
    <div className="mt-4 space-y-4 text-sm">
      <p role="alert" className="text-danger-ink">{error}</p>
      <div className="flex items-center gap-5">
        <button type="button" onClick={() => { setError(null); setRetry((count) => count + 1); }} className={primaryClass}>Try again</button>
        <Link href="/login" className="font-semibold text-accent-ink hover:underline">Sign in</Link>
      </div>
    </div>
  );
}
