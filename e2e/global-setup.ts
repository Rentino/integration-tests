import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";

const paths = require("../paths.cjs") as {
  resolveProjectDirs: () => { backendDir: string; frontendDir: string };
  testDatabaseUrl: () => string;
};

const TABLES =
  '"Payment", "RentalOrderItem", "RentalOrder", "Review", "GearItem", "BlogPost", "RefreshToken", "User", "Category"';

function runOrThrow(
  label: string,
  result: SpawnSyncReturns<string | Buffer>,
): void {
  if (result.status !== 0) {
    const out = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
    throw new Error(`${label} failed (exit ${result.status}):\n${out}`);
  }
}

/**
 * Playwright global setup: applies migrations to `rentino_test`, wipes every
 * table, then runs the idempotent demo seed so every full E2E run starts from
 * the same known baseline.
 */
export default async function globalSetup(): Promise<void> {
  const { backendDir, frontendDir } = paths.resolveProjectDirs();
  const databaseUrl = paths.testDatabaseUrl();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "test",
    DATABASE_URL: databaseUrl,
    TEST_DATABASE_URL: databaseUrl,
    JWT_ACCESS_SECRET: "e2e-access-secret",
    JWT_REFRESH_SECRET: "e2e-refresh-secret",
    JWT_ACCESS_TTL: "15m",
    JWT_REFRESH_TTL: "7d",
    CORS_ORIGINS: "http://localhost:3000",
    FRONTEND_URL: "http://localhost:3000",
    API_PUBLIC_URL: "http://localhost:8000",
    SWAGGER_ENABLED: "false",
  };

  const prismaCli = path.join(
    backendDir,
    "node_modules",
    "prisma",
    "build",
    "index.js",
  );
  const tsNodeBin = path.join(
    backendDir,
    "node_modules",
    "ts-node",
    "dist",
    "bin.js",
  );
  if (!fs.existsSync(prismaCli)) {
    throw new Error(
      `Prisma CLI not found at ${prismaCli}. Run "npm ci" in Backend-Rentino first.`,
    );
  }
  if (!fs.existsSync(tsNodeBin)) {
    throw new Error(
      `ts-node not found at ${tsNodeBin}. Run "npm ci" in Backend-Rentino first.`,
    );
  }

  const clientDir = path.join(backendDir, "node_modules", ".prisma", "client");
  if (!fs.existsSync(clientDir)) {
    runOrThrow(
      "prisma generate",
      spawnSync(process.execPath, [prismaCli, "generate"], {
        cwd: backendDir,
        env,
        encoding: "utf8",
      }),
    );
  }

  runOrThrow(
    "prisma migrate deploy",
    spawnSync(process.execPath, [prismaCli, "migrate", "deploy"], {
      cwd: backendDir,
      env,
      encoding: "utf8",
    }),
  );

  // Reset the schema without dropping it: TRUNCATE ... CASCADE is fast and
  // keeps migrations applied.
  process.env.DATABASE_URL = databaseUrl;
  const requireFromBackend = createRequire(path.join(backendDir, "package.json"));
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { PrismaClient } = requireFromBackend("@prisma/client");
  const prisma = new PrismaClient();
  try {
    await prisma.$executeRawUnsafe(
      `TRUNCATE TABLE ${TABLES} RESTART IDENTITY CASCADE`,
    );
  } finally {
    await prisma.$disconnect();
  }

  runOrThrow(
    "prisma seed",
    spawnSync(
      process.execPath,
      [
        tsNodeBin,
        "--transpile-only",
        "--compiler-options",
        '{"module":"CommonJS"}',
        "prisma/seed.ts",
      ],
      { cwd: backendDir, env, encoding: "utf8" },
    ),
  );

  // The Next.js dev server persists `fetch(..., { next: { revalidate } })`
  // results in `.next/dev/cache/fetch-cache`. The home and blog pages cache
  // API responses for 60 seconds, and the webServer readiness probe may run
  // before this setup reseeds the database, so drop the persisted fetch cache
  // to guarantee every spec observes the freshly seeded data.
  const fetchCacheDir = path.join(
    frontendDir,
    ".next",
    "dev",
    "cache",
    "fetch-cache",
  );
  try {
    fs.rmSync(fetchCacheDir, { recursive: true, force: true });
  } catch {
    // Best effort: tests still tolerate slightly stale cached home stats.
  }
}
