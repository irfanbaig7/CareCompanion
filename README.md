# CareCompanion

CareCompanion is a portfolio project for hospital operations and patient coordination at a fictional hospital. Use fictional patient data throughout.

## Local preview

The Next.js workspace and FastAPI API run locally. Neon PostgreSQL with pgvector, Upstash Redis, Gemini, and Supabase Storage supply the backing services. Follow the [cloud setup guide](docs/CLOUD_SETUP.md) for credentials and use Free-tier projects with billing disabled.

1. In the repository-root `.env`, set `APP_ENV=test`, `DATABASE_URL` to the pooled Neon `carecompanion_test` URL, `REDIS_URL` to the native Upstash TLS URL, `WEB_ORIGIN=http://localhost:3000`, and `JWT_SECRET` to a new cryptographically random value. Add the Free-tier `GEMINI_API_KEY` and the three private Supabase storage settings shown in `.env.example`. Set `GROQ_API_KEY` to enable the optional Free-tier fallback. See [cloud configuration](docs/CLOUD_SETUP.md#hospital-and-assistant-verification).
2. In `apps/web/.env.local`, set `API_BASE_URL=http://127.0.0.1:8000` for an HTTP loopback preview. A preview already set up with an HTTPS loopback API can keep its existing URL and locally trusted certificate.
3. Run `npm ci` and `uv sync --locked --project apps/api`. Confirm the Neon target before applying the migrations with `uv --directory apps/api run --locked alembic upgrade head`.
4. In separate terminals, run `uv --directory apps/api run --locked uvicorn app.main:app --host 127.0.0.1 --port 8000` and `npm run dev --workspace @carecompanion/web`. Open `http://localhost:3000`. Keep credential files out of Git and client JavaScript.

### Demo walkthrough

- As a synthetic **admin**, create a staff or doctor account, configure the doctor directory and publish an indexed hospital policy.
- As a **staff** member, manage care assignments, appointments, billing, and support tickets.
- As an assigned **doctor**, upload a fictional text PDF, extract the draft, review it next to the original, and explicitly publish it. The parser reports scans with no readable text. OCR is outside this build.
- As a **patient**, book a slot, ask about published policy or your own records, open sources, and review assistant proposals in Approvals. In-app reminders are processed when the Notifications page is opened.
- As an **admin**, open Monitoring to see actual run counts, latency, redacted tool traces, audit history, and the offline evaluation results.

Use the existing synthetic seed command for local accounts as described in the [cloud setup guide](docs/CLOUD_SETUP.md). After seeding a synthetic admin, seed and publish five fictional policies with `uv --directory apps/api run --locked python -m app.modules.policies.seed`. The [progress log](docs/PROGRESS.md) records verification and the [master plan](CARE_COMPANION_MASTER_PLAN.md) defines the scope.

The workspace uses role-specific navigation and actual database totals. The menu collapses on phones and tablets. PDF review keeps the source and summary side by side when there is enough room, and stacks them on smaller screens. Use the patient approval inbox to review the exact action before it changes an appointment or creates a ticket.

## Checks without services

GitHub Actions runs these on pushes and pull requests. To run the same checks from PowerShell with Node.js 22.12+ and Python 3.12+ installed:

```powershell
npm.cmd ci
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build

python -m venv .tools\uv
& .\.tools\uv\Scripts\python.exe -m pip install uv==0.13.13
$ccUv = (Resolve-Path .\.tools\uv\Scripts\uv.exe).Path
Push-Location apps/api
try {
    & $ccUv sync --locked
    & $ccUv run --locked ruff check .
    & $ccUv run --locked ruff format --check .
    & $ccUv run --locked mypy app alembic tests
    & $ccUv run --locked alembic upgrade head --sql
    & $ccUv run --locked pytest -m 'not integration'
} finally { Pop-Location }
```

Use the manual main-branch `Cloud database` workflow for isolated hosted checks. To run the integration suite locally against the isolated cloud services, set `RUN_INTEGRATION=1` and run pytest with `-m integration`. Set `RUN_LIVE_SUPABASE=1` to exercise the real private bucket for the fictional PDF lifecycle. See the [API contract](docs/API.md), [technical decisions](docs/DECISIONS.md), and [AI evaluation plan](docs/AI_EVALUATION.md).

The Playwright suite uses loopback FastAPI and Next.js processes plus a fresh synthetic cohort. Run `npm run test:e2e --workspace @carecompanion/web` with the test environment and seeded cohort configured as in the [cloud verification workflow](.github/workflows/cloud-database.yml). Set `CC_E2E_LIVE_DATA=1` for the real Supabase and Gemini embedding browser scenarios, and `CC_E2E_BROWSER_CHANNEL=chrome` to use an installed Chrome. Keep the fixture provider scoped to the regression run. The role navigation checks cover 360, 768, 1024, and 1440 CSS pixels.
