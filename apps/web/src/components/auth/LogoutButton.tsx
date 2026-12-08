"use client";

import { useState } from "react";

import { signOut } from "../../lib/auth-client";

export function LogoutButton() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function logout() {
    setMessage("");
    setBusy(true);
    try {
      await signOut();
      window.location.replace("/login");
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : "Unable to sign out. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div>
      <button type="button" onClick={logout} disabled={busy} className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium hover:bg-stone-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-60">
        {busy ? "Signing out…" : "Sign out"}
      </button>
      {message && <p role="alert" className="mt-2 text-sm text-red-800">{message}</p>}
    </div>
  );
}
