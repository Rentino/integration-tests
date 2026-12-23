# Rentino integration tests — STATE

Last updated: 2026-12-20

## Environment

- Workspace root: `D:\openCodeProjects\rentino5`
- Backend: `..\Backend-Rentino` (NestJS 11, Prisma, PostgreSQL) — untouched source
- Frontend: `..\Frontend-Rentino` (Next.js 16.3 / React 19) — untouched source
- Unit tests: `..\unit-tests\comment-unit-tests` (separate repo, 72 suites / 784 tests green)
- Test DB: `postgresql://rentino:rentino@localhost:5432/rentino_test?schema=public` (override via `TEST_DATABASE_URL`)
- Docker container: `rentino-postgres` (postgres:17-alpine, port 5432, creds rentino/rentino; DBs `rentino`, `rentino_test`)
- Browser: system Chrome (`channel: "chrome"`, no Playwright browser download)
- Node v24.22.1 / npm 12.2.1

## Current status

- Integration API: **169/169 tests passing** across 9 suites; backend coverage statements 97.56% / branches 76.14% / functions 97.09% / lines 97.48%; thresholds enforced in `jest.config.cjs`.
- Integration E2E: **72/72 tests passing** across 5 specs (`00-public` 23, `auth` 17, `customer` 10, `provider` 11, `admin` 11); single worker, fully sequential.
- Orchestrators: `integration-tests/run-tests.cjs`, `integration-tests/scripts/prepare-db.cjs`, workspace `run-all-tests.mjs` + `package.json` implemented and verified.
- Docs: `integration-tests/README.md`, `PROGRESS.md`, `STATE.md`, workspace `README.md`.
- Working tree: clean once final commits are made (temp `admin-*.txt`, `e2e-*.log`, `api-root.log` removed).

## Committed increments (integration-tests)

- `0d5aaf6`, `27bcfc4` — scaffold, API suites (169 tests) + coverage thresholds
- `c263970` — Playwright config, global setup, helpers, public E2E
- `e584634` — auth E2E
- `2b77208` — customer E2E
- `1b1c853` — provider E2E
- `2816d11` — admin E2E
- `fc4de5b`, `3e0506b` — public E2E renamed to `00-public.spec.ts`, order-independent stats assertions
- `2680fe7` — runner scripts, README, PROGRESS/STATE
- `158ebad` — E2E webServer/globalSetup cache-order fix, tolerant home assertions
- (latest commit) — auto-start Docker Desktop/engine and container recovery in `prepare-db.cjs` and workspace orchestrator

## Next steps

None — task complete. For future maintenance see `README.md`.

## Known gotchas

- Backend create-gear response provider has only `{id,name,avatarUrl}` (no email); provider/admin list include email.
- `unavailableReason` updates only apply when `availability` is also present in provider update.
- Supertest requires `request(app.getHttpServer())`.
- `PUT /users/me` backend expects `avatarUrl`; frontend form posts `avatar` (silently stripped) — profile E2E asserts name only.
- Frontend admin gear row action buttons («پنهان»/«نمایش») failed Playwright's stability check on `.click()` (locator resolved, click timed out waiting for stability). Admin spec uses `.focus()` + Enter (application not patched).
- Unknown blog edit page shows «مقاله یافت نشد» (not «نوشته پیدا نشد»).
- Playwright auto-dismisses `window.confirm()`; register `page.once("dialog", …)` before category delete.
- Playwright starts its `webServer` processes before running `globalSetup`. The frontend readiness probe therefore targets `/login` (no revalidated fetch), and `globalSetup` clears `Frontend-Rentino/.next/dev/cache/fetch-cache` after seeding so the home/blog pages (`revalidate: 60`) never serve stale pre-seed data.
- If `node run-all-tests.mjs` reports Docker/PostgreSQL unavailable, make sure Docker Desktop can start on this machine (or set `TEST_DATABASE_URL` to an already running PostgreSQL). `scripts/prepare-db.cjs` launches Docker Desktop automatically when the daemon pipe is missing, waits for `docker info`, then starts/creates `rentino-postgres` and awaits `healthy`.
- Next dev returns HTTP 200 for streamed `notFound()` on dynamic routes; assert rendered UI.
- PowerShell console garbles Persian output; read `test-logs/latest.log`, `test-results/<test>/error-context.md`, or files with UTF-8 reader.
- E2E globalSetup truncates all tables + seeds; API suites each reset their own DB state. Never point `TEST_DATABASE_URL` at valuable data.
- `run-all-tests.mjs` parses Jest/Playwright summaries from captured output; keep reporter formats (`--reporter=line` overrides Playwright list reporter and would break E2E summary parsing if passed to root default).

## Artifacts (disposable, git-ignored where applicable)

- `integration-tests/coverage/` — backend coverage reports (api/)
- `integration-tests/playwright-report/`, `integration-tests/test-results/` — Playwright HTML/traces/failure contexts
- `test-logs/latest.log` — full output of last workspace run
- `Backend-Rentino/uploads/` — uploaded test images (cleaned per test; git-ignored)
