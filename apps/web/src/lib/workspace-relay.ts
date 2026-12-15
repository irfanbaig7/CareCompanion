import type { NextRequest } from "next/server";

import { authCookieHeader, apiUpstream } from "./auth-server";
import { authCookies } from "./auth-shared";

const id = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const pattern = (route: string) => new RegExp(`^${route}$`);
const routes = {
  hospital: {
    GET: pattern(`(?:overview|patients(?:/me|/${id})?|doctor/(?:patients|slots)|departments|doctors(?:/${id}(?:/slots)?)?|appointments(?:/${id})?|bills(?:/${id})?|tickets(?:/${id})?|admin/users)`),
    POST: pattern(`(?:patients|doctor/slots|admin/(?:departments|doctors|users|care-assignments)|appointments(?:/${id}/(?:cancel|reschedule|complete|no-show))?|bills|tickets(?:/${id}/events)?)`),
    PATCH: pattern(`(?:patients/me|doctor/slots/${id}|admin/(?:departments|doctors|users)/${id}|bills/${id}/status|tickets/${id})`),
    DELETE: pattern(`doctor/slots/${id}`),
  },
  assistant: {
    GET: pattern(`(?:conversations(?:/${id}(?:/messages)?)?|runs/${id}(?:/events)?|approvals(?:/${id})?)`),
    POST: pattern(`(?:conversations(?:/${id}/runs)?|runs/${id}/(?:cancel|retry)|approvals/${id}/(?:approve|reject))`),
    PATCH: pattern("(?!)"),
    DELETE: pattern(`conversations/${id}`),
  },
  records: {
    GET: pattern(`(?:policies(?:/${id})?|documents(?:/patients|/${id}(?:/download)?)?|notifications|admin/(?:policies(?:/${id}/status)?|metrics|agent-runs(?:/${id})?|audit-logs))`),
    POST: pattern(`(?:documents(?:/${id}/(?:extract|publish))?|notifications/(?:${id}/read|read-all)|admin/(?:policies(?:/${id}/(?:ingest|publish|archive))?|evaluations/run))`),
    PATCH: pattern(`documents/${id}/summary`),
    DELETE: pattern("(?!)"),
  },
};

type Workspace = keyof typeof routes;

const documentUploadLimit = 10 * 1024 * 1024 + 32_768;
const policyUploadLimit = 2_700_000;

function relayError(status: number, code: string, message: string) {
  return Response.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function boundedBody(request: NextRequest, limit: number): Promise<ArrayBuffer | null> {
  if (!request.body) return new ArrayBuffer(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body.buffer;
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
  const documentUpload = workspace === "records" && endpoint === "documents" && request.method === "POST";
  const policyUpload = workspace === "records" && endpoint === "admin/policies" && request.method === "POST";
  const download = workspace === "records" && endpoint.endsWith("/download");
  const recordMutation = workspace === "records" && mutation;

  try {
    const headers = new Headers({
      Accept: stream ? "text/event-stream" : (download ? "application/pdf, application/json" : "application/json"),
      Cookie: authCookieHeader(request.cookies, mutation ? [authCookies.access, authCookies.csrf] : [authCookies.access]),
    });
    if (mutation) {
      for (const field of ["origin", "x-csrf-token", "idempotency-key"]) {
        const value = request.headers.get(field);
        if (value) headers.set(field, value);
      }
    }
    let body: ArrayBuffer | undefined;
    if (mutation && request.body) {
      const limit = documentUpload ? documentUploadLimit
        : policyUpload ? policyUploadLimit
        : recordMutation ? 65_536 : 16_384;
      const data = await boundedBody(request, limit);
      if (data === null) return relayError(413, "request_too_large", "The request is too large.");
      if (data.byteLength) {
        const contentType = request.headers.get("content-type");
        const expectedType = documentUpload ? "multipart/form-data" : "application/json";
        if (contentType?.split(";")[0].trim() !== expectedType) {
          return relayError(415, "invalid_request", documentUpload ? "Send the document as a multipart form." : "Send the request as JSON.");
        }
        headers.set("Content-Type", contentType);
        body = data;
      }
    }
    const result = await fetch(upstream, {
      method: request.method, headers, body, cache: "no-store", redirect: "error",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(stream ? 85000 : (recordMutation ? 60000 : 20000))]),
    });
    const responseHeaders = new Headers({ "Cache-Control": "no-store" });
    for (const field of ["content-type", "content-disposition", "x-content-type-options", "retry-after", "x-request-id"]) {
      const value = result.headers.get(field);
      if (value) responseHeaders.set(field, value);
    }
    return new Response(result.body, { status: result.status, headers: responseHeaders });
  } catch {
    return relayError(503, "api_unavailable", "The care service is unavailable.");
  }
}
