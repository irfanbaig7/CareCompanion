import type { NextRequest } from "next/server";

import { authCookieHeader, apiUpstream } from "./auth-server";
import { authCookies } from "./auth-shared";

type Workspace = "hospital" | "assistant";

const id = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const pattern = (route: string) => new RegExp(`^${route}$`);
const routes = {
  hospital: {
    GET: pattern(`(?:patients(?:/me|/${id})?|doctor/(?:patients|slots)|departments|doctors(?:/${id}(?:/slots)?)?|appointments(?:/${id})?|bills(?:/${id})?|tickets(?:/${id})?|admin/users)`),
    POST: pattern(`(?:patients|doctor/slots|admin/(?:departments|doctors|users|care-assignments)|appointments(?:/${id}/(?:cancel|reschedule|complete|no-show))?|bills|tickets(?:/${id}/events)?)`),
    PATCH: pattern(`(?:patients/me|doctor/slots/${id}|admin/(?:departments|doctors)/${id}|bills/${id}/status|tickets/${id})`),
    DELETE: pattern(`doctor/slots/${id}`),
  },
  assistant: {
    GET: pattern(`(?:conversations(?:/${id}/messages)?|runs/${id}(?:/events)?|approvals(?:/${id})?)`),
    POST: pattern(`(?:conversations(?:/${id}/runs)?|runs/${id}/cancel|approvals/${id}/(?:approve|reject))`),
    PATCH: pattern("(?!)"),
    DELETE: pattern(`conversations/${id}`),
  },
};

function relayError(status: number, code: string, message: string) {
  return Response.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function boundedBody(request: NextRequest): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return body + decoder.decode();
      size += value.byteLength;
      if (size > 16_384) {
        await reader.cancel();
        return null;
      }
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function relayWorkspace(workspace: Workspace, request: NextRequest, path: string[]) {
  const endpoint = path.join("/");
  const methods = routes[workspace];
  if (!Object.hasOwn(methods, request.method) || !methods[request.method as keyof typeof methods].test(endpoint)) {
    return relayError(404, "not_found", "This operation is not available.");
  }

  const upstream = apiUpstream(endpoint);
  if (!upstream) return relayError(503, "api_unavailable", "The care service is unavailable.");
  upstream.search = request.nextUrl.search;
  const mutation = request.method !== "GET";
  const stream = workspace === "assistant" && endpoint.endsWith("/events");

  try {
    const headers = new Headers({
      Accept: stream ? "text/event-stream" : "application/json",
      Cookie: authCookieHeader(request.cookies, mutation ? [authCookies.access, authCookies.csrf] : [authCookies.access]),
    });
    if (mutation) {
      for (const field of ["origin", "x-csrf-token", "idempotency-key"]) {
        const value = request.headers.get(field);
        if (value) headers.set(field, value);
      }
    }
    let body: string | undefined;
    if (mutation && request.body) {
      if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
        return relayError(415, "invalid_request", "Send the request as JSON.");
      }
      const data = await boundedBody(request);
      if (data === null) return relayError(413, "request_too_large", "The request is too large.");
      headers.set("Content-Type", "application/json");
      body = data;
    }
    const result = await fetch(upstream, {
      method: request.method, headers, body, cache: "no-store", redirect: "error",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(stream ? 85000 : 20000)]),
    });
    const responseHeaders = new Headers({ "Cache-Control": "no-store" });
    for (const field of ["content-type", "retry-after", "x-request-id"]) {
      const value = result.headers.get(field);
      if (value) responseHeaders.set(field, value);
    }
    return new Response(result.body, { status: result.status, headers: responseHeaders });
  } catch {
    return relayError(503, "api_unavailable", "The care service is unavailable.");
  }
}
