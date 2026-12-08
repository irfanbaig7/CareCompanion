# Phase 1 cloud setup

Use this order to verify Phase 1 with GitHub Actions, Neon and Upstash. Create resources on the listed free plans in your own accounts. Skip any offer to activate paid billing or upgrade a plan. Finish the two database workflow runs and CI checks before marking Phase 1 complete. Use the Render and Vercel application deployment instructions only after all development is complete and the user explicitly approves deployment.

## Accounts, resources and settings

1. **Neon**. In the [Neon Console](https://console.neon.tech/), create two Free projects for this app, one for the demo and one for test. In the demo project create database `carecompanion`, and in the test project create `carecompanion_test`. In each project’s **Connect** dialog select the correct database and the migration-capable owner role, and turn connection pooling off to copy the direct DSN. For the Render service, create a dedicated login role `carecompanion_app` using SQL and grant it `CONNECT` on `carecompanion`. Neon roles created through the Console are elevated. In **Connect**, select the runtime role and turn pooling on to assemble its demo DSN. The app forces TLS certificate and hostname verification. The migration enables `vector`. [Neon roles](https://neon.com/docs/manage/roles), [Neon connection security](https://neon.com/docs/connect/connect-securely), [Neon pgvector](https://neon.com/docs/extensions/pgvector).
2. **Upstash**. In the [Upstash Console](https://console.upstash.com/redis), create one Free Redis database. Copy the native TLS Redis URL from its Redis client connection details. It starts with `rediss://` and includes the access password. Use the native Redis URL in `REDIS_URL` and `TEST_REDIS_URL`. The current integration test only sends `PING`; it can use the same Free instance without reading or writing keys. Add isolation for future Redis tests that use keys before enabling them. [Upstash client setup](https://upstash.com/docs/redis/howto/connect-client), [Upstash pricing](https://upstash.com/pricing/redis).
3. **GitHub Actions**. In the [repository settings](https://github.com/irfanbaig7/CareCompanion/settings/environments), create environments `carecompanion-test` and `carecompanion-demo`. Restrict them to the repository's `main` branch. Add the secrets below under each environment's **Environment secrets**. Once these workflow files are on `main`, run **Actions → Cloud database → Run workflow**. Use `verify-test` first and `migrate-demo` after it passes. [GitHub Actions secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets).
4. **Render, after deployment approval**. In the [Render Dashboard](https://dashboard.render.com/), choose **New → Blueprint** and link this repository. Review `render.yaml` and confirm the service instance type is **Free** before deploying. In its **Environment** settings provide `DATABASE_URL` with the pooled demo DSN and `REDIS_URL` with the native TLS Upstash URL. The app listens on Render's `PORT`. Copy its `https://…onrender.com` origin after deployment. [Render Blueprints](https://render.com/docs/blueprint-spec), [Render Free](https://render.com/docs/free).
5. **Vercel, after deployment approval**. In the [Vercel Dashboard](https://vercel.com/dashboard), import this repo into your personal **Hobby** account. Select the Next.js preset, the `apps/web` root directory and Node.js 22.x. Under **Root Directory**, enable **Include source files outside of the Root Directory in the Build Step** for the root npm workspace lockfile. Set the server-only `API_BASE_URL` to the Render HTTPS origin before deploying. [Vercel monorepos](https://vercel.com/docs/monorepos/monorepo-faq), [Vercel Hobby](https://vercel.com/docs/plans/hobby).

The repository disables Git-triggered application deployments in the Render Blueprint and Vercel configuration. Review these settings before the explicitly approved release. [Render auto-deploy controls](https://render.com/docs/deploys#configuring-auto-deploys), [Vercel Git configuration](https://vercel.com/docs/project-configuration/git-configuration#gitdeploymentenabled).

| Credential you saved | Dashboard location | Setting to create |
| --- | --- | --- |
| `TEST_DATABASE_URL` (direct Neon test DSN) | GitHub → Settings → Environments → `carecompanion-test` → Environment secrets | `TEST_DATABASE_URL` |
| `REDIS_URL` (native Upstash TLS URL) | GitHub → Settings → Environments → `carecompanion-test` → Environment secrets | `TEST_REDIS_URL` |
| `DIRECT_DATABASE_URL` (direct Neon owner DSN) | GitHub → Settings → Environments → `carecompanion-demo` → Environment secrets | `DEMO_MIGRATION_DATABASE_URL` |
| `DATABASE_URL` (pooled Neon runtime-role DSN) | Render → `carecompanion-api` → Environment | `DATABASE_URL` |
| `REDIS_URL` (same Upstash TLS URL) | Render → `carecompanion-api` → Environment | `REDIS_URL` |
| `TEST_POOLED_DATABASE_URL` | Keep in your credential store | Reserved for a future hosted test application |

If you provisioned Neon branches, select the test branch and database `carecompanion_test` for the direct test URL. Select the production branch and database `carecompanion` for both demo URLs. A Neon branch name and a PostgreSQL database name are distinct. Check the database selected in **Connect** before saving each secret.

`API_BASE_URL` is a public HTTPS origin configured on the Vercel server. No API tokens for account management are needed when provisioning through these dashboards.

Supabase and Gemini are planned for later phases. Obtain Supabase values from **Project Settings → API Keys** and **Storage → Buckets**. The backend will need `SUPABASE_URL`, a server-only `SUPABASE_SERVICE_ROLE_KEY` (Supabase server secret) and `SUPABASE_BUCKET` for a private bucket. Obtain `GEMINI_API_KEY` from [Google AI Studio](https://aistudio.google.com/apikey) when the AI phase starts, and verify `GEMINI_MODEL` has a Free tier for the account. Keep both keys in Render environment variables. Phase 1 needs neither service.

## Free-tier constraints checked December 8, 2026

| Service | Plan and constraint |
| --- | --- |
| Vercel | Hobby is for eligible personal projects. Feature and usage caps apply. Check the project usage dashboard, including function usage, before enabling additional traffic. [Vercel Hobby](https://vercel.com/docs/plans/hobby), [fair use](https://vercel.com/docs/limits/fair-use-guidelines) |
| Render | The Free instance sleeps after 15 minutes without traffic, shares 750 instance hours per month per workspace, and has an ephemeral filesystem. Free web services cannot use pre-deploy commands. Use GitHub Actions for migrations and avoid scheduled wake-up traffic. [Render Free](https://render.com/docs/free), [deploys](https://render.com/docs/deploys#pre-deploy-command) |
| Neon | Free currently lists 100 CU-hours, 1 GB of Postgres storage, and 5 GB transfer per project per month. Idle compute scales to zero, and exceeding the compute or transfer allowance suspends compute. [Neon pricing](https://neon.com/pricing) |
| Upstash | Free allows one Redis database, 500,000 commands per month and 10 GB monthly bandwidth. `PING` is listed as nonbillable. Adding a payment card upgrades the database. [Upstash pricing](https://upstash.com/pricing/redis) |
| Supabase | Free currently lists 1 GB file storage, 5 GB egress, and pausing after a week of inactivity. Use a private bucket when the document phase begins. [Supabase pricing](https://supabase.com/pricing) |
| Gemini | Free usage and rate limits are model-, region- and account-dependent. Keep billing off, use only a currently eligible model, and send only fictional records. [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing), [rate limits](https://ai.google.dev/gemini-api/docs/rate-limits), [terms](https://ai.google.dev/gemini-api/terms) |
| GitHub Actions | Standard GitHub-hosted runners are free for public repositories subject to usage limits. Use standard runners and keep artifact and cache usage within included limits. [Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions) |

## Phase 1 verification

Require passing web/API CI and successful `verify-test` and `migrate-demo` runs on `main`. `verify-test` applies and checks the test migration and uses the FastAPI ASGI test client on the GitHub runner to verify HTTP `200` and true dependency flags with real Neon and Upstash. `migrate-demo` applies and checks the migration on the separate demo database.

## Hospital and assistant verification

Run **Cloud database → verify-test** on `main`. It applies the hospital and assistant migrations on the isolated Neon test database, checks Upstash, seeds fictional records, and tests portal and confirmed assistant appointments in Chromium. The browser suite uses the explicitly labeled test provider and real database operations.

For live Gemini verification, create a Free-tier API key with billing disabled in [Google AI Studio](https://aistudio.google.com/api-keys). Save it as `GEMINI_API_KEY` under **GitHub → CareCompanion → Settings → Environments → carecompanion-test → Environment secrets**. Run **Cloud database → verify-gemini** on `main`. This test calls `gemini-3.1-flash-lite` with a fictional scheduling prompt. The test does not need a new database or Redis credential. Keep the API key server-side.

## Hosted smoke checks after deployment approval

After both application deployments are approved and live, check the deployed URLs. A sleeping Render service may need time to wake on the first request.

```powershell
$ccApiOrigin = 'https://YOUR-API.onrender.com'
Invoke-RestMethod "$ccApiOrigin/health/live"
Invoke-RestMethod "$ccApiOrigin/health/ready"
```

Expect `200` on liveness and readiness, with both dependency checks true. Open the Vercel homepage and confirm it reports real readiness from the hosted API. Keep the workflow links and HTTP outcomes in `docs/PROGRESS.md`.

## Phase 2 verification and deferred hosting configuration

Run **Cloud database → verify-test** on `main`. The workflow applies `0002_auth` and runs the API integration suite against the existing `carecompanion_test` database and Upstash. It generates a fresh JWT signing key and four unique seed passwords in the runner, seeds the fictional accounts, then runs the browser suite with runner-local Next.js and FastAPI processes. It does not dispatch the demo migration or deploy the application.

For the approved release only, add `JWT_SECRET` to the Render environment using a unique cryptographically random value of at least 32 bytes. Set `WEB_ORIGIN` to the exact Vercel HTTPS origin. The existing `DATABASE_URL` must use a runtime role with `SELECT` and `INSERT` on `users`, `SELECT`, `INSERT`, and `UPDATE` on `sessions`, and `INSERT` on `audit_logs` (plus `SELECT` on its generated `created_at` column for insert results). Run migrations separately with the direct Neon owner connection. Never put the signing key in Vercel client variables.

To provision persistent demo accounts after approval, run `uv run --locked python -m app.modules.auth.seed` from `apps/api` in an authorized cloud runner with `APP_ENV=demo`, the scoped database URL, and `DEMO_SEED_PASSWORDS` as a secret JSON object with four distinct strong passwords keyed by `patient`, `doctor`, `staff`, and `admin`. The addresses are those role names at `demo.carecompanion.example.com`. The command verifies existing accounts and never overwrites their roles or passwords.
