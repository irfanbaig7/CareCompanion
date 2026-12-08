import type { NextRequest } from "next/server";

import { authCookies } from "../../../../lib/auth-shared";
import { authCookieHeader, authUpstream } from "../../../../lib/auth-server";

export const runtime = "nodejs";

const methods = {
  csrf: "GET",
  me: "GET",
  register: "POST",
  login: "POST",
  refresh: "POST",
  logout: "POST",
} as const;

const inboundCookies = {
  csrf: [authCookies.csrf],
  me: [authCookies.access],
  register: [authCookies.csrf],
  login: [authCookies.csrf],
  refresh: [authCookies.csrf, authCookies.refresh],
  logout: [authCookies.csrf, authCookies.refresh, authCookies.access],
} satisfies Record<keyof typeof methods, readonly string[]>;

function error(status: number, code: string, message: string): Response {
  return Response.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function readJsonBody(request: NextRequest): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let size = 0;

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 8192) {
        await reader.cancel();
        return null;
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
  } finally {
    reader.releaseLock();
  }
  chunks.push(decoder.decode());
  return chunks.join("");
}

async function relay(request: NextRequest, { params }: { params: Promise<{ operation: string }> }) {
  const { operation } = await params;
  if (!Object.hasOwn(methods, operation)) return error(404, "not_found", "Unknown operation.");
  const key = operation as keyof typeof methods;
  const method = methods[key];
  if (method !== request.method) return error(405, "method_not_allowed", "Method not allowed.");

  const url = authUpstream(operation);
  if (!url) return error(503, "auth_unavailable", "Authentication is temporarily unavailable.");

  try {
    const headers = new Headers({ cookie: authCookieHeader(request.cookies, inboundCookies[key]) });
    for (const name of ["origin", "x-csrf-token"]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }

    let body: string | undefined;
    if (operation === "login" || operation === "register") {
      if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
        return error(415, "invalid_request", "Send the form as JSON.");
      }
      const input = await readJsonBody(request);
      if (input === null) return error(413, "invalid_request", "The form is too large.");
      body = input;
      headers.set("Content-Type", "application/json");
    }

    const upstream = await fetch(url, {
      method,
      headers,
      body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    const outgoing = new Headers({ "Cache-Control": "no-store" });
    for (const name of ["content-type", "retry-after", "x-request-id"]) {
      const value = upstream.headers.get(name);
      if (value) outgoing.set(name, value);
    }
    for (const value of upstream.headers.getSetCookie()) {
      if (Object.values(authCookies).some((name) => value.startsWith(`${name}=`))) {
        outgoing.append("Set-Cookie", value);
      }
    }
    return new Response(upstream.body, { status: upstream.status, headers: outgoing });
  } catch {
    return error(503, "auth_unavailable", "Authentication is temporarily unavailable.");
  }
}

export { relay as GET, relay as POST };
