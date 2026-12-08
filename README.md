# CareCompanion

CareCompanion is a portfolio project for hospital operations and patient coordination at a fictional hospital. Use fictional patient data throughout.

## Phase 1 cloud setup

The repo contains a Next.js web shell for Vercel, a FastAPI service for Render, and an Alembic migration for Neon PostgreSQL with pgvector. The API checks Redis over TLS using Upstash. GitHub Actions runs the application checks and provides a manual workflow for test and demo database migrations.

Follow the [cloud setup guide](docs/CLOUD_SETUP.md) for the free plans, exact account settings, required secrets and verification order. The [progress log](docs/PROGRESS.md) tracks what has run. The [master plan](CARE_COMPANION_MASTER_PLAN.md) defines the scope of each phase.

The application is designed to use hosted infrastructure. The example environment files contain only setting names. Enter values in the provider dashboards or GitHub Actions environments. Keep credentials out of Git, build logs and client JavaScript.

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

The live integration test runs only through the manual, main-branch `Cloud database` workflow with dedicated cloud credentials. See the [API contract](docs/API.md), [technical decisions](docs/DECISIONS.md) and [AI evaluation plan](docs/AI_EVALUATION.md).
