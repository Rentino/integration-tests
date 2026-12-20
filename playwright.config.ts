import { defineConfig } from "@playwright/test";

const paths = require("./paths.cjs") as {
  resolveProjectDirs: () => { backendDir: string; frontendDir: string };
  testDatabaseUrl: () => string;
};

const { backendDir, frontendDir } = paths.resolveProjectDirs();
const databaseUrl = paths.testDatabaseUrl();

export const BACKEND_PORT = 8000;
export const FRONTEND_PORT = 3000;
export const FRONTEND_URL = `http://localhost:${FRONTEND_PORT}`;
export const API_ORIGIN = `http://localhost:${BACKEND_PORT}`;

/**
 * Browser E2E configuration.
 *
 * - Boots the real NestJS backend against the dedicated `rentino_test`
 *   database and the real Next.js frontend in dev mode.
 * - globalSetup resets + reseeds `rentino_test` before any spec runs.
 * - A single worker keeps shared seeded state deterministic.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 120_000,
  expect: {
    timeout: 20_000,
  },
  globalSetup: "./e2e/global-setup.ts",
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
  ],
  use: {
    baseURL: FRONTEND_URL,
    channel: "chrome",
    headless: true,
    viewport: { width: 1440, height: 1000 },
    actionTimeout: 20_000,
    navigationTimeout: 90_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    locale: "fa-IR",
    timezoneId: "Asia/Tehran",
  },
  webServer: [
    {
      command: "npm run start",
      cwd: backendDir,
      url: `${API_ORIGIN}/health`,
      timeout: 240_000,
      reuseExistingServer: false,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        NODE_ENV: "test",
        PORT: String(BACKEND_PORT),
        DATABASE_URL: databaseUrl,
        TEST_DATABASE_URL: databaseUrl,
        JWT_ACCESS_SECRET: "e2e-access-secret",
        JWT_REFRESH_SECRET: "e2e-refresh-secret",
        JWT_ACCESS_TTL: "15m",
        JWT_REFRESH_TTL: "7d",
        CORS_ORIGINS: FRONTEND_URL,
        FRONTEND_URL,
        API_PUBLIC_URL: API_ORIGIN,
        SWAGGER_ENABLED: "false",
      },
    },
    {
      command: `npm run dev -- -p ${FRONTEND_PORT}`,
      cwd: frontendDir,
      // Probe a page that does not fetch revalidated home data: the readiness
      // probe runs before globalSetup reseeds the test database, and probing
      // "/" would otherwise cache stale home data for up to 60 seconds.
      url: `${FRONTEND_URL}/login`,
      timeout: 240_000,
      reuseExistingServer: false,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        NODE_ENV: "development",
        NEXT_PUBLIC_API_URL: `${API_ORIGIN}/api/v1`,
        NEXT_TELEMETRY_DISABLED: "1",
        PORT: String(FRONTEND_PORT),
      },
    },
  ],
});
