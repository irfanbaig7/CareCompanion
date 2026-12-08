import { cookies } from "next/headers";

import { authCookies, isUserView, type UserView } from "./auth-shared";

type CookieReader = { get(name: string): { value: string } | undefined };

export function authCookieHeader(source: CookieReader, names: readonly string[]): string {
  return names.flatMap((name) => {
    const value = source.get(name)?.value;
    return value && /^[\w.-]+$/.test(value) ? [`${name}=${value}`] : [];
  }).join("; ");
}

export function authUpstream(path: string): URL | null {
  return apiUpstream(`auth/${path}`);
}

export function apiUpstream(path: string): URL | null {
  const configured = process.env.API_BASE_URL;
  if (!configured) return null;

  try {
    const base = new URL(configured);
    const loopbackDev = process.env.NODE_ENV === "development" && base.protocol === "http:" &&
      ["127.0.0.1", "localhost"].includes(base.hostname);
    if ((!loopbackDev && base.protocol !== "https:") || base.username || base.password) return null;
    return new URL(`/api/v1/${path}`, base);
  } catch {
    return null;
  }
}

type BrowserSession =
  | { state: "authenticated"; user: UserView }
  | { state: "anonymous"; canRefresh: boolean }
  | { state: "unavailable" };

export async function browserSession(): Promise<BrowserSession> {
  const requestCookies = await cookies();
  const anonymous = { state: "anonymous" as const, canRefresh: requestCookies.has(authCookies.refresh) };
  if (!requestCookies.has(authCookies.access)) return anonymous;

  const url = authUpstream("me");
  if (!url) return { state: "unavailable" };

  try {
    const response = await fetch(url, {
      cache: "no-store",
      redirect: "error",
      headers: { cookie: authCookieHeader(requestCookies, [authCookies.access]) },
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 401) return anonymous;
    if (response.ok) {
      const user: unknown = await response.json();
      if (isUserView(user)) return { state: "authenticated", user };
    }
  } catch {
    return { state: "unavailable" };
  }

  return { state: "unavailable" };
}
