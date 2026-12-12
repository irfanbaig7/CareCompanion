"use client";

import { useState } from "react";

import { signOut } from "../../lib/auth-client";
import { useClientReady } from "../../lib/use-client-ready";
import { ghostClass } from "../workspace/WorkspaceUI";

export function LogoutButton() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const disabled = !useClientReady() || busy;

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
    <div className="shrink-0">
      <button type="button" onClick={logout} disabled={disabled} className={`${ghostClass} whitespace-nowrap`}>
        {busy ? "Signing out…" : "Sign out"}
      </button>
      {message && <p role="alert" className="mt-2 text-sm text-danger-ink">{message}</p>}
    </div>
  );
}
