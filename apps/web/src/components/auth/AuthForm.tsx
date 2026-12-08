"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import { authenticate } from "../../lib/auth-client";
import { dashboardPath } from "../../lib/auth-shared";

const inputStyle = "mt-2 block w-full rounded-lg border border-stone-300 bg-white px-3 py-2.5 text-stone-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700";

export function AuthForm({ mode, expired = false }: { mode: "login" | "register"; expired?: boolean }) {
  const registration = mode === "register";
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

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
      {registration && <p className="mt-3 text-sm leading-relaxed text-stone-600">Create a patient account with fictional demo information.</p>}
      {expired && <p role="status" className="mt-3 text-sm text-stone-700">Your session expired. Sign in to continue.</p>}
      <form className="mt-6 space-y-5" onSubmit={submit} aria-busy={busy}>
        {registration && (
          <label className="block text-sm font-medium">
            Name
            <input className={inputStyle} name="display_name" autoComplete="name" required maxLength={100} disabled={busy} />
          </label>
        )}
        <label className="block text-sm font-medium">
          Email
          <input className={inputStyle} name="email" type="email" autoComplete="username" required maxLength={254} disabled={busy} />
        </label>
        <label className="block text-sm font-medium">
          Password
          <input className={inputStyle} name="password" type="password" autoComplete={registration ? "new-password" : "current-password"} required minLength={registration ? 12 : 1} maxLength={128} disabled={busy} aria-describedby={registration ? "password-help" : undefined} />
          {registration && <span id="password-help" className="mt-2 block text-xs font-normal text-stone-600">Use at least 12 characters.</span>}
        </label>
        {message && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{message}</p>}
        <button type="submit" disabled={busy} className="w-full rounded-lg bg-teal-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-60">
          {busy ? (registration ? "Creating account…" : "Signing in…") : (registration ? "Create account" : "Sign in")}
        </button>
      </form>
      <p className="mt-6 text-sm text-stone-600">
        {registration ? "Already registered? " : "Need a patient account? "}
        <Link href={registration ? "/login" : "/register"} className="font-semibold text-teal-800 underline-offset-4 hover:underline">
          {registration ? "Sign in" : "Register"}
        </Link>
      </p>
    </>
  );
}
