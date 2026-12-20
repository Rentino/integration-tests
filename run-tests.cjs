#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS runner. */
/**
 * Integration test orchestrator.
 *
 * Usage:
 *   node run-tests.cjs                 # full integration suite: API + coverage + E2E
 *   node run-tests.cjs --api           # API suites only (no coverage)
 *   node run-tests.cjs --api --coverage
 *   node run-tests.cjs --e2e           # Playwright browser E2E only
 *   node run-tests.cjs --skip-prepare  # do not touch PostgreSQL/migrations first
 *
 * Any other argument is forwarded to the underlying runner (Jest for API,
 * Playwright for E2E). When both suites run, arguments are forwarded to both.
 */
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = __dirname;
const args = process.argv.slice(2);

let runApi = false;
let runE2e = false;
let coverage = false;
let skipPrepare = false;
const forwarded = [];

for (const arg of args) {
  if (arg === "--api") runApi = true;
  else if (arg === "--e2e") runE2e = true;
  else if (arg === "--coverage") coverage = true;
  else if (arg === "--skip-prepare" || arg === "--no-prepare") skipPrepare = true;
  else forwarded.push(arg);
}

const explicitMode = runApi || runE2e;
if (!explicitMode) {
  // Default: run everything, with backend coverage enabled.
  runApi = true;
  runE2e = true;
  coverage = true;
}

function log(message) {
  process.stdout.write(`\n[integration-tests] ${message}\n`);
}

function ensureFile(file, hint) {
  if (!fs.existsSync(file)) {
    throw new Error(`Missing ${file}.\n${hint}`);
  }
}

function runStep(label, command, commandArgs, env) {
  log(`▶ ${label}`);
  const started = Date.now();
  const result = spawnSync(command, commandArgs, {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (result.error) {
    return { label, ok: false, seconds, detail: result.error.message };
  }
  const ok = result.status === 0;
  log(`${ok ? "✔" : "✘"} ${label} (${seconds}s)`);
  return { label, ok, seconds, detail: ok ? "" : `exit code ${result.status}` };
}

async function main() {
  if (!skipPrepare) {
    const { prepareDatabase } = require("./scripts/prepare-db.cjs");
    log("Preparing PostgreSQL test database...");
    await prepareDatabase();
  }

  const results = [];

  if (runApi) {
    const jestBin = path.join(root, "node_modules", "jest", "bin", "jest.js");
    ensureFile(
      jestBin,
      'Run "npm ci" in integration-tests first before executing API suites.',
    );
    const jestArgs = [
      jestBin,
      "--config",
      path.join(root, "jest.config.cjs"),
      "--runInBand",
      ...(coverage ? ["--coverage"] : []),
      ...forwarded,
    ];
    results.push(runStep("API integration suites (Jest + Supertest + PostgreSQL)", process.execPath, jestArgs));
  }

  if (runE2e) {
    const playwrightCli = path.join(root, "node_modules", "@playwright", "test", "cli.js");
    ensureFile(
      playwrightCli,
      'Run "npm ci" in integration-tests first before executing E2E suites.',
    );
    const pwArgs = [playwrightCli, "test", ...forwarded];
    results.push(runStep("Browser E2E suites (Playwright + real backend/frontend)", process.execPath, pwArgs));
  }

  log("Summary");
  for (const result of results) {
    process.stdout.write(
      `  ${result.ok ? "PASS" : "FAIL"}  ${result.label} — ${result.seconds}s${result.detail ? ` (${result.detail})` : ""}\n`,
    );
  }
  const failed = results.filter((result) => !result.ok);
  if (failed.length > 0) {
    process.stderr.write(`\n${failed.length} integration step(s) failed.\n`);
    process.exit(1);
  }
  log("All requested integration suites passed.");
}

main().catch((error) => {
  process.stderr.write(`\n[integration-tests] ${error && error.message ? error.message : error}\n`);
  process.exit(1);
});
