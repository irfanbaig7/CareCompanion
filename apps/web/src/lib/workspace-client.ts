import { authenticate, AuthRequestError } from "./auth-client";

export type Page<T> = { items: T[]; total: number; page: number; limit: number };

export type Workspace = "hospital" | "assistant" | "records";
type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  data?: unknown;
  idempotencyKey?: string;
  signal?: AbortSignal;
};

async function errorFrom(response: Response): Promise<AuthRequestError> {
  const data: unknown = await response.json().catch(() => null);
  const message = typeof data === "object" && data !== null && "message" in data && typeof data.message === "string"
    ? data.message : "The operation couldn’t be completed.";
  return new AuthRequestError(message, response.status);
}

let refreshing: ReturnType<typeof authenticate> | undefined;

async function workspaceFetch(workspace: Workspace, path: string, options: RequestOptions) {
  const headers = new Headers();
  const method = options.method ?? "GET";
  if (method !== "GET") {
    const response = await fetch("/api/auth/csrf", { cache: "no-store", signal: options.signal });
    if (!response.ok) throw await errorFrom(response);
    const challenge: unknown = await response.json();
    if (typeof challenge !== "object" || challenge === null || !("csrf_token" in challenge) || typeof challenge.csrf_token !== "string") {
      throw new Error("The browser session could not be verified.");
    }
    headers.set("X-CSRF-Token", challenge.csrf_token);
    if (options.idempotencyKey) headers.set("Idempotency-Key", options.idempotencyKey);
    if (options.data !== undefined && !(options.data instanceof FormData)) {
      headers.set("Content-Type", "application/json");
    }
  }
  return fetch(`/api/${workspace}/${path}`, {
    method, headers, cache: "no-store", signal: options.signal,
    body: options.data === undefined || options.data instanceof FormData ? options.data : JSON.stringify(options.data),
  });
}

export async function workspaceResponse(workspace: Workspace, path: string, options: RequestOptions = {}) {
  let response = await workspaceFetch(workspace, path, options);
  if (response.status === 401) {
    refreshing ??= authenticate("refresh").finally(() => { refreshing = undefined; });
    await refreshing;
    response = await workspaceFetch(workspace, path, options);
  }
  if (!response.ok) throw await errorFrom(response);
  return response;
}

export async function workspaceRequest<T>(workspace: Workspace, path: string, options: RequestOptions = {}): Promise<T> {
  return (await workspaceResponse(workspace, path, options)).json() as Promise<T>;
}
