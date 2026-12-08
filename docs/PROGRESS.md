# Progress

## Phase 1 — Cloud-first foundation (in progress)

The cloud-first repository configuration and credential-free checks are complete. Phase 1 remains open until the hosted migration, readiness and integration test pass.

- Removed the Compose file and generated local-only `.env`. Canceled the WSL installation attempt and Docker installer download, deleted the partial download and cleared the generated Next.js build output after verification. Stopped the project web and API previews. No project Docker, PostgreSQL or Redis service had started. The pre-existing Windows PostgreSQL service remains running.
- Added the Render Free native Python Blueprint and Vercel setup. The API uses verified TLS for Neon and Upstash. The web shell reports the hosted API status and has no loopback fallback.
- Updated the master plan and documented exact free-tier limits, credentials, account steps and secret locations in [CLOUD_SETUP.md](CLOUD_SETUP.md). Supabase and Gemini remain for later phases.
- GitHub Actions has credential-free CI and a separate, main-branch manual workflow for scoped test and demo cloud migrations.

| Check on December 8, 2026 | Result |
| --- | --- |
| Web | `npm run lint`, `npm run typecheck`, and production `npm run build` passed. No preview server started. |
| API | Ruff lint and format, mypy, and Python compilation passed. Pytest reported 6 passing unit tests and 1 skipped hosted integration test. |
| Migration | `alembic upgrade head --sql` passed without credentials. `alembic current --check-heads` is available in the locked Alembic version. No cloud DB was migrated. |
| Config | GitHub workflow YAML and Render Blueprint YAML parsed. Verified the manual main-branch guards, separated GitHub environments, Free instance type and secret placeholders. |

The user reports that the Neon production/test branches and Upstash Redis have been created. Pending: confirm GitHub environment secrets are set, run `verify-test` and `migrate-demo` on `main`, deploy to Render and Vercel, then verify the live hosted web and API endpoints. Wait for user instructions before starting Phase 2.

## Phase 1 history — Superseded local foundation

The former local work verified the web and API shells, unit tests, and migration SQL. A live database migration and full readiness check did not run under that setup.

- `apps/web` contains a Next.js App Router shell with Tailwind and a server-rendered status from FastAPI.
- `apps/api` contains FastAPI, Pydantic settings, the SQLAlchemy connection, the first Alembic migration, and health tests. The initial migration enables pgvector.
- `compose.yml` defines PostgreSQL/pgvector and Redis with separate test services. The GitHub Actions workflow checks the web build and runs the API checks with the real test services.
- The npm and uv lockfiles, example environment files, Windows quickstart and API docs are in the repository.

### Verification on Windows

| Check | Result |
| --- | --- |
| Dependency installation | `npm install` generated the workspace lockfile. `uv sync --locked --offline --project apps/api --cache-dir .cache/uv` passed against the generated Python lockfile. Verified with Node 22.20.0 and Python 3.14.2. |
| Web checks | `npm run lint`, `npm run typecheck`, and `npm run build` passed. The production build needed permission to launch its compiler workers outside the sandbox. |
| API checks | Ruff lint and format, `mypy app alembic tests`, and `python -m compileall -q app alembic` passed. `pytest -p no:cacheprovider` passed 2 unit tests and skipped 1 integration test. |
| Migration | `alembic -c apps/api/alembic.ini upgrade head --sql` emitted the PostgreSQL revision and pgvector extension SQL. Applying the revision to real infrastructure is pending. |
| HTTP smoke | Uvicorn served liveness and OpenAPI. Readiness returned `503` with both dependency flags false. The production web home and its stylesheet returned `200`. The home displayed the API's pending-dependencies state. |
| CI and Compose | YAML parsed with the expected jobs and services. A Docker engine and CI run were unavailable for verification. |

The pre-existing Windows PostgreSQL 18 service lacked pgvector, and Docker and Redis were unavailable. The local infrastructure route was superseded by the cloud-first plan above.
