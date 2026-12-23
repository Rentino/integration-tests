# Rentino integration tests

End-to-end integration coverage for the Rentino platform in a standalone repository:

- **API integration suites** (`api/`, Jest + Supertest): boot the real NestJS application (`Backend-Rentino/src/app.module.ts`) in-process against a real PostgreSQL database (`rentino_test`). Every suite resets the database and seeds its own fixtures.
- **Browser E2E suites** (`e2e/`, Playwright): boot the real NestJS backend (`npm run start`) and the real Next.js frontend (`npm run dev`) and drive system Chrome through public, auth, customer, provider and admin flows.
- **Backend coverage** is collected from `Backend-Rentino/src` by the API suites and enforced with thresholds in `jest.config.cjs`.

`Backend-Rentino` and `Frontend-Rentino` source code are never modified by these tests.

## Layout

```
workspace/
  Backend-Rentino/       # NestJS API + Prisma + PostgreSQL
  Frontend-Rentino/      # Next.js app (App Router)
  unit-tests/            # comment-driven unit tests (separate repo)
  integration-tests/     # this repository
    api/                 # Jest + Supertest API integration specs
    e2e/                 # Playwright browser specs, global setup and helpers
    support/             # Jest env + Prisma global setup
    scripts/prepare-db.cjs
    run-tests.cjs        # per-repo orchestrator
    jest.config.cjs
    playwright.config.ts
    paths.cjs            # dynamic backend/frontend directory resolver
```

`paths.cjs` discovers `Backend-Rentino` / `Frontend-Rentino` by walking up from this directory. Override with `RENTINO_BACKEND_DIR` / `RENTINO_FRONTEND_DIR` if the repositories live elsewhere.

## Prerequisites

- Node.js 20+ (developed on Node 24) and npm
- Docker Desktop with the PostgreSQL container `rentino-postgres` (image `postgres:17-alpine`, healthy on `localhost:5432`, user/password `rentino`/`rentino`), **or** any reachable PostgreSQL instance configured through `TEST_DATABASE_URL`
- Dependencies installed in `Backend-Rentino`, `Frontend-Rentino` and `integration-tests` (`npm ci`), plus `npx prisma generate` in `Backend-Rentino` (handled automatically when the generated client is missing)
- Google Chrome installed (Playwright runs with `channel: "chrome"`; no Playwright browser download is required)

Default test database URL: `postgresql://rentino:rentino@localhost:5432/rentino_test?schema=public`.

## Commands

Run from `integration-tests/`:

```sh
npm ci                      # once
npm test                    # API + coverage + E2E (prepares the DB first)
npm run test:api            # API suites only (no coverage)
npm run test:api:coverage   # API suites + backend coverage thresholds
npm run test:e2e            # Playwright browser E2E only
npm run prepare:db          # start/check PostgreSQL, ensure rentino_test, migrate
```

The runner (`run-tests.cjs`) accepts (run `--api`/`--e2e` flags to select suites; see the table above):

| Flag | Meaning |
| --- | --- |
| `--api` | Run Jest API suites |
| `--coverage` | Collect/check backend coverage (with `--api`) |
| `--e2e` | Run Playwright E2E suites |
| `--skip-prepare` | Skip PostgreSQL/Docker/migration preparation |
| anything else | Forwarded to Jest and/or Playwright (e.g. `--runTestsByPath api/blog.spec.ts` or `e2e/admin.spec.ts`) |

With no mode flag, `run-tests.cjs` runs API + coverage + E2E.

From the workspace root (`D:\openCodeProjects\rentino5`) one command runs everything, including unit tests and environment preparation:

```sh
node run-all-tests.mjs              # unit tests + API + coverage + E2E
npm test                            # same, via root package.json
node run-all-tests.mjs --unit       # unit tests only
node run-all-tests.mjs --api        # API + coverage only
node run-all-tests.mjs --e2e        # E2E only
node run-all-tests.mjs --api --e2e  # integration suites only
node run-all-tests.mjs --skip-prepare
```

The workspace runner checks the Docker daemon and container `rentino-postgres` — starting Docker Desktop automatically when the daemon is stopped, starting the container or recreating it from `docker-compose.yml` if missing, and waiting for it to be healthy — generates the Prisma client if missing, applies migrations to `rentino_test`, installs dependencies with `npm ci` when `node_modules` is missing, then runs the suites and writes the full output to `test-logs/latest.log`.

## Database lifecycle

- `scripts/prepare-db.cjs` (also used by the root runner) verifies PostgreSQL, starts Docker Desktop when the Docker daemon is not running (launches `Docker Desktop.exe` from `%LOCALAPPDATA%\Programs\DockerDesktop` or `C:\Program Files\Docker\Docker`; override with `DOCKER_DESKTOP_EXE`), starts the `rentino-postgres` container or recreates it from `Backend-Rentino/docker-compose.yml` if it was removed, waits for its healthy status, creates the `rentino_test` database if absent and runs `prisma migrate deploy` with `DATABASE_URL` pointed at `rentino_test`. If PostgreSQL is already reachable via `TEST_DATABASE_URL`, Docker is not touched.
- Jest (`support/global-setup.cjs`) also ensures the Prisma client + migrations before API suites. Each API suite calls `resetDatabase()` itself.
- Playwright (`e2e/global-setup.ts`) truncates every application table and re-runs the idempotent `prisma/seed.ts` before the run, so every full E2E run starts from the known seed baseline.
- Safety: the default `rentino_test` database is separate from the development database `rentino`. Never point `TEST_DATABASE_URL` at production/development data you care about — E2E global setup truncates all tables.

## API integration suites (169 tests, 9 suites)

| Spec | Tests | Scope |
| --- | --- | --- |
| `api/health-auth.spec.ts` | 26 | health check, register/login/refresh/logout, `/auth/me`, validation and auth guards |
| `api/users-uploads.spec.ts` | 21 | profile read/update, password change, admin users list/filter/update, avatar/image uploads & validation |
| `api/catalog-categories.spec.ts` | 24 | public gear list/filter/search/sort/pagination, gear detail, categories and admin category CRUD, public reviews listing |
| `api/gear-provider.spec.ts` | 19 | provider gear create/list/update/delete, availability & stock rules, admin gear moderation/activation |
| `api/rentals-orders.spec.ts` | 27 | rental creation and availability, customer list/detail/cancel/return, provider orders and status transitions, admin rentals |
| `api/payments.spec.ts` | 20 | payment creation, Zarinpal-style simulation gateway, complete/cancel callbacks, payment listing |
| `api/reviews.spec.ts` | 13 | review eligibility and creation rules after completed rentals |
| `api/blog.spec.ts` | 12 | public blog list/detail/filter and admin blog CRUD/publish/unpublish/slug handling |
| `api/dashboards.spec.ts` | 7 | provider and admin dashboard aggregates |

Current results: **169/169 passing**. Backend `Backend-Rentino/src` coverage: **statements 97.56%, branches 76.14%, functions 97.09%, lines 97.48%** (thresholds: statements 95, lines 94, functions 90, branches 70).

## Playwright E2E suites (72 tests, 5 specs)

Config lives in `playwright.config.ts`: single worker (`workers: 1`, `fullyParallel: false`), viewport 1440×1000, locale `fa-IR`, timezone `Asia/Tehran`, system Chrome headless, trace + screenshot on failure, list + HTML reporters.

`webServer` starts (Playwright launches web servers before `globalSetup`, so the frontend readiness probe uses `/login` to avoid caching pre-seed home data):
- Backend on `http://localhost:8000` (`npm run start` with `NODE_ENV=test`, `DATABASE_URL` → `rentino_test`, explicit JWT/CORS/URL env vars, `API_PUBLIC_URL=http://localhost:8000`)
- Frontend on `http://localhost:3000` (`npm run dev -- -p 3000`, `NEXT_PUBLIC_API_URL=http://localhost:8000/api/v1`)

`e2e/global-setup.ts` seeds the database and also clears `Frontend-Rentino/.next/dev/cache/fetch-cache`; the home and blog pages cache API responses for 60 seconds (`revalidate: 60`), so dropping the persisted fetch cache guarantees specs see freshly seeded data even after API suites or earlier runs left different data in `rentino_test`.

| Spec | Tests | Scope |
| --- | --- | --- |
| `e2e/00-public.spec.ts` | 23 | home hero/stats/categories/featured gear/blog/FAQ, catalog filters/search/pagination/category query, gear detail + booking widget states, blog list/detail, auth redirects, 404 |
| `e2e/auth.spec.ts` | 17 | login/register/logout, validation errors, duplicate registration, role-based redirects, protected route guards, suspended login, password visibility/forgot flows |
| `e2e/customer.spec.ts` | 10 | booking a gear item, dashboard tabs/empty states, cancel PLACED/CONFIRMED orders, gateway payment success/cancel, payment history, return + review, profile update |
| `e2e/provider.spec.ts` | 11 | overview + seeded incoming order, inventory availability toggle, empty states, create/edit/delete gear with validation and specs, image upload reject/accept, order confirmation/hand-over/returned lifecycle, profile update |
| `e2e/admin.spec.ts` | 11 | overview stats compared to live `/admin/dashboard`, users search/role filter/pagination/block/unblock, gear pagination + hide/show, rentals + status filters, categories CRUD with confirm guard + in-use delete error, blog draft/publish/edit/unpublish/delete lifecycle + validation + unknown edit, promoted admin profile |

### E2E state conventions

- Specs are written to be order-independent and run sequentially in a single worker. `00-public.spec.ts` is prefixed so it runs first while the database is at the exact seed state; its home-stat assertions still tolerate listings persisted by earlier runs.
- Seed accounts (`admin@rentino.ir`, `provider@rentino.ir`, `provider2@rentino.ir`, `customer@rentino.ir`, `customer2@rentino.ir`; password `rentino1234`) are used read-only or with unique fresh fixtures for mutations.
- Mutating flows register unique users (`registerViaApi`), create unique gear/orders via API helpers (`createGearViaApi`, `createOrderViaApi`), and clean up fresh gear, uploaded files and blog posts. Seeded provider/customer orders are never permanently mutated.
- The admin spec compares overview values with the live `/admin/dashboard` API and filters/locates rows by unique text instead of asserting global counts, because other specs create users/gear/orders during the run.
- Uploaded test files are removed through `removeUploadedFile` / provider delete API.
- Playwright default-dismisses `window.confirm()`. Category delete tests register `page.once("dialog", …)` before clicking delete.
- Console output from PowerShell may garble Persian text; inspect `test-logs/latest.log`, `playwright-report/`, or `test-results/<test>/error-context.md` with a UTF-8 reader.

## Known application behaviors discovered while testing (application code untouched)

- In the current frontend admin gear page, the **پنهان/نمایش** row button did not pass Playwright's stability check during `.click()` (the locator resolved, but the click timed out waiting for the element to become stable). The admin spec focuses the button and presses Enter instead; this is documented as a frontend interaction quirk, not patched in application code.
- `PUT /users/me` expects `avatarUrl`, while the frontend profile form submits `avatar`; avatar updates are silently dropped by the backend whitelist. Profile E2E assertions therefore cover name persistence only.
- Payment listing DTOs are flat (no nested rental order), so the payments page gear column shows the generic «کالای اجاره‌ای».
- Suspended accounts receive HTTP 403 «حساب کاربری شما مسدود شده است» on login.
- Unknown blog edit route shows the error banner «مقاله یافت نشد» (frontend message), and Next dev returns HTTP 200 for streamed `notFound()`.

## Resume / troubleshooting

1. Start here if work was interrupted: `PROGRESS.md` has the checklist and `STATE.md` lists the current status, last commit and next steps.
2. Check database health: `docker ps --filter name=rentino-postgres`, or run `node scripts/prepare-db.cjs`.
3. API only fast check: `node run-tests.cjs --api --skip-prepare`.
4. Single E2E spec: `node node_modules/@playwright/test/cli.js test e2e/admin.spec.ts --reporter=line`.
5. Full workspace run + summary: `node ../run-all-tests.mjs` from this directory (or `node run-all-tests.mjs` from the workspace root).
6. Clean disposable artifacts: `test-results/`, `playwright-report/`, `coverage/`, `test-logs/` are ignored/regenerable. Uploaded files live under `Backend-Rentino/uploads/` (git-ignored) and tests clean up after themselves.
