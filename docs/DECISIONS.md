# Decisions

## Phase 1 foundation

- Use one repository with an npm workspace for Next.js and a separate Python project for FastAPI. Commit `package-lock.json` and `apps/api/uv.lock` so CI and local development resolve the same packages.
- Target Vercel Hobby and Render Free. Keep the demo and integration test databases separate in Neon Free projects. Use the Upstash Free Redis database for the Phase 1 `PING` check. This test does not read or write Redis keys.
- Enable `vector` in the initial Alembic migration. The migration leaves the extension installed on downgrade because an existing database may use it outside this app's schema.
- Keep liveness independent of infrastructure. Readiness checks the PostgreSQL connection, pgvector and Redis. It returns dependency booleans without exposing connection details or underlying errors.
- The Vercel web server reads FastAPI readiness from the configured HTTPS origin. The authenticated same-origin proxy belongs to Phase 2. A Render cold start can temporarily make the service status unavailable.
- Require TLS certificate and hostname verification for PostgreSQL and Redis. Run migrations on direct Neon connections through a main-branch, manually dispatched GitHub Actions workflow. Regular push and pull request checks use no provider secrets.

See the [cloud setup guide](CLOUD_SETUP.md) for account requirements, plan limits and provider references.
