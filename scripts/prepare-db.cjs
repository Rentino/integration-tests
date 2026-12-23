#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS helper. */
/**
 * Prepares the dedicated PostgreSQL test database (`rentino_test`) used by the
 * integration suites.
 *
 * Steps (all idempotent):
 *   1. Make sure the PostgreSQL server is reachable. When Docker is available
 *      the bundled `rentino-postgres` container is started/awaited.
 *   2. Create the `rentino_test` database if it does not exist yet.
 *   3. Generate the Prisma client if it is missing and apply migrations.
 *
 * Usage: node scripts/prepare-db.cjs   (or `npm run prepare:db`)
 */
const { spawn, spawnSync } = require("node:child_process");
const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const { resolveProjectDirs, testDatabaseUrl } = require("../paths.cjs");

const CONTAINER = process.env.RENTINO_PG_CONTAINER || "rentino-postgres";
const { backendDir } = resolveProjectDirs();
const databaseUrl = testDatabaseUrl();
const parsed = new URL(databaseUrl);
const DB_HOST = parsed.hostname;
const DB_PORT = Number(parsed.port || "5432");
const DB_USER = decodeURIComponent(parsed.username);
const DB_PASSWORD = decodeURIComponent(parsed.password);
const DB_NAME = parsed.pathname.replace(/^\//, "");

function log(message) {
  process.stdout.write(`[prepare-db] ${message}\n`);
}

function run(command, args, options = {}) {
  return spawnSync(command, args, {
    encoding: "utf8",
    ...options,
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isDockerDaemonReady() {
  const result = run("docker", ["info", "--format", "{{.ServerVersion}}"]);
  return !result.error && result.status === 0;
}

function findDockerDesktop() {
  const candidates = [
    process.env.DOCKER_DESKTOP_EXE,
    process.env.LOCALAPPDATA &&
      path.join(
        process.env.LOCALAPPDATA,
        "Programs",
        "DockerDesktop",
        "Docker Desktop.exe",
      ),
    process.env.ProgramFiles &&
      path.join(process.env.ProgramFiles, "Docker", "Docker", "Docker Desktop.exe"),
    "C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe",
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // keep looking
    }
  }
  return null;
}

/**
 * Makes sure the Docker daemon is reachable. When Docker Desktop is installed
 * but not running (e.g. right after a reboot), it is launched and awaited.
 * Returns true when the daemon answers `docker info`.
 */
async function ensureDockerDaemon(timeoutMs = 180_000) {
  if (isDockerDaemonReady()) return true;

  const probe = run("docker", ["info"]);
  if (probe.error && probe.error.code === "ENOENT") {
    log("Docker CLI was not found on PATH; Docker Desktop cannot be started automatically.");
    return false;
  }

  const exe = findDockerDesktop();
  if (!exe) {
    log("Docker daemon is not running and the Docker Desktop executable was not found.");
    return false;
  }

  log(`Docker daemon is not running; starting Docker Desktop...`);
  try {
    const child = spawn(exe, [], { detached: true, stdio: "ignore" });
    child.unref();
  } catch (error) {
    log(`Failed to launch Docker Desktop: ${error && error.message ? error.message : error}`);
    return false;
  }

  const startedAt = Date.now();
  let lastNoticeAt = 0;
  for (;;) {
    if (isDockerDaemonReady()) {
      log(
        `Docker engine is ready (${Math.round((Date.now() - startedAt) / 1000)}s)`,
      );
      return true;
    }
    const elapsed = Date.now() - startedAt;
    if (elapsed >= timeoutMs) {
      log(
        `Timed out waiting for the Docker engine after ${Math.round(timeoutMs / 1000)}s.`,
      );
      return false;
    }
    if (elapsed - lastNoticeAt >= 15_000) {
      lastNoticeAt = elapsed;
      log("Waiting for Docker Desktop / engine to become ready...");
    }
    await sleep(2000);
  }
}

function tcpReachable(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

async function waitForTcp(host, port, timeoutMs = 60_000) {
  const started = Date.now();
  for (;;) {
    if (await tcpReachable(host, port)) return true;
    if (Date.now() - started > timeoutMs) return false;
    await sleep(1000);
  }
}

function dockerInspect() {
  const result = run("docker", [
    "inspect",
    "-f",
    "{{.State.Running}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}",
    CONTAINER,
  ]);
  if (result.error || result.status !== 0) return null;
  const [running, health] = `${result.stdout}`.trim().split("|");
  return { running: running === "true", health: health || "" };
}

/**
 * Ensures the `rentino-postgres` container exists, is running and reports
 * healthy. Recreates it from Backend-Rentino/docker-compose.yml when the
 * container was removed (the named volume keeps the data).
 */
async function ensureDockerContainer(timeoutMs = 90_000) {
  let info = dockerInspect();
  if (info === null) {
    const composeFile = path.join(backendDir, "docker-compose.yml");
    if (fs.existsSync(composeFile)) {
      log(`Container "${CONTAINER}" not found; creating it with docker compose...`);
      const up = run("docker", ["compose", "up", "-d", "postgres"], {
        cwd: backendDir,
      });
      if (up.status !== 0) {
        throw new Error(
          `Failed to create container "${CONTAINER}" with docker compose:\n${up.stderr || up.stdout || (up.error && up.error.message)}`,
        );
      }
      info = dockerInspect();
    }
    if (info === null) {
      throw new Error(
        `Docker container "${CONTAINER}" was not found and could not be created automatically.`,
      );
    }
  }

  if (!info.running) {
    log(`Starting Docker container "${CONTAINER}"...`);
    const started = run("docker", ["start", CONTAINER]);
    if (started.status !== 0) {
      throw new Error(
        `Failed to start container "${CONTAINER}":\n${started.stderr || started.stdout}`,
      );
    }
  }

  const deadline = Date.now() + timeoutMs;
  let lastState = "";
  for (;;) {
    const current = dockerInspect();
    if (current && current.running && (current.health === "" || current.health === "healthy")) {
      log(
        `Container "${CONTAINER}" is running and ${current.health || "has no healthcheck"}.`,
      );
      return;
    }
    if (current && current.health === "unhealthy") {
      throw new Error(`Docker container "${CONTAINER}" reports unhealthy.`);
    }
    const state = current
      ? `${current.running ? "running" : "stopped"}/${current.health || "n/a"}`
      : "unknown";
    if (state !== lastState) {
      log(`Waiting for container "${CONTAINER}" health (${state})...`);
      lastState = state;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `Timed out waiting for Docker container "${CONTAINER}" to become healthy.`,
      );
    }
    await sleep(1000);
  }
}

async function ensurePostgres() {
  if (await tcpReachable(DB_HOST, DB_PORT)) {
    log(`PostgreSQL reachable at ${DB_HOST}:${DB_PORT}`);
    return;
  }

  const daemonReady = await ensureDockerDaemon();
  if (!daemonReady) {
    throw new Error(
      `PostgreSQL is not reachable at ${DB_HOST}:${DB_PORT} and Docker Desktop/engine is not available.\n` +
        `Start Docker Desktop (or PostgreSQL directly) and re-run, or set TEST_DATABASE_URL to a running database.`,
    );
  }

  await ensureDockerContainer();

  log("Waiting for PostgreSQL to accept connections...");
  if (!(await waitForTcp(DB_HOST, DB_PORT, 90_000))) {
    throw new Error(`PostgreSQL did not become reachable at ${DB_HOST}:${DB_PORT} in time.`);
  }
  log(`PostgreSQL reachable at ${DB_HOST}:${DB_PORT}`);
}

function ensureTestDatabase() {
  const psqlInContainer = () => {
    const check = run("docker", [
      "exec",
      "-e",
      `PGPASSWORD=${DB_PASSWORD}`,
      CONTAINER,
      "psql",
      "-U",
      DB_USER,
      "-d",
      "postgres",
      "-tAc",
      `SELECT 1 FROM pg_database WHERE datname = '${DB_NAME}'`,
    ]);
    if (check.error || check.status !== 0) return { available: false, exists: false, output: check };
    const exists = `${check.stdout}`.trim() === "1";
    if (exists) return { available: true, exists: true };

    const create = run("docker", [
      "exec",
      "-e",
      `PGPASSWORD=${DB_PASSWORD}`,
      CONTAINER,
      "psql",
      "-U",
      DB_USER,
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      `CREATE DATABASE "${DB_NAME}" OWNER "${DB_USER}"`,
    ]);
    if (create.error || create.status !== 0) {
      return { available: true, exists: false, error: create };
    }
    return { available: true, exists: "created" };
  };

  const result = psqlInContainer();
  if (result.available) {
    if (result.exists === true) {
      log(`Database "${DB_NAME}" already exists`);
      return;
    }
    if (result.exists === "created") {
      log(`Created database "${DB_NAME}"`);
      return;
    }
    throw new Error(
      `Failed to create database "${DB_NAME}":\n${
        result.error ? result.error.stderr || result.error.stdout : result.output.stderr
      }`,
    );
  }

  // Fall back to a local psql binary when Docker is unavailable.
  const localCheck = run("psql", [
    "-h",
    DB_HOST,
    "-p",
    String(DB_PORT),
    "-U",
    DB_USER,
    "-d",
    "postgres",
    "-tAc",
    `SELECT 1 FROM pg_database WHERE datname = '${DB_NAME}'`,
  ], { env: { ...process.env, PGPASSWORD: DB_PASSWORD } });
  if (localCheck.error || localCheck.status !== 0) {
    log(
      `Could not check database "${DB_NAME}" with psql; assuming it already exists (Prisma will report otherwise).`,
    );
    return;
  }
  if (`${localCheck.stdout}`.trim() === "1") {
    log(`Database "${DB_NAME}" already exists`);
    return;
  }
  const create = run(
    "psql",
    [
      "-h",
      DB_HOST,
      "-p",
      String(DB_PORT),
      "-U",
      DB_USER,
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      `CREATE DATABASE "${DB_NAME}" OWNER "${DB_USER}"`,
    ],
    { env: { ...process.env, PGPASSWORD: DB_PASSWORD } },
  );
  if (create.status !== 0) {
    throw new Error(`Failed to create database "${DB_NAME}":\n${create.stderr || create.stdout}`);
  }
  log(`Created database "${DB_NAME}"`);
}

function ensurePrisma() {
  const env = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    TEST_DATABASE_URL: databaseUrl,
  };
  const prismaCli = path.join(backendDir, "node_modules", "prisma", "build", "index.js");
  if (!fs.existsSync(prismaCli)) {
    throw new Error(
      `Prisma CLI not found at ${prismaCli}. Run "npm ci" in Backend-Rentino first.`,
    );
  }

  const clientDir = path.join(backendDir, "node_modules", ".prisma", "client");
  if (!fs.existsSync(clientDir)) {
    log("Generating Prisma client...");
    const generate = run(process.execPath, [prismaCli, "generate"], {
      cwd: backendDir,
      env,
      stdio: "inherit",
    });
    if (generate.status !== 0) throw new Error("prisma generate failed");
  }

  log(`Applying Prisma migrations to "${DB_NAME}"...`);
  const deploy = run(process.execPath, [prismaCli, "migrate", "deploy"], {
    cwd: backendDir,
    env,
    stdio: "inherit",
  });
  if (deploy.status !== 0) throw new Error("prisma migrate deploy failed");
  log("Test database is ready");
}

async function prepareDatabase() {
  await ensurePostgres();
  ensureTestDatabase();
  ensurePrisma();
}

module.exports = {
  prepareDatabase,
  ensureDockerDaemon,
  ensureDockerContainer,
  ensurePostgres,
  ensureTestDatabase,
  ensurePrisma,
};

if (require.main === module) {
  prepareDatabase().catch((error) => {
    process.stderr.write(`[prepare-db] ${error && error.message ? error.message : error}\n`);
    process.exit(1);
  });
}
