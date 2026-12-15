# Progress

## Shared loading and chat history

- Replaced loading cards with a shared circular spinner. It respects reduced motion and retains a screen-reader status. Reply dots continue to indicate a sent message awaiting the assistant.
- The assistant loads messages, approvals, and the latest run together in one authorized request. The open workspace keeps up to 12 recent conversations in memory. For 30 seconds a reopen uses cached history directly. For up to five minutes it can show history while refreshing. Writes invalidate the affected conversation.
- Reschedule controls fetch doctor and slot options on first open. Doctor, department, and eligible account selectors follow API pagination. Patient search uses a bounded result set with a prompt to narrow broad searches.
- Frontend lint and production build, backend lint and types, and the isolated cloud integration test for snapshot ownership, history, and booking approval passed. Local preview verified database and Redis readiness.
- Chrome verified live replies, cache hits without history requests, and stale history during refresh. The mobile checks verified the spinner at 375 px with reduced motion and lazy rescheduling at 390 px with 53 synthetic doctor options across two API pages.

## Full doctor directory in chat

- The doctor lookup returns every active directory entry. Chat displays each name, specialty, and department in a scrollable list attached to the saved reply.
- Backend integration verified the full directory against the database and kept it in chat history through the booking approval flow. The exact Hinglish follow-up displayed all 53 active doctors in the local Chrome test. The last row was reachable on mobile, and the list remained after reload. Frontend lint and build and backend lint and types passed.

## Care assistant doctor-directory reliability

- The reported Hinglish follow-up hit the MCP deadline while reading the doctor directory. The directory projection now uses one joined SELECT, down from 17 for eight doctors. A separate specialties lookup counts all active doctors by specialty.
- The MCP RPC deadline now ends before transport shutdown. Read-only hospital tools can recover from a timeout or transport failure through the same authenticated database service. Appointment and support proposals still go through MCP and explicit approval. The existing Retry action can recover the saved message from the reported error.
- The exact two-message Hinglish exchange passed on mobile Chrome against the local app. The follow-up completed in 16.84 seconds using live MCP specialty data. Seven isolated cloud assistant integration tests passed, covering retry, authorization, RAG routing, safe timeout recovery, and approval handling. Provider and MCP checks passed, including live Gemini and Groq and a regression for slow transport shutdown. Frontend lint and build and backend lint and types passed.

## Assistant model review and quota handling · 14 December 2026

- Selected Gemini 3.5 Flash-Lite → Gemini 3.6 Flash → Groq GPT-OSS 20B. Both selected Gemini models are stable, accept tool calls on the Free tier, and have no published shutdown date. Gemini 3.1 Flash-Lite remains a legacy configuration option and is scheduled to retire on 7 May 2027. [Model lifecycle](https://aistudio.google.com/docs/deprecations#gemini-3-models), [selection and quotas](CLOUD_SETUP.md#assistant-models-and-free-quotas)
- Honor Google's quota retry hints and surface the cooldown in the admin run trace. When a fallback takes over after a tool call, its context includes the validated lookup inputs and results, including empty results. The worker reuses identical MCP reads within the run.
- The focused suite passed 31 tests, including live primary tool calling, a live Gemini 3.6 Flash tool exchange after an injected primary 503, and MCP deduplication after switching models on the isolated test database. Backend lint and types, the frontend production build, and [GitHub CI](https://github.com/irfanbaig7/CareCompanion/actions/runs/49198699762) passed.
- After the masked prompt saved a Groq Free-plan key to the ignored root `.env`, the live Groq tool exchange passed with both Gemini models forced unavailable. An additional live check carried a tool request from Gemini to Groq after injected 503s. Groq answered from the supplied synthetic tool result without asking to run the tool again.

## Initial assistant model failover

- Added Gemini 3.5 Flash-Lite → Gemini 3.1 Flash-Lite → Groq GPT-OSS 20B when `GROQ_API_KEY` is configured. The generation path uses bounded backoff, per-process model circuit breakers, provider-compatible conversation history, and the existing Retry action when all candidates are unavailable.
- A fallback reuses completed MCP reads and leaves patient scope, LangGraph routing, RAG citations, SSE, and approval enforcement in the application. Checkup preparation now uses normal assistant generation. Previously displayed private document summaries stay out of external model history.
- The Admin run trace records the model, provider, latency, HTTP status, sanitized error code, fallback outcome, and available token counts. Additive migration `0009_provider_attempts` was applied to isolated Neon. The focused suites passed 35 tests, including MCP deduplication, LangGraph routing, approval ownership, Retry after exhaustion, and Admin trace privacy. Backend lint and types and the frontend production build passed.
- Both Gemini models returned live tool calls with the Free-tier key. With a simulated primary outage, the real alternate Gemini model completed a synthetic tool exchange. Mobile Chrome verified a live reply from the local preview. The Groq adapter is covered with simulated transport; live Groq requires a Free-plan `GROQ_API_KEY` in the repo-root `.env`.

## Previous checkup preparation and Gemini 503 recovery

- Confirmed Gemini 3.5 Flash-Lite returned HTTP 503. The API now retries once after a short delay when time remains and Gemini has supplied no retry schedule. It retains the existing error if the service remains unavailable.
- Standalone checkup-preparation questions now direct patients to confirm visit instructions with the clinic. Retrying a previously failed preparation message saves the guidance in the same conversation without duplicating the message or calling Gemini.
- Passed 31 assistant tests, including the failed-message recovery on isolated Neon and Upstash and a live Gemini Free-tier tool call. API lint, formatting and types, frontend lint and production build, and the mobile Chrome check passed. The exact reported prompt returned guidance in 6.60 seconds with no Retry alert.

## Faster appointment answers

- Standalone questions about today's, tomorrow's, upcoming, and next appointments now go directly to the authenticated patient's records and use IST. The query fetches appointment times and doctor names together. The assistant routes booking, rescheduling, and cancellation through approvals.
- The old path took 23.97 seconds to complete the synthetic “Do I have any appointments today?” request. The direct lookup passed the date, account-isolation, and routing checks against the existing cloud database. The MCP and approval regression passed, along with backend lint and typing and the frontend production build.

## Gemini recovery and message retry

- Reproduced HTTP 503 from Gemini 3.1 Flash-Lite for synthetic greetings. Gemini 3.5 Flash-Lite answered with the existing Free-tier key and is now the default.
- The assistant retries the latest failed message through its existing session and quota checks. A retry keeps the original message and creates a new run. Concurrent retries are rejected after the first, and runs with saved approvals are ineligible.
- Twelve targeted API tests passed, including a live Gemini tool call, the retry race, and MCP and approval behavior. Mobile Chrome recovered a genuine saved failure with one user message and a live reply. Frontend lint, the production build, and backend lint and types passed.
- A follow-up regression reproduced a Gemini timeout after a completed MCP lookup. The assistant now saves the retrieved records as the reply when only the read-only summary fails. The timeout recovery and Retry integration tests passed. After increasing the Gemini read timeout to 20 seconds, a live mobile Chrome lookup completed without a trailing error.

## Image-free workspace layout

- Removed the decorative background image and its asset. The dark glass workspaces use the full viewport with responsive gutters and natural page scrolling.
- Aligned the desktop sidebar with the content panel while keeping its navigation sticky on longer pages.

## Patient assistant chat

- Reworked the assistant into a compact conversation list and a dark glass chat stage with a scrollable transcript and pinned composer. Starter chips draft questions for review. The composer grows as needed, sends on Enter, and supports Shift + Enter for newlines.
- Verified keyboard sending, thread switching, confirmed deletion, focus restoration, live policy citations, and the composer position on mobile and desktop. Frontend lint, type checks, and the production build passed.

## Patient workspace refinement

- Refined all 12 patient routes with a compact navigation rail, balanced glass panels, readable empty states, and a quieter account bar. The overview uses existing endpoints for upcoming visits, pending approvals, activity, and workspace totals.
- Kept account details tied to the signed-in user. Created a separate synthetic Aarav Sharma sample account for local review and refreshed audited doctor fixture names on the isolated test branch.
- Chromium verified all routes at 360, 768, 1024, and 1440 CSS pixels. Verified live booking, rescheduling, cancellation, status grouping, directory filtering, policy details, and the assistant composer. The production frontend is running at `http://localhost:3000`.

## Spatial UI local preview

- Redesigned the four role workspaces, authentication screens, and assistant with floating navigation, frosted panels, electric-blue controls, and a locally bundled architectural backdrop. Forms, record views, status indicators, and confirmation controls share the same dark palette.
- Chromium checked 33 role sections and the four overviews at 360, 768, 1024, and 1440 CSS pixels. Live dashboard totals matched the existing API. The mobile menu passed keyboard dismissal and focus restoration, and the assistant opened and deleted a synthetic test conversation through the UI.
- Frontend lint, type checks, and the production build passed. The preview runs at `http://localhost:3000` with the existing API and cloud services. Reduced-transparency settings retain solid panels with the same dark palette.

## Final application regression — December 10, 2026

- The expanded API suite and focused follow-ups passed 38 distinct backend cases, including integration with isolated Neon, Upstash, live Gemini, and private Supabase. The follow-ups verified unsigned MCP actor denial, visit completion rules, and recovery from a Gemini connection timeout before a request is sent. Ruff lint and format and mypy passed. The npm runtime audit reported zero advisories.
- All 20 Chromium scenarios passed across the full regression pass and focused follow-ups. The role navigation matrix covered 33 workspace pages across Patient, Doctor, Staff, and Admin at 360, 768, 1024, and 1440 CSS pixels. Workflow checks verified account and session flows, booking changes and reminders, doctor availability, staff invoice creation and payment, support and approvals, live policy versioning and citations, clinician PDF review, and admin account controls.
- Fixed session revocation during account suspension and assistant streams, bodyless web relay requests, stricter MCP and PDF validation, emergency and provider outage handling, and date-only follow-up scheduling. Fixed mobile navigation and sign-out hydration, profile save feedback, patient lookup for staff billing, and support approval links.
- Standardized shared surfaces, borders, focus states, touch targets, navigation, form controls, and chat wrapping. Role totals, records, and monitoring use authorized database queries. Empty and failure states are shown when applicable. The deterministic assistant provider is confined to tests.
- Frontend lint, type checks, and the Next.js production build passed. The build is running at `http://localhost:3000` with a TLS loopback API. Readiness confirmed PostgreSQL, pgvector, and Redis, and Alembic verified `0008_agent_state` at head. All four synthetic demo logins loaded live totals. A live Gemini run completed after invoking the private MCP doctor-directory tool.
- Document extraction supports text-based PDFs and routes unreadable scans to clinician review. Reminders are generated on inbox access. Verification uses synthetic records and existing free-tier services.

## Phases 7–14 — Local preview and cloud verification

Verified on December 9, 2026, with the local frontend and API backed by isolated cloud services.

- Phase 7 adds versioned policy administration, staged indexing with Gemini embeddings, PostgreSQL vector and keyword queries, cited policy excerpts, and fictional policy seeds. Original policy files are stored privately in Neon and are limited to 2 MB each.
- Phase 8 adds private Supabase PDF storage, bounded text extraction, clinician review and publication, and a published-only patient view. The integration test used the configured private bucket and verified that unrelated patients and staff cannot download the document.
- Phases 9–11 add LangGraph coordination with PostgreSQL checkpoints, a private scoped MCP transport, durable support and appointment approvals, and a patient approval inbox.
- Phases 12–13 add durable on-access reminders, notification and administration screens, redacted tool telemetry, and an offline regression evaluation.
- The isolated Neon test database reached `0008_agent_state`. Five fictional policies were published. Live Gemini embeddings and pgvector keyword/vector retrieval returned a valid visiting-hours citation and abstained on an unrelated question.
- Backend lint, type checks, and 14 unit tests passed with one opt-in live generation smoke test skipped. Web lint and type checks passed. Offline evaluation scored 49/49 overall and 16/16 on its critical cases.
- Cloud integration passed 13 tests against Neon, Upstash, and private Supabase storage. Coverage includes the complete PDF workflow, real MCP read and appointment proposal calls, persisted multi-intent runs, approval checkpoint replay, reminder lease recovery and cancellation, and redacted monitoring.
- Phase 14 adds a local walkthrough, endpoint reference, evaluation results, and browser security headers. The Next.js production build passed. The private browser smoke test signed in as a patient, followed a generated policy citation to its source, and opened Monitoring as an admin.
- The final browser regression and release review are recorded above. No additional credentials are required for the local preview.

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
