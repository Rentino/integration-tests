/* eslint-disable @typescript-eslint/no-require-imports -- Jest setup file. */
/**
 * Environment evaluated before the Nest AppModule (and Prisma client) load.
 * API integration suites always target the dedicated test database.
 */
const { testDatabaseUrl } = require("../paths.cjs");

process.env.NODE_ENV = process.env.NODE_ENV ?? "test";
process.env.DATABASE_URL = testDatabaseUrl();
process.env.TEST_DATABASE_URL = testDatabaseUrl();
process.env.JWT_ACCESS_SECRET ??= "integration-test-access-secret";
process.env.JWT_REFRESH_SECRET ??= "integration-test-refresh-secret";
process.env.JWT_ACCESS_TTL ??= "15m";
process.env.JWT_REFRESH_TTL ??= "7d";
process.env.SWAGGER_ENABLED ??= "false";
process.env.FRONTEND_URL ??= "http://localhost:3000";
process.env.API_PUBLIC_URL ??= "http://localhost:8000";
process.env.CORS_ORIGINS ??= "http://localhost:3000";
process.env.PORT ??= "8000";
