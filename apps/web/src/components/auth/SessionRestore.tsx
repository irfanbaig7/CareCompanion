"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { authenticate, AuthRequestError } from "../../lib/auth-client";
import { dashboardPath, type UserView } from "../../lib/auth-shared";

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

  if (!error) return <p role="status" className="mt-4 text-sm text-stone-600">Renewing your session…</p>;

  return (
    <div className="mt-4 space-y-4 text-sm">
      <p role="alert" className="text-red-800">{error}</p>
      <div className="flex items-center gap-5">
        <button type="button" onClick={() => { setError(null); setRetry((count) => count + 1); }} className="rounded-lg bg-teal-800 px-4 py-2 font-semibold text-white hover:bg-teal-900">Try again</button>
        <Link href="/login" className="font-semibold text-teal-800 hover:underline">Sign in</Link>
      </div>
    </div>
  );
}
