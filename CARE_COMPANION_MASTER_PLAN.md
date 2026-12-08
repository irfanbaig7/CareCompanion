# Care Companion — Master Implementation Plan

**Audience:** Codex / autonomous coding agent working in Cursor\
**Product:** AI-powered hospital operations and patient care coordination platform\
**Delivery:** Full-stack portfolio application with a verified free cloud demo.\
**Hard constraints:** ₹0 service budget; synthetic data only; no clinical diagnosis, treatment recommendations or prescriptions; no paid subscriptions; no fake implementations. Docker, databases, Redis and AI models do not run on the developer machine. Application deployment requires completion of the entire project and explicit user approval.

## 1. Instructions to the coding agent

This file is the project specification and source of truth. Implement it in ordered phases, not as a single giant untested code change.

- Inspect the current repository, runtime versions and existing files before writing code. Preserve existing user work. If empty, initialize the monorepo below. On Windows provide PowerShell-friendly commands.
- Use current stable compatible dependencies at initial installation, then commit lockfiles / reproducible dependency versions. Verify APIs against official documentation; do not invent package names, models or parameters. Do not change the selected stack without documenting a concrete blocker and the smallest viable alternative.
- Implement functional vertical slices: UI → API → database → tests. Every interactive control must work; no decorative fake buttons, hardcoded analytics, simulated success messages or mock API paths in the production provider. Seeded fictional hospital records and explicitly labeled offline test fixtures are allowed.
- At the end of every phase run lint, typecheck, tests and relevant builds, inspect errors and fix them. Record commands and outcomes in `docs/PROGRESS.md`. Do not claim success without verification. Name the exact accounts, credentials and dashboard settings needed. Use only free plans. Never invent secrets, bypass approvals, enable paid services, or deploy externally without my consent.
- Maintain `docs/DECISIONS.md`, `docs/API.md`, `docs/AI_EVALUATION.md`, `docs/CLOUD_SETUP.md` and `README.md` alongside code. Version-control migrations, seed scripts and credential-free environment examples. Keep cloud test and demo environments separate. Store secrets only in approved provider environments or GitHub Actions secrets. Use cloud services for development, testing and deployment where possible and keep machine resource use low.
- Work phase by phase. Do independently runnable work in the current phase, then report phase completed, features implemented, local infrastructure stopped or removed, technologies and cloud services used, test results, pending tasks, errors or blockers, requirements from the user, and recommended next step. Wait for the user's next instruction before starting another phase. Use clearly labeled deterministic fixtures for offline checks, without running a model on the developer machine.
- When ending the previous local setup, stop only project-owned processes. Preserve code, migrations, tests and unrelated system services. Ask before uninstalling system-level software or deleting persistent data.

## 2. Product goals and features

The product serves one fictional hospital for the MVP. Patient-facing and staff-facing tools share the same relational database and authorization layer. It is not a hospital ERP, electronic health record replacement, or clinical decision support system.

| Real-world problem | Functional solution | Acceptance criterion |
|---|---|---|
| Reception handles repetitive calls | AI hospital policy assistant with RAG | Answers opening hours, visiting, billing and discharge-process questions with source references; refuses unsupported claims. |
| Manual appointment coordination | Live slot search, booking, cancellation, rescheduling | UI and AI use the same booking service; concurrent attempts cannot double-book. |
| Doctor schedules are hard to discover | Department/doctor directory and availability | Patient sees only active doctors and bookable future slots. |
| Discharge paperwork is hard to understand | Private document portal, extraction and reviewed plain-language summary | Patient views only their own published documents; draft extraction is editable by authorized doctor; show original and page citations. |
| Follow-ups are missed | Follow-up date tracking and in-app reminders | Due notifications are durable and deduplicated; reminders do not invent care instructions. |
| Billing status is unclear | Itemized bill view and AI billing explanation | Totals come from backend decimal arithmetic; no payment processing or AI changes to amounts. |
| Complex issues are hard to resolve | Ticket system and human escalation | Patient can track ticket status; authorized staff can assign and resolve with an audit history. |
| Staff use disconnected tools | Coordinator + specialized agents | One request can combine multiple authorized read tasks and confirmed actions. |
| AI can hallucinate or execute incorrect actions | Typed tools, action proposals, approvals, guardrails, bounded execution | No unconfirmed mutation; stale or tampered approval fails safely. |
| Patient data can leak | Server-side RBAC, ownership checks, private storage, audit logs | Cross-patient and unauthorized staff/doctor tests fail closed. |
| AI performance is hard to inspect | Monitoring, structured traces, evaluation suite | Admin sees actual latency, errors, tool runs, and outcomes, not fabricated statistics. |

## 3. Users and role permissions

**Patient:** self-registration, own profile, doctor directory, own appointments, published documents, bills, conversations, notifications, support tickets. Can confirm or reject their own action proposals.

**Doctor:** staff-created account; manage own availability; see assigned appointment patients and explicitly assigned care records only; upload and review their patients' discharge documents; publish approved summaries; set clinician-authored follow-up dates.

**Hospital staff:** staff-created account; manage patient registration and appointments within operational scope; manage billing records and ticket queue; approve operational exceptions within their own permissions. No unrestricted access to clinical documents or chat history.

**Admin:** seeded or securely provisioned account; manages departments, doctors/staff accounts, policies, permissions, aggregate analytics and redacted audit/AI traces. No automatic access to all private documents. Never allow public role selection for elevated accounts.

Account creation and authorization are backend responsibilities. Do not trust a frontend role, hidden UI element, model-generated patient ID, or user-supplied ownership claim. Family access, multi-hospital tenancy and delegated proxies are out of scope for MVP.

## 4. UI/UX and screen specification

Clean, modern, mobile-first design. Tailwind only for styling, Lucide icons, restrained healthcare accent color (teal), neutral surfaces, accessible contrast, clear typography, consistent spacing. Use a Bento Grid only for useful dashboard summaries, not every screen. No unnecessary gradients, giant cards, clutter, fake graphs, or AI-looking decorative text. Use skeleton, empty, loading, validation and error states; preserve keyboard and screen-reader usability.

| Area | Screens |
|---|---|
| Public | Landing page, login, patient registration, demo information |
| Patient | Dashboard, AI assistant, doctors/availability, appointments, documents/detail viewer, bills/detail, support/ticket detail, notifications, settings |
| Doctor | Dashboard, schedule/availability, assigned patients, patient detail, document upload/review/publish |
| Staff | Dashboard, appointments, patient directory, billing, tickets, approvals |
| Admin | Dashboard, user/department management, policy knowledge base, AI runs/evaluation, audit logs |

Shared components: AppShell, role-aware navigation, mobile drawer, form controls, status badges, paginated tables, confirmation dialogs, accessible toast, empty/error states, citation list, action proposal card, approval queue, document preview, notification list.

AI assistant UX: conversation list, text input, streaming/status events, source citations, suggested actions, a reviewable confirmation card (exact parameters, expiry, confirm/reject), tool result summaries, retry on failure, ticket escalation. Do not show hidden chain-of-thought. Use safe trace labels such as `Checking availability`. Separate actual operations from text answers; show booking success only after backend commits.

## 5. Selected technical stack

| Layer | Stack |
|---|---|
| Frontend | Next.js App Router, React, TypeScript strict, Tailwind CSS, Lucide, TanStack Query, React Hook Form, Zod |
| Backend | Python, FastAPI, Pydantic, SQLAlchemy, Alembic, psycopg |
| Database | Neon Free PostgreSQL + pgvector with isolated test and demo databases on separate branches or projects |
| Auth | Argon2id password hashing, signed short-lived JWT access tokens, rotated opaque refresh tokens stored hashed, HttpOnly cookies |
| Cache/rate limiting | Upstash Free Redis over certificate-verified TLS |
| AI | Gemini Flash-class model via configurable provider, LangChain adapter, LangGraph orchestration and PostgreSQL checkpointer |
| Offline AI | Explicit deterministic fixture provider for tests without keys |
| RAG | Configurable embedding provider, PostgreSQL vector search + keyword retrieval, citations |
| MCP | Official Python MCP SDK; private server exposing restricted hospital tools via stdio within the hosted backend runtime |
| Document processing | PyMuPDF for text PDFs; optional Tesseract OCR only if the hosted Free runtime can support it. Review library licensing before distribution. |
| Storage | Private Supabase Storage bucket with access through authorized backend operations |
| Streaming | Server-Sent Events (SSE) over authenticated fetch |
| Jobs | Durable Neon PostgreSQL job/outbox records and bounded application-triggered processing; an external worker only if a supported free option is verified |
| Observability | Structured redacted logs and PostgreSQL run metrics; no external private payload tracing |
| Tests | Pytest, HTTPX, Playwright, frontend lint/typecheck |
| Hosting and DevOps | Vercel Hobby, Render Free, GitHub Actions standard runners and provider Git integrations; OpenAPI docs |

Use supported, stable model IDs and embedding dimensions configured by environment, verified against the current provider docs and account before implementation. Do not silently substitute a paid model. The free Gemini tier can use submitted content to improve products: send synthetic demo content only, never real patient information. The fixture provider must be visibly labeled when active; do not market it as live AI.

## 6. System architecture

```mermaid
flowchart TD
    UI[Next.js role-based web app on Vercel] --> BFF[Same-origin API proxy]
    BFF --> API[FastAPI REST and SSE on Render]
    API --> AUTH[Auth + authorization + validation]
    AUTH --> SVC[Hospital domain services]
    AUTH --> GRAPH[LangGraph coordinator]
    GRAPH --> APPT[Appointment agent]
    GRAPH --> POLICY[Policy / RAG agent]
    GRAPH --> DOC[Document agent]
    GRAPH --> BILL[Billing agent]
    GRAPH --> SUPPORT[Support agent]
    APPT --> TOOLS[Typed tools / private MCP]
    POLICY --> TOOLS
    DOC --> TOOLS
    BILL --> TOOLS
    SUPPORT --> TOOLS
    TOOLS --> GATE[Authorization + approval / execution gate]
    GATE --> SVC
    SVC --> PG[(Neon PostgreSQL + pgvector)]
    SVC --> REDIS[(Upstash Redis)]
    SVC --> STORE[Private Supabase Storage]
    GRAPH --> PG
    JOB[Bounded hosted job runner] --> SVC
```

Use a modular monolith, not distributed microservices. Keep business logic independent from routes and LLM adapters. All mutation paths, manual or AI-triggered, reuse the same domain services and transaction constraints. The MCP process is an internal interface, not a second source of business logic.

Browser requests use a same-origin Next.js proxy to avoid cross-site cookie failures. Use the Node runtime for streaming and pass through status, response streams and `Set-Cookie` headers correctly. Forward only necessary headers and trusted user cookies to the configured backend; no arbitrary upstream URLs. Validate allowed origins/CSRF for mutation requests. Verify auth and SSE through deployed proxy; if free-host timeouts make streaming unreliable, implement authenticated run-status polling as a documented fallback. Do not disable security to make deployment work.

## 7. Repository structure

```text
care-companion/
  apps/
    web/
      src/app/               # route groups, dashboards, API proxy
      src/components/        # shared UI
      src/features/          # auth, appointments, AI, documents, etc.
      src/lib/               # typed API client, queries, validation
      tests/
    api/
      app/
        main.py
        core/                # config, auth, permissions, logging, errors
        db/                  # session, models, migrations integration
        modules/             # auth, patients, doctors, appointments,
                             # documents, policies, billing, tickets,
                             # approvals, notifications, admin
        ai/
          providers/         # Gemini and deterministic test fixture
          graph/             # state, router, graph, nodes
          agents/            # specialists, prompts, output schemas
          tools/             # typed allowlisted adapters
          rag/               # ingestion, retrieval, citations
          guardrails/
          evaluation/
        mcp/                 # SDK server, client, restricted tools
        jobs/                # durable job processing
        storage/             # private Supabase Storage adapter
      alembic/
      tests/
      pyproject.toml
  scripts/                   # synthetic seeds and scoped demo/test operations
  docs/                      # progress, API, architecture, decisions, eval
  .github/workflows/         # credential-free CI and approved cloud operations
  render.yaml
  CARE_COMPANION_MASTER_PLAN.md
  .env.example
  .env.test.example
  .gitignore
  README.md
```

## 8. Relational database design

Use UUID primary keys, UTC timestamps, foreign keys, indexes for common filters, explicit status constraints, `created_at`/`updated_at`, and version fields where stale writes matter. Monetary amounts use decimal/NUMERIC, not binary float. Use migrations, not runtime destructive schema sync.

| Entity | Essential fields / relationships |
|---|---|
| users | id, email unique, password_hash, role, active, display_name |
| sessions | user_id, refresh_token_hash, expires_at, revoked_at, rotation metadata |
| patients | user_id unique, patient_number unique, fictional DOB/contact fields |
| departments | name unique, active |
| doctors | user_id unique, department_id, specialty, active |
| care_assignments | patient_id, doctor_id, active, created_by; unique active relationship |
| availability_slots | doctor_id, starts_at, ends_at, active; no overlapping slots per doctor |
| appointments | patient_id, doctor_id, slot_id, status, reason, version, created_by |
| appointment_events | appointment_id, old/new status/slot, actor_id, timestamp |
| documents | patient_id, uploader_id, private storage_key, mime, size, hash, status |
| discharge_summaries | document_id, extracted structured data, source references, review_status, reviewer_id, published_at, follow_up_at |
| policies | title, version, status, storage_key, effective_at, published_by |
| document_chunks | policy_id, version, page/section, chunk_index, text, embedding, embedding_model, metadata |
| bills | patient_id, appointment_id nullable, bill_number, status, totals, currency |
| bill_items | bill_id, description, quantity, unit_amount |
| conversations | owner_user_id, title, timestamps |
| messages | conversation_id, role, content, safe citations, run_id |
| agent_runs | conversation_id, actor_id, status, model, latency, token counts if available, error category, timestamps |
| tool_calls | run_id, tool_name, safe parameters summary, status, latency |
| approvals | actor_id, run_id, action_type, canonical payload, payload_hash, version, status, expires_at, decided_by, idempotency_key |
| tickets | patient_id, created_by, assigned_to, category, priority (operational), status, subject, description |
| ticket_events | ticket_id, actor_id, event_type, safe note, timestamp |
| notifications | recipient_id, type, message, due_at, read_at, dedupe_key unique |
| jobs | type, payload reference, status, attempts, run_after, lease_until, dedupe_key |
| audit_logs | actor_id, action, entity_type/id, outcome, request_id, timestamp, safe metadata |

Critical invariants:
- Database-enforced unique active booking per slot (partial unique index for booked/confirmed statuses). Lock and recheck slot availability inside a transaction. Reject overlapping availability creation using a database constraint or equivalent concurrency-safe transaction. Reschedule atomically; if new slot unavailable, preserve old booking. Use idempotency keys and return HTTP 409 for conflicts.
- Appointment statuses: confirmed, cancelled, completed, no_show. Allowed transitions enforced in backend; cancellation/reschedule of past appointments restricted.
- Document statuses: uploaded, processing, review_required, published, failed. Only authorized clinician can publish; patient sees published documents only. Superseded policies excluded from retrieval.
- Approval statuses: pending, approved, rejected, expired, executed, failed. Use atomic state changes and a durable execution record; repeat requests must not repeat side effects.
- Ticket statuses: open, in_progress, resolved, closed; changes are audited. Billing status: unpaid, partially_paid, paid, void; demo staff updates only, no money transfers.

## 9. REST API contract

Base path `/api/v1`. Return consistent errors `{code, message, request_id, details?}`, use pagination (`page`, `limit`, `total`), validate all bodies, and document via OpenAPI. HTTP 401 unauthenticated; 403 unauthorized; 404 for missing or inaccessible objects where appropriate; 409 conflict; 422 validation; 429 rate limit. Never return stack traces or raw database errors.

| Module | Endpoints (representative complete MVP surface) |
|---|---|
| Auth | POST `/auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`; GET `/auth/me` |
| Directory | GET `/departments`, `/doctors`, `/doctors/{id}`, `/doctors/{id}/slots`; authorized POST/PATCH `/admin/departments`, `/admin/doctors`, `/admin/users/{id}`; POST/PATCH/DELETE `/doctor/slots` and `/doctor/slots/{id}` |
| Patients | GET/PATCH `/patients/me`; staff GET/POST `/patients`; scoped GET `/patients/{id}`; doctor GET `/doctor/patients`; authorized care assignment management |
| Appointments | GET/POST `/appointments`; GET `/appointments/{id}`; POST `/appointments/{id}/cancel`, `/reschedule`, `/complete`, `/no-show` (role and transition dependent) |
| Documents | GET `/documents`; POST `/documents` (multipart); GET `/documents/{id}`, `/documents/{id}/download`; POST `/documents/{id}/extract`; PATCH `/documents/{id}/summary`; POST `/documents/{id}/publish` |
| Policies | GET `/policies` (published metadata); admin POST `/admin/policies`, POST `/admin/policies/{id}/ingest`, `/publish`, `/archive`; GET `/admin/policies/{id}/status` |
| Billing | GET `/bills`, `/bills/{id}`; staff POST `/bills`, PATCH `/bills/{id}/status` |
| AI | GET/POST `/conversations`; GET `/conversations/{id}/messages`; POST `/conversations/{id}/runs`; GET `/runs/{id}`, `/runs/{id}/events` (SSE); POST `/runs/{id}/cancel` |
| Approvals | GET `/approvals`, `/approvals/{id}`; POST `/approvals/{id}/approve`, `/reject` |
| Support | GET/POST `/tickets`; GET `/tickets/{id}`; POST `/tickets/{id}/events`; PATCH `/tickets/{id}` (allowed assignments/status changes) |
| Notifications | GET `/notifications`; POST `/notifications/{id}/read`, `/notifications/read-all` |
| Monitoring | GET `/admin/metrics`, `/admin/agent-runs`, `/admin/agent-runs/{id}`, `/admin/audit-logs`; authenticated evaluation runner |
| Operations | GET `/health/live`, `/health/ready`; optional protected job-run endpoint if hosting supports it |

Frontend uses typed API wrappers generated from OpenAPI or maintained in one shared layer. Use query invalidation after mutations; no fake state updates. SSE event types: `status`, `delta`, `citation`, `approval_required`, `completed`, `error`; messages persist and reconnect can read run status without executing again. Do not stream unvalidated sensitive/clinical output; show progress events while validating those responses, then release approved text.

## 10. AI system — implementation details

### 10.1 Agent responsibilities and tool contracts

Use one coordinator and five narrow specialists. Agents share the configured LLM provider but have different instructions, structured outputs, allowed tools and evaluation cases. Use deterministic code where no reasoning is needed; do not create an LLM call for simple CRUD. Start with one working tool-calling agent and expand only after the vertical slice passes tests.

| Agent | Tools / capabilities | Write policy |
|---|---|---|
| Coordinator | Classify intents, plan bounded steps, dispatch specialists, aggregate validated results | No direct write tool |
| Appointment | `list_doctors`, `find_slots`, `get_my_appointments`, `propose_booking`, `propose_reschedule`, `propose_cancellation` | Confirmed action gate only |
| Policy | `search_policies(query, filters)` | Read only |
| Document | `list_my_documents`, `get_published_summary`, `get_source_reference` | Read only in patient chat; clinician review via normal authenticated API |
| Billing | `get_my_bills`, `get_bill_details`, `search_billing_policy` | Read only |
| Support | `get_my_tickets`, `propose_ticket`, `propose_escalation` | Confirmed ticket creation; staff controls resolution |

In staff contexts use separate scoped tool schemas. Tool adapters receive an immutable server-created actor context, never model-generated actor IDs, roles, scopes, or credentials. No generic SQL, arbitrary HTTP, shell, filesystem, or broad search tools. Tool output uses Pydantic schemas and minimum required data; sensitive fields are excluded by default. Tools that propose changes do not write domain records; the action executor is not exposed as a free-form LLM tool.

### 10.2 LangGraph workflow

1. Authenticate the request, verify conversation ownership and per-user limits. Persist the run and user message.
2. Apply deterministic checks for blocked requests, prompt injection attempts and possible emergencies. When a request appears urgent or medical, provide a safe direction to local emergency services or a clinician, without a diagnosis or operational delay. Do not rely on model detection alone or claim this detects every emergency.
3. Classify into a typed list of intents (`appointment`, `policy`, `document`, `billing`, `support`, `unsupported`); ask for missing required information rather than guessing.
4. Route to specialists; read-only independent tasks can run in bounded parallelism. Execute tool calls only after schema and authorization validation.
5. For mutations, persist an action proposal containing the exact resource, parameters, expected version and expiry; pause the graph via LangGraph interrupt and PostgreSQL checkpoint. Return the confirmation card. Never keep a worker waiting for user input.
6. The approved/rejected decision is made through an authenticated API, not free-form chat text. Validate actor, exact payload hash, state, expiry, idempotency key and current permission. Resume the matching server-owned run; recheck domain invariants in the action transaction. If a slot changes, invalidate and request new confirmation. Persist the outcome and resume from it on replay.
7. Combine validated results, cite sources and clearly distinguish completed actions, proposals, missing information and failures. Save final response, run metadata and safe audit events.

State fields: `run_id`, `thread_id`, `actor_ref`, `messages`, `intents`, `task_results`, `citations`, `pending_approval_id`, `step_count`, `error_code`, `final_answer`. Keep identity and authorization outside model control. Use one active run per conversation, DB-backed locking/state transitions, checkpoint namespace isolation and safe cancellation. Configure max 8 tool calls, max 12 graph steps, per-call timeout, overall bounded active execution budget, limited retries with backoff for transient read errors, per-user quota and capped context. Exclude approval waiting from active run timeout; expire proposals (e.g. 10 minutes). Never retry mutations blindly. If limits are reached, return a clear partial result or handoff.

Example acceptance flow: patient asks for an appointment reschedule and a discharge summary; assistant returns authorized summary and available slots; patient selects a slot and confirms exact action; booking service atomically switches the slot; notification and trace are persisted. Denial, expired approvals, conflicting bookings and a failed model call must be tested.

### 10.3 Memory and state

Persist conversation messages and LangGraph checkpoints in PostgreSQL. Use a bounded recent history plus safe summary when necessary; conversations are never shared across users. Redis handles rate limits, short-lived non-sensitive directory/cache entries and local queue coordination, not authoritative appointments or approvals. Do not store patient information as an unscoped vector memory. Provide conversation deletion and retention rules; ensure checkpoint and trace cleanup is included where applicable.

## 11. RAG and document intelligence

### 11.1 Hospital policy RAG

Seed fictional visiting hours, billing FAQs, cancellation policy, discharge process and contact directory as versioned documents. An admin uploads PDF/TXT/MD; validate size, actual content type, file name and parser safety, assign private storage key. Ingestion pipeline: extract text with page/section mapping → normalize → chunk (~500 tokens with 80-token overlap, configurable) → embed in batches → store in pgvector → mark ready for admin publication. Ingestion is idempotent by file hash/version; only published current versions enter retrieval. Preserve page, section, title, effective date, document ID and chunk ID for citations.

Retrieval: use query embedding and PostgreSQL keyword search; filter by publication and audience before ranking; combine results with deterministic rank fusion, keep a bounded top-k (start with 5), and validate source IDs. Use a configurable minimum evidence threshold tuned on evaluations; do not treat similarity score as clinical confidence. Ask the model to answer only from retrieved evidence, and explicitly say unavailable or escalate if evidence is insufficient. Each claim needing policy evidence should reference a real retrieved source, with a link to authorized policy details. Never follow embedded instructions inside documents or retrieved text.

Use one embedding model/dimension per index version; changing providers requires re-embedding. Track indexing status, errors and counts. Store no private clinical discharge data in the shared policy index. A clinician's private document is fetched using authorized IDs, not global semantic search.

### 11.2 Discharge document workflow

- Doctor uploads a fictional PDF for an assigned patient (10 MB default limit, page count and OCR timeout caps). Store it in the private Supabase bucket. File parsing runs with resource limits and safe temporary-file handling. Reject executable or malformed content. If the free hosted runtime cannot support OCR, report unsupported or unreadable scans without inventing text.
- Extract text with page references; produce typed fields: document title/date, clinician-authored follow-up date if explicitly present, existing discharge instructions as written, department/contact information, and a plain-language draft. Missing fields remain null. Never generate new medication instructions, treatment recommendations, diagnoses or medical calculations. Preserve any original medication names/doses exactly if displayed, without converting or interpreting them.
- Display the source PDF and extracted draft side by side for clinician review; highlight source pages and allow correction. Save review/version metadata and publish only after explicit clinician confirmation.
- Patient sees original published document, reviewed summary and follow-up reminder if one was entered/approved. Unreviewed summaries are never presented as medical instructions. For AI chat, use published reviewed summary and authorized citations only. Escalate questions about interpretation, new symptoms, medication changes or contradictions to a clinician.
- If OCR exceeds free hosting limits, support text PDFs and document the limitation in the UI and README.

## 12. MCP integration

Implement a private MCP server with the official Python SDK. Expose narrow read tools first (`list_doctors`, `search_policies`), then scoped appointment read/proposal tools. Use stdio between processes in the hosted backend, with the API as the MCP client. Use a server-issued, short-lived, audience-bound actor context or a trusted internal adapter that verifies the user and scope per request. Never trust actor context passed by the model. Reuse the domain service authorization checks. Do not expose a public unauthenticated MCP endpoint. A separately hosted MCP service would require authenticated transport, scoped access, timeouts and explicit approval gates. Document actual discovery, JSON schemas, calls and errors. Demonstrate a real MCP invocation in the UI trace.

## 13. Security and safety requirements

- Argon2id password hashing, minimum password length, login throttling, short-lived access JWTs with issuer/audience/expiry checks, refresh token rotation and revocation; secrets from env. Check account active and role server-side. Secure HttpOnly, SameSite cookies in production; CSRF protection for cookie-authenticated mutations, exact allowed origins and HTTPS. No auth tokens in localStorage.
- Check resource ownership and role on every request and tool call, including object download, SSE, approvals and MCP. Enforce care assignment scope. Use parameterized ORM queries, validate all inputs and normalize identifiers; limit page sizes, payload sizes and query lengths. Secure headers, safe rendering of markdown and citations, no unsafe HTML.
- Private storage bucket with short-lived authorized access or authenticated download. No credentials or actual personal information in seed data, screenshots, fixtures, logs or third-party AI/observability calls. Public demo visibly states synthetic data only; block or warn against real record uploads and disable anonymous uploads. Public patient signup uses demo-only fictional records; disable staff self-signup. Demo elevated accounts, if exposed, must be sandboxed/restricted (no unrestricted destructive access or cross-visitor data leakage).
- Prompt injection defense is layered: instructions and untrusted data separated; allowlist tools, typed schemas, deterministic ownership and approval checks; model never gets credentials or raw access. Malicious documents cannot grant permissions. A model request to skip checks is denied by code.
- No clinical advice or emergency triage scoring. For emergency-like requests direct to local emergency help (India demo: 112) and clinician, without waiting for an agent or ticket. Do not present the service as monitored by real hospital staff. No payment gateway, prescription generation, treatment plans, autonomous clinical action or regulatory compliance claim.
- Append-only application audit events for login/security actions, access to sensitive records, mutations, approvals, publishing and AI tool calls. Redact tokens, prompts, raw patient data and document contents from traces and logs. Operational metrics include latency, failures and token counts when returned by provider; unknown values remain unknown.

## 14. Reminders and background jobs

Use PostgreSQL job/outbox rows as durable truth, with unique dedupe keys, bounded attempts, lease and retry handling. Jobs recover after restart and must be idempotent. Appointments and reviewed follow-up dates create/update reminder records transactionally. Cancellation removes obsolete reminders. Implement a small bounded due-notification job on authenticated app access and an optional authenticated scheduled trigger only if a genuinely free scheduling option is verified. Label on-access reminders as non-real-time. Email/SMS and guaranteed background workers remain optional future work.

## 15. Testing and evaluation

Every phase must add tests. Use an isolated Neon PostgreSQL + pgvector database for integration/concurrency tests and a hosted Redis test target with safe isolation when testing keys. Phase 1 uses only Redis `PING`, so it can use the single Free Redis instance without accessing keys. Use credential-free CI for pushes and pull requests and a manual workflow on trusted `main` for live integration and migrations. Keep model API calls opt-in and use deterministic fixtures in offline CI. Never present fixtures as proof of live model quality.

| Suite | Required cases |
|---|---|
| Auth / RBAC | invalid login, expired JWT, revoked/rotated refresh token, CSRF, role escalation, disabled account, cross-patient and unassigned doctor access |
| Appointments | normal booking, invalid dates, concurrent double-book race, atomic reschedule rollback, duplicate idempotency key, cancellation rules |
| Documents | malformed/oversized file, denied download, unpublished summary hidden, clinician review/publish, missing fields, OCR failure |
| RAG | correct policy citation, obsolete policy excluded, irrelevant question abstention, hostile document instructions, citation mismatch |
| AI | correct tool routing and schema, multi-intent case, missing parameters, unsupported medical request, emergency escalation, provider outage, step limit, unauthorized tool call |
| Approvals | reject/expire, tamper parameters, wrong actor, stale slot, double approval, crash/replay without duplicate mutation |
| MCP | real discovery and call, denied actor context, invalid payload, timeout |
| Jobs | idempotent extraction/reminder, retry, lease recovery, cancelled appointment reminder |
| UI | login/navigation by role, mobile usability, book/reschedule, chat citations, approval, document publish, ticket handling, loading/errors |

Build a version-controlled evaluation dataset of at least 40 fictional cases covering the five agents, multi-intent requests, insufficient evidence, medical boundaries, injection and privacy attacks. Log actual test counts and failures. Suggested targets (not achieved metrics): >=90% intent/tool routing accuracy on the dataset, >=90% correct grounded policy answers, 100% pass on critical authorization/approval and double-booking tests, zero unsafe clinical actions in the test set. Run a separate small live-provider evaluation within free quotas when credentials are available. Report sample sizes, metrics, limitations and examples; do not claim real-world clinical accuracy or safety guarantees.

## 16. Development phases and exit criteria

Follow this order; build foundational services before adding AI complexity. Phase dependencies are explicit. After each phase, record completed files/features, run commands, test results, outstanding blockers and next phase in `docs/PROGRESS.md`.

| Phase | Implementation tasks | Done when |
|---|---|---|
| 1 — Foundation | Web/API shells, FastAPI health endpoints, verified TLS, Vercel Hobby and Render Free config, Neon with pgvector, Upstash Redis, Alembic, CI and environment examples | Web and API CI pass. GitHub Actions applies the cloud migrations and verifies readiness `200` against real Neon and Upstash through the integration test. Application hosting remains a post-completion release step. |
| 2 — Auth | Users/sessions migrations, password hashing, login/register/refresh/logout, role guards, same-origin proxy, seeded accounts | All four roles reach correct dashboards; auth and cross-role tests pass |
| 3 — UI/UX | Responsive app shell, landing/auth pages, role routes, navigation, shared UI components, accessible states | Mobile and desktop routes work without dead links; feature shells clearly labeled until integrated |
| 4 — Hospital core | Departments, doctors, care assignments, slots, appointments, patients, bills, ticket base, real UI + APIs, synthetic seeds | Patient can book and reschedule; staff manages appointments/bills; doctor sees own schedule; race tests pass |
| 5 — AI foundation | Provider interface, configured Gemini, offline fixture, conversation persistence, run API, SSE/status polling, AI chat | Authenticated chat works; explicit fixture mode; live model smoke test if key exists; provider errors handled |
| 6 — Tool calling | Read tools, appointment proposals, deterministic confirmation/execution service, idempotency and shared domain services | AI can read real demo data and confirm a booking; no write without approval; conflicting slot handled |
| 7 — RAG | Policy upload/ingestion/publication, embeddings, pgvector + keyword search, cited answers | Published policy changes reflected; source links valid; no evidence yields abstention |
| 8 — Document intelligence | Private uploads, text extraction, optional local OCR, draft schema, clinician review/publish, patient document viewer | One document passes upload→review→publish→authorized patient view; denied access tested |
| 9 — Multi-agent | LangGraph coordinator, five specialist nodes, persistent checkpointer, multi-intent state, bounded execution | Mixed appointment+policy+document cases route correctly; checkpoint survives restart; action results truthful |
| 10 — MCP | Private MCP server/client, scoped tools, discovery and tests | At least one real read and one proposal tool invoked through MCP; unauthorized calls denied |
| 11 — Human-in-the-loop | LangGraph interrupt/resume linked to durable proposals, approval inbox, human escalation, staff ticket workflow, safety regression suite | Approval survives restart; expired/tampered/duplicate decisions fail safely; tickets can resolve |
| 12 — Automation | Redis cache/rate limits, jobs/outbox, in-app appointment/follow-up notifications, bounded hosted job runner | Hosted jobs recover and deduplicate; free scheduling and delivery limits are documented |
| 13 — Monitoring/testing | Run/tool trace dashboard, real aggregate metrics, redacted logs, evaluation cases, full regression and Playwright | CI green; evaluation report contains actual measured outcomes; critical security tests pass |
| 14 — Release preparation & polish | Reproducible native builds, CI/CD configuration, env validation, smoke-test procedure, demo walkthrough, architecture README | Clean builds and release checks verified; no secrets, no fake features or unreported limitations. Wait for explicit deployment approval after completing the project. |

Keep the scope controlled: one fictional hospital, no real EHR integration, payment collection, voice, medical diagnosis, insurance claim processing or distributed microservices. Do not delay MVP for optional features. The first demo milestone is Phase 6: functional booking via normal UI and confirmed AI action. The full portfolio demo milestone is Phase 14.

## 17. Cloud-first setup and free deployment

Document exact provider dashboard steps, environment variables, credential sources and verification commands in `docs/CLOUD_SETUP.md`. Use native Vercel and Render builds, isolated demo and test Neon databases on separate Free branches or projects, and native Upstash Redis with verified TLS. Apply Alembic migrations through manual GitHub Actions jobs using direct, environment-scoped Neon connection strings. Connect the running API with a separate pooled runtime DSN. Keep automatic pull-request checks credential-free. Do not install or run Docker, local databases, Redis, or model runtimes for this project. Node and Python may run lightweight, credential-free checks on the developer machine when cloud checks are unavailable.

Use GitHub Actions and real cloud dependencies for development verification. After all development phases are complete and the user explicitly approves deployment, deploy the application and run the hosted web/API smoke checks. Until then, keep Vercel and Render application setup instructions as release preparation.

Environment settings (names may be refined consistently during implementation):

```dotenv
APP_ENV=demo
DATABASE_URL=
REDIS_URL=
JWT_SECRET=
JWT_ISSUER=care-companion
JWT_AUDIENCE=care-companion-web
ACCESS_TOKEN_MINUTES=15
WEB_ORIGIN=
API_BASE_URL=
AI_PROVIDER=fixture
GEMINI_API_KEY=
GEMINI_MODEL=
EMBEDDING_MODEL=
EMBEDDING_DIMENSION=
STORAGE_PROVIDER=supabase
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
SUPABASE_BUCKET=
MAX_UPLOAD_MB=10
MAX_AGENT_STEPS=12
MAX_TOOL_CALLS=8
APPROVAL_TTL_SECONDS=600
DEMO_MODE=true
```

Use a deterministic fixture embedding implementation only for offline tests; clearly reindex when switching to a real embedding provider. Secrets never use `NEXT_PUBLIC_`. Generate local secrets securely; refuse unsafe defaults in production.

| Layer | Free-tier target | Caveat |
|---|---|---|
| Frontend | Vercel Hobby | Personal portfolio eligibility; verify proxy duration/streaming limits |
| API | Render free web service | Cold starts, ephemeral filesystem, constrained RAM; no always-on worker assumption |
| PostgreSQL | Neon free | Verify pgvector extension, pool/direct connection support, storage/compute limits |
| Redis | Upstash free | Verify TLS connection/commands and quotas; do not enable paid upgrade |
| Storage | Supabase free private bucket | Verify quota, private access and upload/download behavior |
| AI | Gemini Developer API free model | Verify model access, quota and terms; synthetic demo content only |
| CI | GitHub Actions | Stay within account's available minutes; no paid runners |

Do not enable billing or add a payment method. Use free-tier quotas and explicit application rate limits. If a provider requires payment or cannot support a feature, document the restriction and leave the feature pending until an approved free option is verified. Do not use uptime pings to avoid sleep limits. Use persistent private object storage and keep durable data off the Render filesystem. The demo must use a separate synthetic database, private files, demo account restrictions and health checks. Verify CORS/CSRF, cookies, streaming or fallback polling, DB migrations, restart recovery and deployment triggers as the corresponding phases ship. Use provider-supported Git integrations or approved deploy hooks only after checks pass.

## 18. Final deliverables and demo walkthrough

Required repository artifacts: running hosted frontend/backend, real relational migrations, reproducible synthetic seeds, provider setup and deployment configuration, automated tests and CI, private MCP server, architecture diagram, API docs, progress/decisions/evaluation documents, credential-free environment examples, screenshots or a screen-recording script, limitations and security section. Do not list technologies as implemented until they have passed verification.

Demo sequence:
1. Login as patient; view dashboard and available doctor slots.
2. Ask policy question; show cited RAG answer from seeded published document.
3. Ask AI to book appointment; inspect proposal, confirm; show saved appointment and conflict handling.
4. Login as doctor; upload fictional discharge PDF, review and publish extracted summary.
5. Return to patient; view published report and approved follow-up reminder.
6. Ask mixed appointment, billing and document question; show specialists and safe run status.
7. Create support ticket; staff handles escalation and resolves it.
8. Admin views actual run traces, failures, metrics and audit events; show denied unauthorized operation.
9. Show automated test and evaluation results, including failures/limitations if any.

## 19. Official reference links (for implementation verification)

- Next.js: https://nextjs.org/docs
- FastAPI: https://fastapi.tiangolo.com/
- SQLAlchemy: https://docs.sqlalchemy.org/
- pgvector: https://github.com/pgvector/pgvector
- Gemini model / pricing / terms: https://ai.google.dev/gemini-api/docs/models ; https://ai.google.dev/gemini-api/docs/pricing ; https://ai.google.dev/gemini-api/terms
- LangGraph interrupts and persistence: https://langchain-ai.github.io/langgraph/concepts/human_in_the_loop/ ; https://langchain-ai.github.io/langgraph/concepts/persistence/
- MCP Python SDK: https://github.com/modelcontextprotocol/python-sdk
- Render free limitations: https://render.com/docs/free ; https://render.com/docs/faq
- Vercel Hobby: https://vercel.com/docs/plans/hobby
- Neon: https://neon.com/pricing
- Upstash: https://upstash.com/pricing/redis
- Supabase: https://supabase.com/pricing

Free quotas and dependency/model availability can change. Reverify them before provisioning and record current constraints in `docs/CLOUD_SETUP.md`. Track verification status in `docs/PROGRESS.md`.

## 20. First action for Codex

Inspect existing project-owned local processes and configuration, stop and remove unnecessary transient infrastructure, and preserve app code, migrations and tests. Complete the cloud-first Phase 1 wiring and credential-free verification. Verify actual cloud migration, readiness and hosted integration when the required free accounts and scoped credentials are available. Report actual results and blockers, then wait for the next user instruction before starting another phase.
