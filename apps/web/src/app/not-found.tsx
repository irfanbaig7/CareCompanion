import Link from "next/link";

import { AuthFrame } from "../components/auth/AuthFrame";
import { secondaryClass } from "../components/workspace/WorkspaceUI";

export default function NotFound() {
  return <AuthFrame title="Page not found">
    <p className="mt-4 text-sm leading-relaxed text-muted">This page is unavailable. Use your workspace navigation or return to the home page.</p>
    <Link className={`${secondaryClass} mt-5`} href="/">Back to home</Link>
  </AuthFrame>;
}
