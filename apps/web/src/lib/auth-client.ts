import { isUserView, type UserView } from "./auth-shared";

export class AuthRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function responseError(response: Response): Promise<AuthRequestError> {
  const body: unknown = await response.json().catch(() => null);
  const message = typeof body === "object" && body !== null && "message" in body &&
    typeof body.message === "string" ? body.message : "Unable to complete the request.";
  return new AuthRequestError(message, response.status);
}

type Mutation = "login" | "register" | "refresh" | "logout";

async function postAuth(operation: Mutation, body?: Record<string, string>): Promise<Response> {
  const csrf = await fetch("/api/auth/csrf", { cache: "no-store" });
  if (!csrf.ok) throw await responseError(csrf);
  const challenge: unknown = await csrf.json();
  if (typeof challenge !== "object" || challenge === null || !("csrf_token" in challenge) ||
      typeof challenge.csrf_token !== "string") {
    throw new Error("Unable to verify the browser session.");
  }
  const response = await fetch(`/api/auth/${operation}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": challenge.csrf_token },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (!response.ok) throw await responseError(response);
  return response;
}

export async function authenticate(
  operation: Exclude<Mutation, "logout">, body?: Record<string, string>,
): Promise<UserView> {
  const response = await postAuth(operation, body);
  const user: unknown = await response.json();
  if (!isUserView(user)) throw new Error("The authentication service returned an unexpected response.");
  return user;
}

export async function signOut(): Promise<void> {
  await postAuth("logout");
}
