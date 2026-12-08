# API

FastAPI exposes interactive Swagger UI at `/docs` and publishes the OpenAPI schema at `/openapi.json`. Operational probes live at `/health`. Application APIs are under `/api/v1`.

| Endpoint | Status | Response |
| --- | --- | --- |
| `GET /health/live` | `200` | `{"status":"alive"}` when the API process can serve requests |
| `GET /health/ready` | `200` | `{"status":"ready","checks":{"database":true,"redis":true}}` when PostgreSQL with pgvector and Redis respond |
| `GET /health/ready` | `503` | `{"status":"unavailable","checks":{"database":false,"redis":false}}` when one or both checks fail. The booleans report each dependency independently. |

The Vercel page requests readiness from its Next.js server using the server-only `API_BASE_URL` setting. Render uses liveness for platform health checks so a dependency outage does not trigger application restarts. Readiness checks Neon PostgreSQL with pgvector and Upstash Redis using certificate-verified TLS.

## Authentication

| Endpoint | Result |
| --- | --- |
| `GET /api/v1/auth/csrf` | Issues a signed CSRF cookie and returns `{ "csrf_token": "…" }`. |
| `POST /api/v1/auth/register` | Accepts `email`, `display_name`, and `password` (12–128 characters). Creates a patient and signs them in. The role field is rejected. Returns `201` or `409` for a duplicate address. |
| `POST /api/v1/auth/login` | Accepts `email` and `password`. Returns the user profile or `401` for invalid credentials/inactive accounts. `429` includes a `Retry-After` header. |
| `GET /api/v1/auth/me` | Returns `id`, `email`, `display_name`, and the current database `role` when the access token and session are valid. |
| `POST /api/v1/auth/refresh` | Rotates the refresh token and sets a new access cookie. Expired, revoked and already rotated tokens receive `401`. |
| `POST /api/v1/auth/logout` | Revokes the current session, clears both authentication cookies and returns `204`. |
| `POST /api/v1/admin/users` | Requires an active admin session. Accepts the registration fields plus `role` set to `doctor` or `staff`. Creating administrators requires the controlled seed operation. |

The browser uses Next.js `/api/auth/{operation}` for the allowlisted authentication routes. The client first requests the CSRF challenge and echoes it in `X-CSRF-Token` on each mutation. The API checks the signed cookie, header, and exact `Origin` against `WEB_ORIGIN`. Browser cookies are Secure, HttpOnly, host-only, and SameSite Lax. API responses include `X-Request-ID` and authenticated data uses `Cache-Control: no-store`. Errors have `code`, `message`, `request_id` and optional safe field details. Credentials and tokens are never returned in validation errors or audit rows.

## Hospital operations

The `/api/v1` routes cover departments, doctors and availability, patient profiles and care assignments, appointments, bills, and tickets. The backend applies scope from the active role and authenticated account. Appointment mutations require an `Idempotency-Key` header. Updating an existing appointment requires its current version. A booked slot or stale version returns `409`.

## Care assistant

`POST /api/v1/conversations/{id}/runs` starts a run for the signed-in patient. Poll `GET /api/v1/runs/{id}` or follow `GET /api/v1/runs/{id}/events` for progress and results. Conversations, runs and proposals are accessible only to their owner. To confirm a proposed appointment action, post the proposal's current version and payload hash to `/api/v1/approvals/{id}/approve`. The API checks ownership and expiry, then executes the action through the hospital service. Subsequent approvals return the existing outcome.
