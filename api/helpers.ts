import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { GearAvailability, PrismaClient, Role, UserStatus } from "@prisma/client";
import * as bcrypt from "bcryptjs";
import cookieParser from "cookie-parser";
import * as path from "node:path";
import request from "supertest";
import { AppModule } from "../../Backend-Rentino/src/app.module";
import { API_PREFIX } from "../../Backend-Rentino/src/common/constants";
import { validationExceptionFactory } from "../../Backend-Rentino/src/common/pipes/validation-exception.factory";
import { PrismaService } from "../../Backend-Rentino/src/prisma/prisma.service";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const express = require("express");

export const API = `/${API_PREFIX}`;
export const TEST_PASSWORD = "Password1";
export const ADMIN_EMAIL = "admin-integration@rentino.test";

export type Agent = ReturnType<typeof request.agent>;

export interface SuiteContext {
  app: INestApplication;
  prisma: PrismaService;
}

/** Boots the real Nest application with the same request pipeline as main.ts. */
export async function createTestApp(): Promise<SuiteContext> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix(API_PREFIX, { exclude: ["health"] });
  app.use(cookieParser());
  app.use("/uploads", express.static(path.join(process.cwd(), "uploads")));
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
      transformOptions: { enableImplicitConversion: false },
      exceptionFactory: validationExceptionFactory,
    }),
  );
  await app.init();

  return { app, prisma: app.get(PrismaService) };
}

/** Empties every table in FK-safe order without dropping the schema. */
export async function resetDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "Payment", "RentalOrderItem", "RentalOrder", "Review", "GearItem", "BlogPost", "RefreshToken", "User", "Category" RESTART IDENTITY CASCADE',
  );
}

export async function initSuite(): Promise<SuiteContext> {
  const ctx = await createTestApp();
  await resetDatabase(ctx.prisma);
  return ctx;
}

export function agentFor(app: INestApplication): Agent {
  return request.agent(app.getHttpServer());
}

export async function hashPassword(password = TEST_PASSWORD): Promise<string> {
  return bcrypt.hash(password, 4);
}

export async function createAdmin(
  prisma: PrismaClient,
  email = ADMIN_EMAIL,
  name = "مدیر یکپارچه",
) {
  return prisma.user.create({
    data: {
      name,
      email,
      passwordHash: await hashPassword(),
      role: Role.ADMIN,
    },
  });
}

export async function registerViaApi(
  app: INestApplication,
  input: { name: string; email: string; password?: string; role?: Role },
): Promise<{ agent: Agent; user: any; response: request.Response }> {
  const agent = agentFor(app);
  const response = await agent.post(`${API}/auth/register`).send({
    name: input.name,
    email: input.email,
    password: input.password ?? TEST_PASSWORD,
    role: input.role ?? Role.CUSTOMER,
  });
  return { agent, user: response.body?.data?.user, response };
}

export async function loginViaApi(
  app: INestApplication,
  email: string,
  password = TEST_PASSWORD,
): Promise<{ agent: Agent; response: request.Response }> {
  const agent = agentFor(app);
  const response = await agent
    .post(`${API}/auth/login`)
    .send({ email, password });
  return { agent, response };
}

export function cookieFrom(
  response: request.Response,
  name: string,
): string | undefined {
  const header = response.headers["set-cookie"];
  const list: string[] = Array.isArray(header) ? header : header ? [header] : [];
  const match = list.find((cookie) => cookie.startsWith(`${name}=`));
  return match?.split(";")[0];
}

export function rawSetCookie(
  response: request.Response,
  name: string,
): string | undefined {
  const header = response.headers["set-cookie"];
  const list: string[] = Array.isArray(header) ? header : header ? [header] : [];
  return list.find((cookie) => cookie.startsWith(`${name}=`));
}

/** UTC calendar date `offset` days from today as `YYYY-MM-DD`. */
export function isoDay(offset: number): string {
  const now = new Date();
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + offset,
    ),
  )
    .toISOString()
    .slice(0, 10);
}

export async function createCategory(
  prisma: PrismaClient,
  overrides: { slug?: string; name?: string; icon?: string | null } = {},
) {
  const slug = overrides.slug ?? "cameras";
  return prisma.category.create({
    data: {
      name: overrides.name ?? "دوربین",
      slug,
      icon: overrides.icon === undefined ? slug : overrides.icon,
      description: `دسته ${slug}`,
    },
  });
}

export interface GearSeed {
  providerId: string;
  categoryId: string;
  name?: string;
  slug?: string;
  description?: string;
  brand?: string | null;
  images?: string[];
  pricePerDay?: number;
  stock?: number;
  availableStock?: number;
  specifications?: Record<string, string>;
  availability?: GearAvailability;
  unavailableReason?: string | null;
  isActive?: boolean;
  createdAt?: Date;
}

let slugCounter = 0;

export async function createGear(prisma: PrismaClient, seed: GearSeed) {
  slugCounter += 1;
  const stock = seed.stock ?? 1;
  const name = seed.name ?? `کالای تست ${slugCounter}`;
  return prisma.gearItem.create({
    data: {
      providerId: seed.providerId,
      categoryId: seed.categoryId,
      name,
      slug: seed.slug ?? `gear-test-${slugCounter}-${Date.now()}`,
      description: seed.description ?? "توضیحات کافی برای کالای تست یکپارچه.",
      brand: seed.brand === undefined ? "TestBrand" : seed.brand,
      images: seed.images ?? ["/images/cameras.svg"],
      pricePerDay: seed.pricePerDay ?? 1_000_000,
      stock,
      availableStock: seed.availableStock ?? stock,
      specifications: seed.specifications ?? {},
      availability: seed.availability ?? GearAvailability.AVAILABLE,
      unavailableReason: seed.unavailableReason ?? null,
      isActive: seed.isActive ?? true,
      ...(seed.createdAt ? { createdAt: seed.createdAt } : {}),
    },
  });
}

export async function setUserStatus(
  prisma: PrismaClient,
  userId: string,
  status: UserStatus,
) {
  return prisma.user.update({ where: { id: userId }, data: { status } });
}

/** Expects the standard success envelope and returns it. */
export function expectEnvelope(response: request.Response, status = 200) {
  if (response.status !== status) {
    throw new Error(
      `Expected HTTP ${status} but got ${response.status}: ${JSON.stringify(response.body)}`,
    );
  }
  expect(response.body.success).toBe(true);
  expect(typeof response.body.message).toBe("string");
  return response.body;
}

/** Expects the standard error envelope `{ success: false, message }`. */
export function expectError(response: request.Response, status: number) {
  if (response.status !== status) {
    throw new Error(
      `Expected HTTP ${status} but got ${response.status}: ${JSON.stringify(response.body)}`,
    );
  }
  expect(response.body.success).toBe(false);
  expect(typeof response.body.message).toBe("string");
  return response.body;
}
