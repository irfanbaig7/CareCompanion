# Decisions

## Phase 1 foundation

- Use one repository with an npm workspace for Next.js and a separate Python project for FastAPI. Commit `package-lock.json` and `apps/api/uv.lock` so CI and local development resolve the same packages.
- Target Vercel Hobby and Render Free. Keep the demo and integration test databases separate in Neon Free projects. Use the Upstash Free Redis database for the Phase 1 `PING` check. This test does not read or write Redis keys.
- Enable `vector` in the initial Alembic migration. The migration leaves the extension installed on downgrade because an existing database may use it outside this app's schema.
- Keep liveness independent of infrastructure. Readiness checks the PostgreSQL connection, pgvector and Redis. It returns dependency booleans without exposing connection details or underlying errors.
- The Vercel web server reads FastAPI readiness from the configured HTTPS origin. The authenticated same-origin proxy belongs to Phase 2. A Render cold start can temporarily make the service status unavailable.
- Require TLS certificate and hostname verification for PostgreSQL and Redis. Run migrations on direct Neon connections through a main-branch, manually dispatched GitHub Actions workflow. Regular push and pull request checks use no provider secrets.

See the [cloud setup guide](CLOUD_SETUP.md) for account requirements, plan limits and provider references.

## Phase 2 authentication

- Store passwords with Argon2id. Use a short-lived signed JWT for the access cookie and a random, hashed refresh token for the session row. Refresh rotation takes a row lock and keeps the original session expiry. Logout revokes the row immediately. API authorization reads the active user and role from PostgreSQL on every authenticated request.
- Public registration creates patients. Only active admins can provision doctor and staff users through the API. Administrator accounts are provisioned through operator-controlled seeding. The fictional seed domain is reserved from public registration.
- Require the configured web origin and a signed double-submit CSRF token on every auth mutation. Next.js relays the allowlisted auth routes and preserves separate `Set-Cookie` headers. Session recovery and role redirects recheck the backend; the web page never reads an auth token from JavaScript.
- Apply a short, atomic Upstash login limit per normalized email. The key is a secret-keyed hash and distinguishes deployment environments. Login fails closed when Redis is unavailable. Audit records contain request IDs, actor references and outcomes instead of credentials or raw request content.
- CI uses isolated Neon test data and TTL-scoped Upstash keys. The hosted browser test runs its web and API processes inside the GitHub runner, with generated signing keys and synthetic role accounts. Application deployment remains a separate approval gate.

References: [Argon2 API](https://argon2-cffi.readthedocs.io/en/stable/api.html), [PyJWT API](https://pyjwt.readthedocs.io/en/stable/api.html), [Next.js authentication](https://nextjs.org/docs/app/guides/authentication), and [Upstash Redis compatibility](https://upstash.com/docs/redis/overall/compatibility).
