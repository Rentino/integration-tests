import { expect, request, type APIRequestContext, type Page } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";

const paths = require("../paths.cjs") as {
  resolveProjectDirs: () => { backendDir: string; frontendDir: string };
};

export const API_BASE = "http://localhost:8000/api/v1";
export const DEMO_PASSWORD = "rentino1234";
export const TEST_PASSWORD = "RentinoTest1";

export const ACCOUNTS = {
  admin: "admin@rentino.ir",
  provider: "provider@rentino.ir",
  provider2: "provider2@rentino.ir",
  customer: "customer@rentino.ir",
  customer2: "customer2@rentino.ir",
} as const;

export const SEEDED_ORDERS = {
  paid: "aaaaaaaa-0001-4001-8001-000000000001",
  placed: "aaaaaaaa-0002-4002-8002-000000000002",
  confirmed: "aaaaaaaa-0003-4003-8003-000000000003",
} as const;

let counter = 0;

export function uniqueEmail(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now()}-${counter}@rentino.test`;
}

export function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix} ${Date.now().toString().slice(-6)}${counter}`;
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

// ---------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------

/** Fills the login form and waits for the role dashboard to load. */
export async function loginViaUi(
  page: Page,
  email: string,
  password: string,
  expectedRole?: "customer" | "provider" | "admin",
): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "ورود", exact: true }).click();
  await page.waitForURL(
    expectedRole
      ? new RegExp(`/dashboard/${expectedRole}`)
      : /\/dashboard\/(customer|provider|admin)/,
    { timeout: 30_000 },
  );
  await expect(page.getByRole("button", { name: "خروج" })).toBeVisible();
}

/**
 * Clicks the sidebar logout button. Depending on whether the dashboard guard
 * redirect or the shell's own push wins the race, the app lands either on the
 * home page or on /login?next=... — both mean the session is gone.
 */
export async function logoutViaUi(page: Page): Promise<void> {
  await page.getByRole("button", { name: "خروج" }).click();
  await page.waitForURL(
    (url) => url.pathname === "/" || url.pathname === "/login",
    { timeout: 30_000 },
  );
  await expect(page.getByRole("button", { name: "خروج" })).toHaveCount(0);
}

/** Waits until the auth context has hydrated a logged-in user. */
export async function waitForAuthedUi(page: Page): Promise<void> {
  await expect(page.getByRole("link", { name: "پنل کاربری" }).first()).toBeVisible();
}

/** Opens a dashboard page via the sidebar link and waits for its heading. */
export async function gotoSidebar(
  page: Page,
  linkName: string,
  heading: string | RegExp,
): Promise<void> {
  await page
    .locator("aside")
    .getByRole("link", { name: linkName, exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: heading }).first(),
  ).toBeVisible();
}

/** Asserts that a Sonner toast containing `text` is visible. */
export async function expectToast(page: Page, text: string): Promise<void> {
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: text }).first(),
  ).toBeVisible();
}

/** Radix Select helper: opens the trigger and clicks the option by text. */
export async function pickOption(
  page: Page,
  trigger: ReturnType<Page["locator"]>,
  optionText: string,
): Promise<void> {
  await trigger.click();
  await page.getByRole("option", { name: optionText, exact: true }).click();
}

// ---------------------------------------------------------------------------
// API helpers (Playwright request contexts share cookies like a browser)
// ---------------------------------------------------------------------------

export async function apiJson(
  ctx: APIRequestContext,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  data?: unknown,
  maxRedirects?: number,
) {
  const response = await ctx.fetch(
    url.startsWith("/") ? `${API_BASE}${url}` : url,
    {
      method,
      data,
      failOnStatusCode: false,
      maxRedirects,
    },
  );
  const text = await response.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { response, status: response.status(), body };
}

export async function apiLogin(
  email: string,
  password: string = DEMO_PASSWORD,
): Promise<APIRequestContext> {
  const ctx = await request.newContext({ baseURL: API_BASE });
  const { status, body } = await apiJson(ctx, "POST", "/auth/login", {
    email,
    password,
  });
  if (status !== 200) {
    await ctx.dispose();
    throw new Error(
      `API login failed for ${email}: ${status} ${JSON.stringify(body)}`,
    );
  }
  return ctx;
}

export interface NewApiUser {
  ctx: APIRequestContext;
  email: string;
  password: string;
  name: string;
  user: any;
}

export async function registerViaApi(
  prefix: string,
  role: "CUSTOMER" | "PROVIDER" = "CUSTOMER",
): Promise<NewApiUser> {
  const ctx = await request.newContext({ baseURL: API_BASE });
  const email = uniqueEmail(prefix);
  const name = uniqueName(prefix);
  const { status, body } = await apiJson(ctx, "POST", "/auth/register", {
    name,
    email,
    password: TEST_PASSWORD,
    role,
  });
  if (status !== 201) {
    await ctx.dispose();
    throw new Error(`API register failed: ${status} ${JSON.stringify(body)}`);
  }
  return { ctx, email, password: TEST_PASSWORD, name, user: body.data.user };
}

export async function listCategories(ctx: APIRequestContext): Promise<any[]> {
  const { status, body } = await apiJson(ctx, "GET", "/categories");
  if (status !== 200) {
    throw new Error(`GET /categories failed: ${status}`);
  }
  return body.data;
}

export interface ApiGearInput {
  name?: string;
  brand?: string;
  categorySlug?: string;
  description?: string;
  images?: string[];
  pricePerDay?: number;
  stock?: number;
  specifications?: Record<string, string>;
}

export async function createGearViaApi(
  providerCtx: APIRequestContext,
  input: ApiGearInput = {},
) {
  const categories = await listCategories(providerCtx);
  const category =
    categories.find((c) => c.slug === (input.categorySlug ?? "cameras")) ??
    categories[0];
  if (!category) {
    throw new Error("No categories available to create gear");
  }
  const name = input.name ?? uniqueName("کالای تست");
  const { status, body } = await apiJson(providerCtx, "POST", "/provider/gear", {
    name,
    brand: input.brand ?? "TestBrand",
    categoryId: category.id,
    description:
      input.description ?? "کالای ساخته‌شده برای تست یکپارچه مرورگر.",
    images: input.images ?? ["/images/cameras.svg"],
    pricePerDay: input.pricePerDay ?? 1_000_000,
    stock: input.stock ?? 1,
    specifications: input.specifications ?? {},
  });
  if (status !== 201) {
    throw new Error(
      `POST /provider/gear failed: ${status} ${JSON.stringify(body)}`,
    );
  }
  return body.data;
}

export async function createOrderViaApi(
  customerCtx: APIRequestContext,
  gearItemId: string,
  startOffset: number,
  endOffset: number,
  quantity = 1,
) {
  const { status, body } = await apiJson(customerCtx, "POST", "/rentals", {
    startDate: isoDay(startOffset),
    endDate: isoDay(endOffset),
    notes: "",
    items: [{ gearItemId, quantity }],
  });
  if (status !== 201) {
    throw new Error(`POST /rentals failed: ${status} ${JSON.stringify(body)}`);
  }
  return body.data;
}

export async function providerSetStatusViaApi(
  providerCtx: APIRequestContext,
  orderId: string,
  status: string,
) {
  const { status: code, body } = await apiJson(
    providerCtx,
    "PATCH",
    `/provider/orders/${orderId}`,
    { status },
  );
  if (code !== 200) {
    throw new Error(
      `PATCH /provider/orders/${orderId} failed: ${code} ${JSON.stringify(body)}`,
    );
  }
  return body.data;
}

export async function payOrderViaApi(
  customerCtx: APIRequestContext,
  orderId: string,
  complete = true,
) {
  const created = await apiJson(customerCtx, "POST", "/payments/create", {
    rentalOrderId: orderId,
    method: "ZARINPAL",
  });
  if (created.status !== 201 && created.status !== 200) {
    throw new Error(
      `POST /payments/create failed: ${created.status} ${JSON.stringify(created.body)}`,
    );
  }
  const paymentId = created.body.data.payment.id;
  const action = complete ? "complete" : "cancel";
  const done = await apiJson(
    customerCtx,
    "POST",
    `/payments/${paymentId}/${action}`,
    undefined,
    0,
  );
  if (done.status !== 303) {
    throw new Error(
      `POST /payments/${paymentId}/${action} failed: ${done.status} ${JSON.stringify(done.body)}`,
    );
  }
  return { payment: created.body.data.payment, paymentId };
}

/**
 * Removes an uploaded file created during a test so the backend repository
 * stays clean. Accepts the public `/uploads/...` URL returned by the API.
 */
export function removeUploadedFile(publicUrl: string): void {
  const marker = "/uploads/";
  const index = publicUrl.indexOf(marker);
  if (index < 0) return;
  const relative = publicUrl.slice(index + marker.length);
  const { backendDir } = paths.resolveProjectDirs();
  const target = path.resolve(backendDir, "uploads", relative);
  const uploadsRoot = path.resolve(backendDir, "uploads");
  if (!target.startsWith(uploadsRoot)) return;
  try {
    fs.unlinkSync(target);
  } catch {
    // already gone or never written
  }
}
