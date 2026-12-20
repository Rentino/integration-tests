# Rentino integration tests — progress

## Status

- [x] Repository scaffold (Jest + Supertest + Playwright dependencies, git initialized)
- [x] Path resolver, test environment, Prisma global setup, Jest config (backend coverage enabled)
- [x] API helper / Nest bootstrap mirroring `main.ts` + DB reset + seed helpers
- [x] API suite: health & auth (26 tests)
- [x] API suite: catalog, categories, gear reads & reviews listing (21 tests)
- [x] API suite: provider & admin gear management (19 tests)
- [x] API suite: users / admin users / uploads (21 tests)
- [x] API suite: rentals, provider orders & admin rentals (27 tests)
- [x] API suite: payments (create/list/simulate/complete/cancel) (20 tests)
- [x] API suite: reviews creation & eligibility (15 tests)
- [x] API suite: blog public + admin CRUD (19 tests: 12 visible + 7 lifecycle)
- [x] API suite: dashboards (provider/admin) (7 tests)
- [x] API coverage review & threshold tuning — 169 tests, all pass; backend src coverage: statements 97.56%, branches 76.14%, functions 97.09%, lines 97.48%; thresholds enforced
- [ ] Playwright E2E: public pages
- [ ] Playwright E2E: auth flows
- [ ] Playwright E2E: customer flows (booking, payment, orders, reviews)
- [ ] Playwright E2E: provider flows (gear CRUD/availability/upload, orders, profile)
- [ ] Playwright E2E: admin flows (dashboard, users, rentals, categories, gear, blog)
- [ ] `run-tests.cjs` orchestrator (API / E2E / coverage / all)
- [ ] Playwright config + web server orchestration + DB reset/seed
- [ ] Workspace `run-all-tests.mjs`
- [ ] README / STATE documentation + final verification

## Commands

- API tests: `npx jest --config jest.config.cjs` (from `integration-tests/`)
- API coverage: `npx jest --config jest.config.cjs --coverage`
- Prepared DB: `rentino_test` on `localhost:5432` via Prisma `migrate deploy` in global setup.

## Resume notes

- Each suite resets its own database in `initSuite()`.
- Backend source untouched; suites import `Backend-Rentino/src/app.module`.
- Remaining backend services to read before writing suites: users, uploads, rentals, payments, reviews (create), blog, dashboard.
