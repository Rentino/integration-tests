# Rentino integration tests — progress

Last updated: 2026-12-20

## Status: COMPLETE — all suites green

### API integration suites (Jest + Supertest + real PostgreSQL)

- [x] Repository scaffold (deps, git, tsconfig, .gitignore)
- [x] Path resolver, test environment, Prisma global setup, Jest config with backend coverage
- [x] API helper / Nest bootstrap mirroring `main.ts` + DB reset + seed helpers
- [x] `api/health-auth.spec.ts` — 26 tests
- [x] `api/catalog-categories.spec.ts` — 24 tests
- [x] `api/gear-provider.spec.ts` — 19 tests
- [x] `api/users-uploads.spec.ts` — 21 tests
- [x] `api/rentals-orders.spec.ts` — 27 tests
- [x] `api/payments.spec.ts` — 20 tests
- [x] `api/reviews.spec.ts` — 13 tests
- [x] `api/blog.spec.ts` — 12 tests
- [x] `api/dashboards.spec.ts` — 7 tests
- [x] Coverage review + thresholds: **169/169 tests passing**; backend `Backend-Rentino/src`: statements **97.56%**, branches **76.14%**, functions **97.09%**, lines **97.48%** (thresholds 95/70/90/94 enforced)

### Browser E2E suites (Playwright + real backend + Next.js dev server)

- [x] Playwright config, web servers, DB truncate + seed global setup, shared helpers
- [x] `e2e/00-public.spec.ts` — 23 tests (public pages; prefixed to run first)
- [x] `e2e/auth.spec.ts` — 17 tests
- [x] `e2e/customer.spec.ts` — 10 tests
- [x] `e2e/provider.spec.ts` — 11 tests
- [x] `e2e/admin.spec.ts` — 11 tests
- [x] Full E2E suite verification (72 tests across 5 specs; single worker, order-independent)
- [x] Fixed Playwright webServer-before-globalSetup ordering: probe `/login` and clear Next fetch cache after seeding (home/blog `revalidate: 60`), so home assertions hold even after API suites leave different data in `rentino_test`
- [x] Hardened environment preparation: auto-start Docker Desktop when the daemon is stopped (e.g. after reboot), start/recreate `rentino-postgres` and wait for healthy; verified from a stopped Docker daemon

### Orchestration & docs

- [x] `scripts/prepare-db.cjs` — Docker/PostgreSQL readiness, `rentino_test` creation, Prisma generate/migrate
- [x] `run-tests.cjs` — per-repo orchestrator (`--api`, `--coverage`, `--e2e`, `--skip-prepare`, forwards extra args)
- [x] Workspace `run-all-tests.mjs` + root `package.json` — deps check, Docker healthy wait, DB prep, unit + integration (API coverage + E2E), consolidated summary, `test-logs/latest.log`
- [x] `README.md`, `PROGRESS.md`, `STATE.md` updated

## Final verification

- Unit tests: 72 suites / 784 tests passing (unit-tests repo, commit `088a6f2`)
- Integration API: 169 tests / 9 suites passing with coverage thresholds met
- Integration E2E: 72 tests / 5 specs passing
- Workspace one-command run: `node run-all-tests.mjs` (from workspace root) — see `test-logs/latest.log` and root README.

## Commands

From `integration-tests/`:

- API only: `npm run test:api` (or `node run-tests.cjs --api`)
- API + coverage: `npm run test:api:coverage` (or `node run-tests.cjs --api --coverage`)
- E2E only: `npm run test:e2e` (or `node run-tests.cjs --e2e`)
- Everything: `npm test` (or `node run-tests.cjs`) — prepares DB first, runs API + coverage + E2E
- Prepare DB only: `npm run prepare:db`

From workspace root:

- Everything (unit + API + coverage + E2E): `node run-all-tests.mjs` (or `npm test`)
- Subsets: `--unit`, `--api`, `--e2e`, `--api --e2e`, `--no-coverage`, `--skip-prepare`

## Resume notes

- If work is interrupted, run `git status` / `git log --oneline -5` in `integration-tests/`; every completed increment is committed.
- Check `STATE.md` for current state, gotchas and where artifacts/logs live.
- Backend/Frontend source untouched; app code is never patched to make tests pass.
- E2E specs run sequentially in one worker; re-running any spec or the whole suite re-seeds via `e2e/global-setup.ts`.
