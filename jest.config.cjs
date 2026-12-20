/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS Jest config. */
const path = require("node:path");
const { resolveProjectDirs } = require("./paths.cjs");

const { backendDir, frontendDir } = resolveProjectDirs();
const rootDir = path.resolve(__dirname, "..");

const backendModules = path.join(backendDir, "node_modules");
const frontendModules = path.join(frontendDir, "node_modules");
const localModules = path.join(__dirname, "node_modules");

/**
 * API integration suites run against the real NestJS application and the
 * dedicated PostgreSQL test database. rootDir is the workspace root so that
 * `Backend-Rentino/src` files can be instrumented by Jest coverage.
 */
module.exports = {
  rootDir,
  roots: ["<rootDir>/integration-tests/api", "<rootDir>/integration-tests/support"],
  testMatch: ["<rootDir>/integration-tests/api/**/*.spec.ts"],
  testEnvironment: "node",
  maxWorkers: 1,
  testTimeout: 30000,
  moduleDirectories: ["node_modules", localModules, backendModules, frontendModules],
  transform: {
    "^.+\\.tsx?$": [
      require.resolve("ts-jest", { paths: [localModules] }),
      {
        tsconfig: path.join(__dirname, "tsconfig.json"),
        diagnostics: false,
      },
    ],
  },
  transformIgnorePatterns: ["/node_modules/"],
  setupFiles: [path.join(__dirname, "support", "setup-env.cjs")],
  globalSetup: path.join(__dirname, "support", "global-setup.cjs"),
  collectCoverageFrom: [
    "Backend-Rentino/src/**/*.ts",
    "!Backend-Rentino/src/**/*.spec.ts",
    "!Backend-Rentino/src/main.ts",
  ],
  coverageDirectory: path.join(__dirname, "coverage", "api"),
  coverageReporters: ["text-summary", "json-summary", "json", "lcov", "text"],
  coverageThreshold: {
    global: {
      statements: 95,
      lines: 94,
      functions: 90,
      branches: 70,
    },
  },
};
