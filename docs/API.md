# API

FastAPI exposes interactive Swagger UI at `/docs` on the Render service's HTTPS origin and publishes the OpenAPI schema at `/openapi.json`. Operational probes live at `/health`. Application APIs will use `/api/v1` once introduced.

| Endpoint | Status | Response |
| --- | --- | --- |
| `GET /health/live` | `200` | `{"status":"alive"}` when the API process can serve requests |
| `GET /health/ready` | `200` | `{"status":"ready","checks":{"database":true,"redis":true}}` when PostgreSQL with pgvector and Redis respond |
| `GET /health/ready` | `503` | `{"status":"unavailable","checks":{"database":false,"redis":false}}` when one or both checks fail. The booleans report each dependency independently. |

The Vercel page requests readiness from its Next.js server using the server-only `API_BASE_URL` setting. Render uses liveness for platform health checks so a dependency outage does not trigger application restarts. Readiness checks Neon PostgreSQL with pgvector and Upstash Redis using certificate-verified TLS.
