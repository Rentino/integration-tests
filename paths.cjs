/* eslint-disable @typescript-eslint/no-require-imports -- Shared CommonJS path resolver. */
const fs = require("node:fs");
const path = require("node:path");

function findProjectDir(envName, folderNames, marker) {
  const candidates = [];
  if (process.env[envName]) candidates.push(path.resolve(process.env[envName]));
  const depths = ["..", "../..", "../../..", "../../../.."];
  for (const depth of depths) {
    for (const name of folderNames) {
      candidates.push(path.resolve(__dirname, depth, name));
      candidates.push(path.resolve(__dirname, depth, name, "Backend-Rentino"));
      candidates.push(path.resolve(__dirname, depth, name, "Frontend-Rentino"));
    }
  }
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, marker))) return candidate;
  }
  throw new Error(
    `Could not locate project directory for ${marker}. Set ${envName} to the repository root.`,
  );
}

function resolveProjectDirs() {
  return {
    backendDir: findProjectDir(
      "RENTINO_BACKEND_DIR",
      ["Backend-Rentino", "backend"],
      "src/app.module.ts",
    ),
    frontendDir: findProjectDir(
      "RENTINO_FRONTEND_DIR",
      ["Frontend-Rentino", "frontend"],
      "src/app/layout.tsx",
    ),
  };
}

function testDatabaseUrl() {
  return (
    process.env.TEST_DATABASE_URL ??
    "postgresql://rentino:rentino@localhost:5432/rentino_test?schema=public"
  );
}

module.exports = { resolveProjectDirs, testDatabaseUrl };
