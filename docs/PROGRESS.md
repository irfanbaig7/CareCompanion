# Progress

## Phases 3–6 — Role workspaces, hospital operations, and assistant

- Phase 3 adds responsive dashboards for patients, doctors, staff, and admins. Their navigation and summaries use role-scoped API data with loading, empty, and error states.
- Phase 4 adds departments, doctor profiles, patient profiles and care assignments, availability, appointment management, bills, and support tickets. Booking, changes, and cancellations use database locks and idempotency keys. The isolated test database has a synthetic hospital seed.
- Phase 5 adds persistent conversation history, a bounded Gemini integration, a run API with progress and message streaming, and a patient chat UI. CI uses an explicitly labeled test provider.
- Phase 6 adds doctor, slot, and appointment lookup tools and booking, rescheduling, and cancellation proposals. The appointment changes after the signed-in patient confirms a current proposal. Execution uses the same authorization and booking rules as the portal.

Verified on December 8, 2026, at revision `a7e7601`.

| Check | Result |
| --- | --- |
| [GitHub CI](https://github.com/irfanbaig7/CareCompanion/actions/runs/48019873256) | Passed API and web lint, type checks, offline migration SQL, eight unit tests, and the Next.js build. |
| [Cloud migrations and API integration](https://github.com/irfanbaig7/CareCompanion/actions/runs/48019904219) | The isolated Neon test database reached `0004_assistant`. Nine integration tests passed, including pgvector and Upstash readiness, auth, concurrent booking, record scoping, billing, tickets, and approval expiry and replay. |
| [Chromium browser suite](https://github.com/irfanbaig7/CareCompanion/actions/runs/48019904219/job/147318143749) | Seven tests passed, including the four role redirects, registration and session renewal, mobile booking, and an assistant proposal that writes an appointment only after confirmation. |

The [first run](https://github.com/irfanbaig7/CareCompanion/actions/runs/48018712223) passed the cloud API and both new browser tests. One existing signup assertion timed out during the initial dashboard navigation. Increasing the browser assertion timeout from five to fifteen seconds resolved that test on the full retry.

The [live Gemini smoke test](https://github.com/irfanbaig7/CareCompanion/actions/runs/48024294349/job/147332933107) passed with a fictional scheduling prompt and verified function calling through `gemini-3.1-flash-lite`. The workflow and credential location are documented in [CLOUD_SETUP.md](CLOUD_SETUP.md).

The local preview runs Next.js and FastAPI on loopback with cloud services. Readiness confirmed Neon PostgreSQL with pgvector and Upstash Redis. The locally configured Gemini key passed the same smoke test. A synthetic cohort was seeded on the isolated test database, and sign-in, the dashboard, scoped hospital data, and sign-out were verified for all four roles.

Next development phase after verification and user instruction is **Phase 7 — Policy retrieval and cited answers**.

## Phase 2 — Authentication, sessions, and role-based access (complete)

Verified on December 8, 2026, at code revision `21d1728`. Application deployment remains gated on completion of the project and explicit approval.

- Added users, rotating sessions and authentication audit logs in migration `0002_auth`. Implemented Argon2id, short-lived JWTs, Secure HttpOnly cookies, CSRF protection, and Upstash login throttling.
- Implemented patient-only public registration, sign-in and sign-out, session recovery, protected role dashboards, admin-only doctor/staff provisioning, and operator-controlled synthetic account seeds.
- Extended the `verify-test` workflow for live API checks and Chromium browser tests against the isolated Neon database and existing Upstash instance. Application deployment and demo migrations remain untouched during this test phase.

| Check | Result |
| --- | --- |
| [GitHub CI](https://github.com/irfanbaig7/CareCompanion/actions/runs/48011452085) | API and web jobs passed, including lint, type checking, the Next.js build, offline Alembic SQL, and seven API unit tests. |
| [Cloud migration and integration](https://github.com/irfanbaig7/CareCompanion/actions/runs/48011497532) | The isolated test database reached `0002_auth`. Seven integration tests passed, covering the Phase 1 health check plus credential validation, duplicate signup, CSRF, Redis throttling, session expiry/rotation/revocation, auditing, role restrictions and controlled provisioning. |
| [Cloud browser tests](https://github.com/irfanbaig7/CareCompanion/actions/runs/48011497532/job/147290267938) | Seeded all four fictional roles and passed five Chromium tests for registration, sign-in, session recovery, sign-out and role-based redirect behavior. |

The GitHub runner generated test signing and seed secrets. Phase 2 required no additional credentials and no paid plans. The demo database was left at its Phase 1 schema. The Phase 2 migration and persistent account provisioning for that database are later release steps.

Next phase after user instruction: **Phase 3 — UI/UX shell and shared components**.

## Phase 1 — Cloud-first foundation (complete)

Phase 1 passed GitHub Actions CI and live cloud verification on December 8, 2026. Application deployment and public URL smoke checks remain gated on completion of the entire project and explicit user approval.

- Removed the Compose file and generated local-only `.env`. Canceled the WSL installation attempt and Docker installer download, deleted the partial download and cleared the generated Next.js build output after verification. Stopped the project web and API previews. No project Docker, PostgreSQL or Redis service had started. The pre-existing Windows PostgreSQL service remains running.
- Added the Render Free native Python Blueprint and Vercel setup. The API uses verified TLS for Neon and Upstash. The web shell reports the hosted API status and has no loopback fallback.
- Updated the master plan and documented exact free-tier limits, credentials, account steps and secret locations in [CLOUD_SETUP.md](CLOUD_SETUP.md). Supabase and Gemini remain for later phases.
- GitHub Actions has credential-free CI and a separate, main-branch manual workflow for scoped test and demo cloud migrations.

| Check on December 8, 2026 | Result |
| --- | --- |
| Web/API CI | [CI on `a1408bb`](https://github.com/irfanbaig7/CareCompanion/actions/runs/48008535149) passed web lint, typecheck and build, and API lint, typecheck, compilation, offline migration and seven unit tests. |
| Cloud test database and Redis | [`verify-test`](https://github.com/irfanbaig7/CareCompanion/actions/runs/48008577577) ran `alembic upgrade head`, verified `0001_enable_vector` with `alembic current --check-heads`, and passed one live integration test. The test asserted `/health/ready` returned HTTP `200` with both the Neon PostgreSQL/pgvector and Upstash Redis checks true. |
| Cloud demo database | [`migrate-demo`](https://github.com/irfanbaig7/CareCompanion/actions/runs/48008742574) ran `alembic upgrade head` and verified `0001_enable_vector` as the current head on the separate demo database. |
| Deploy controls | Render Git auto-deploy is off in the Blueprint. Vercel Git deployment is disabled for `apps/web`. Phase 1 used GitHub Actions and cloud database connections. |

The `carecompanion-test` and `carecompanion-demo` GitHub environments are configured for `main` only. The [first `verify-test` job](https://github.com/irfanbaig7/CareCompanion/actions/runs/48007965574) failed on PostgreSQL certificate verification before applying the migration. The passing retry supplies libpq with Python's trusted system CA bundle and retains full certificate and hostname verification. No additional credentials were required. No application deployment, local infrastructure startup, or paid plan activation was performed.

Next development phase after user instruction: **Phase 2 — Auth**, covering users and sessions, registration/login/refresh/logout, and role access. Hosted deployment is a separate, later approval gate.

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
