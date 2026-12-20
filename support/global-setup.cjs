/* eslint-disable @typescript-eslint/no-require-imports -- Jest global setup. */
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { resolveProjectDirs, testDatabaseUrl } = require("../paths.cjs");

/**
 * Ensures the Prisma schema is applied to the dedicated test database and the
 * Prisma client has been generated. Idempotent and safe to run on every test
 * invocation.
 */
module.exports = async function globalSetup() {
  const { backendDir } = resolveProjectDirs();
  const env = {
    ...process.env,
    DATABASE_URL: testDatabaseUrl(),
    TEST_DATABASE_URL: testDatabaseUrl(),
  };

  const prismaCli = path.join(backendDir, "node_modules", "prisma", "build", "index.js");
  if (!fs.existsSync(prismaCli)) {
    throw new Error(
      `Prisma CLI not found at ${prismaCli}. Run "npm ci" in Backend-Rentino first.`,
    );
  }

  const clientDir = path.join(backendDir, "node_modules", ".prisma", "client");
  if (!fs.existsSync(clientDir)) {
    const generate = spawnSync(
      process.execPath,
      [prismaCli, "generate"],
      { cwd: backendDir, env, stdio: "inherit" },
    );
    if (generate.status !== 0) {
      throw new Error("prisma generate failed");
    }
  }

  const deploy = spawnSync(
    process.execPath,
    [prismaCli, "migrate", "deploy"],
    { cwd: backendDir, env, stdio: "pipe", encoding: "utf8" },
  );
  if (deploy.status !== 0) {
    process.stderr.write(deploy.stdout ?? "");
    process.stderr.write(deploy.stderr ?? "");
    throw new Error("prisma migrate deploy failed for the test database");
  }
};
