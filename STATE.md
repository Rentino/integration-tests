# Rentino integration tests — STATE

## Environment

- Workspace root: `D:\openCodeProjects\rentino5`
- Backend: `..\Backend-Rentino` (NestJS 11, Prisma, PostgreSQL)
- Frontend: `..\Frontend-Rentino` (Next.js 16.3 / React 19)
- Test DB: `postgresql://rentino:rentino@localhost:5432/rentino_test?schema=public`
- Docker container: `rentino-postgres` (postgres:17-alpine, port 5432)
- Browsers: system Chrome (`channel: "chrome"`) or Edge; do not download Playwright browsers.

## Done (committed or ready to commit)

- Scaffold, config, helpers: `paths.cjs`, `jest.config.cjs`, `tsconfig.json`, `support/setup-env.cjs`, `support/global-setup.cjs`
- `api/helpers.ts` — Nest app bootstrap matching `main.ts`, `resetDatabase`, auth/seed helpers.
- `api/health-auth.spec.ts` — 26 tests green.
- `api/catalog-categories.spec.ts` — 21 tests green.
- `api/gear-provider.spec.ts` — 19 tests green.
- Total API tests so far: 66 passing (3 suites).

## Next steps

1. Read backend `users/`, `uploads/`, `rentals/`, `payments/`, `reviews/`, `blog/`, `dashboard/` controllers/services and DTOs to capture exact messages/status codes.
2. Write remaining API suites:
   - `users-uploads.spec.ts`
   - `rentals-orders.spec.ts`
   - `payments.spec.ts`
   - `reviews.spec.ts`
   - `blog.spec.ts`
   - `dashboards.spec.ts`
3. Run full Jest with coverage; inspect uncovered lines in `Backend-Rentino/src` and add cases.
4. Build Playwright E2E config + specs; system Chrome via `channel: "chrome"`.
5. Create `run-tests.cjs` orchestrator and workspace `run-all-tests.mjs`.
6. Update README/PROGRESS/STATE; final verification; notify user.

## Known gotchas

- Backend create-gear response provider has only `{id,name,avatarUrl}` (no email); provider/admin list include email.
- `unavailableReason` updates only apply when `availability` is also present in provider update.
- Supertest requires `request(app.getHttpServer())`; the raw server has no `.get`.
- PowerShell may garble Persian output; parse Jest `--json --outputFile` if needed.
- Jest `rootDir` is workspace root; pass `--runTestsByPath integration-tests/api/...` or run from `integration-tests` with config `jest.config.cjs` and paths relative to config root? (In practice `npx jest --config jest.config.cjs --runTestsByPath api/x.spec.ts` worked.)
