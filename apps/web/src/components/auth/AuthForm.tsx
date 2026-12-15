"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import { authenticate } from "../../lib/auth-client";
import { dashboardPath } from "../../lib/auth-shared";
import { useClientReady } from "../../lib/use-client-ready";
import { Spinner, controlClass, primaryClass } from "../workspace/WorkspaceUI";

const inputStyle = `mt-2 block ${controlClass}`;

export function AuthForm({ mode, expired = false }: { mode: "login" | "register"; expired?: boolean }) {
  const registration = mode === "register";
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const disabled = !useClientReady() || busy;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setMessage("");
    setBusy(true);
    const values = new FormData(event.currentTarget);
    const form = {
      email: String(values.get("email") ?? ""),
      password: String(values.get("password") ?? ""),
      ...(registration ? { display_name: String(values.get("display_name") ?? "") } : {}),
    };
    try {
      const user = await authenticate(mode, form);
      window.location.replace(dashboardPath(user.role));
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : "Please try again.");
      setBusy(false);
    }
  }

  return (
    <>
      {registration && <p className="mt-3 text-sm leading-relaxed text-muted">Create a patient account with fictional demo information.</p>}
      {expired && <p role="status" className="mt-3 text-sm text-secondary">Your session expired. Sign in to continue.</p>}
      <form method="post" className="mt-6 space-y-5" onSubmit={submit} aria-busy={disabled}>
        {registration && (
          <label className="block text-sm font-medium">
            Name
            <input className={inputStyle} name="display_name" autoComplete="name" required maxLength={100} disabled={disabled} />
          </label>
        )}
        <label className="block text-sm font-medium">
          Email
          <input className={inputStyle} name="email" type="email" autoComplete="username" required maxLength={254} disabled={disabled} />
        </label>
        <label className="block text-sm font-medium">
          Password
          <input className={inputStyle} name="password" type="password" autoComplete={registration ? "new-password" : "current-password"} required minLength={registration ? 12 : 1} maxLength={128} disabled={disabled} aria-describedby={registration ? "password-help" : undefined} />
          {registration && <span id="password-help" className="mt-2 block text-xs font-normal text-muted">Use at least 12 characters.</span>}
        </label>
        {message && <p role="alert" className="rounded-lg bg-danger-wash px-3 py-2 text-sm text-danger-ink">{message}</p>}
        <button type="submit" disabled={disabled} className={`w-full ${primaryClass}`}>
          {busy && <Spinner />}
          {busy ? (registration ? "Creating account…" : "Signing in…") : (registration ? "Create account" : "Sign in")}
        </button>
      </form>
      <p className="mt-6 text-sm text-muted">
        {registration ? "Already registered? " : "Need a patient account? "}
        <Link href={registration ? "/login" : "/register"} className="font-semibold text-accent-ink underline-offset-4 hover:underline">
          {registration ? "Sign in" : "Register"}
        </Link>
      </p>
    </>
  );
}
