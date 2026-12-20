import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import {
  ACCOUNTS,
  API_BASE,
  DEMO_PASSWORD,
  TEST_PASSWORD,
  apiJson,
  createGearViaApi,
  createOrderViaApi,
  expectToast,
  gotoSidebar,
  isoDay,
  loginViaUi,
  payOrderViaApi,
  providerSetStatusViaApi,
  registerViaApi,
} from "./helpers";

type OrderStatus =
  | "PLACED"
  | "CONFIRMED"
  | "PAID"
  | "PICKED_UP"
  | "RETURNED";

interface FreshUser {
  ctx: APIRequestContext;
  email: string;
  password: string;
  name: string;
  user: any;
}

interface Fixture {
  provider: FreshUser;
  customer: FreshUser;
  gear: any;
  order: any;
}

const openContexts: APIRequestContext[] = [];

test.afterEach(async () => {
  await Promise.all(
    openContexts.splice(0).map((ctx) => ctx.dispose().catch(() => undefined)),
  );
});

async function freshUser(
  prefix: string,
  role: "CUSTOMER" | "PROVIDER",
): Promise<FreshUser> {
  const user = await registerViaApi(prefix, role);
  openContexts.push(user.ctx);
  return user;
}

/**
 * Creates an isolated provider + customer + gear + order and advances the
 * order (through the real API) to the requested lifecycle status.
 */
async function createOrderFixture(
  status: OrderStatus,
  options: {
    gearName?: string;
    pricePerDay?: number;
    startOffset?: number;
    endOffset?: number;
  } = {},
): Promise<Fixture> {
  const provider = await freshUser("cust-flow-prov", "PROVIDER");
  const customer = await freshUser("cust-flow-cust", "CUSTOMER");
  const gear = await createGearViaApi(provider.ctx, {
    name: options.gearName,
    categorySlug: "cameras",
    pricePerDay: options.pricePerDay ?? 1_500_000,
    stock: 2,
  });
  const order = await createOrderViaApi(
    customer.ctx,
    gear.id,
    options.startOffset ?? 200,
    options.endOffset ?? 203,
  );

  const advanceTo = async (target: OrderStatus) => {
    if (order.status === target) return;
    await providerSetStatusViaApi(provider.ctx, order.id, "CONFIRMED");
    if (target === "CONFIRMED") return;
    await payOrderViaApi(customer.ctx, order.id, true);
    if (target === "PAID") return;
    await providerSetStatusViaApi(provider.ctx, order.id, "PICKED_UP");
    if (target === "PICKED_UP") return;
    const returned = await apiJson(
      customer.ctx,
      "PATCH",
      `/rentals/${order.id}/return`,
    );
    if (returned.status !== 200) {
      throw new Error(
        `PATCH /rentals/${order.id}/return failed: ${returned.status} ${JSON.stringify(returned.body)}`,
      );
    }
  };

  await advanceTo(status);
  return { provider, customer, gear, order };
}

function orderRow(page: Page, orderId: string) {
  return page.locator("tbody tr").filter({ hasText: orderId });
}

test.describe("Customer dashboard & rental flows (browser E2E)", () => {
  test.describe("Booking and cancelling", () => {
    test("a logged-in customer books gear from the detail page, sees it on the dashboard and cancels it", async ({
      page,
    }) => {
      const customer = await freshUser("cust-book", "CUSTOMER");
      await loginViaUi(page, customer.email, TEST_PASSWORD, "customer");

      // Fujifilm X-T4 is seeded with stock 2 and no active reservations.
      const gearLookup = await apiJson(
        customer.ctx,
        "GET",
        "/gear/fujifilm-xt4",
      );
      expect(gearLookup.status).toBe(200);
      const gearId = gearLookup.body.data.id as string;

      await page.goto("/gear/fujifilm-xt4");
      await expect(
        page.getByRole("heading", { name: "دوربین فوجی‌فیلم X-T4", level: 1 }),
      ).toBeVisible();

      const rentButton = page.getByRole("button", { name: "رزرو کنید" });
      await expect(rentButton).toBeDisabled();

      // 2 days × 4,200,000 Rial = 840,000 Toman.
      await page.locator("#start").fill(isoDay(140));
      await page.locator("#end").fill(isoDay(142));
      await expect(page.getByText("جمع کل")).toBeVisible();
      await expect(page.getByText("۸۴۰٬۰۰۰ تومان").first()).toBeVisible();
      await expect(rentButton).toBeEnabled();

      await rentButton.click();

      // Landed on the customer dashboard after a successful booking.
      await page.waitForURL(/\/dashboard\/customer$/, { timeout: 30_000 });
      await expect(
        page.getByRole("heading", { name: "خوش آمدید" }),
      ).toBeVisible();

      const rentals = await apiJson(customer.ctx, "GET", "/rentals");
      expect(rentals.status).toBe(200);
      const orders: any[] = rentals.body.data;
      const created = orders.find((o) =>
        (o.items ?? []).some((item: any) => item.gearItemId === gearId),
      );
      expect(created).toBeTruthy();
      expect(created.status).toBe("PLACED");
      expect(Number(created.totalAmount)).toBe(8_400_000);

      // The new order shows on the dashboard rental history table.
      const dashboardRow = page
        .locator("tbody tr")
        .filter({ hasText: "دوربین فوجی‌فیلم X-T4" })
        .first();
      await expect(dashboardRow).toBeVisible();
      await expect(
        dashboardRow.getByText("ثبت‌شده", { exact: true }),
      ).toBeVisible();

      // Orders page: the PLACED order can be cancelled by the customer.
      await gotoSidebar(page, "اجاره‌های من", "اجاره‌های من");
      const row = orderRow(page, created.id);
      await expect(row).toBeVisible();
      await expect(
        row.getByText("دوربین فوجی‌فیلم X-T4", { exact: true }),
      ).toBeVisible();
      await expect(
        row.getByText("ثبت‌شده", { exact: true }),
      ).toBeVisible();

      await row.getByRole("button", { name: "لغو سفارش" }).click();
      await expectToast(page, "سفارش لغو شد.");
      await expect(row.getByText("لغو شده", { exact: true })).toBeVisible();
      await expect(
        row.getByRole("button", { name: "لغو سفارش" }),
      ).toHaveCount(0);

      // Backend agrees the order is cancelled.
      const after = await apiJson(customer.ctx, "GET", "/rentals");
      const cancelled = (after.body.data as any[]).find(
        (o) => o.id === created.id,
      );
      expect(cancelled.status).toBe("CANCELLED");
    });

    test("a confirmed order offers pay and cancel actions; cancelling a confirmed order succeeds", async ({
      page,
    }) => {
      const { customer, order } = await createOrderFixture("CONFIRMED");
      await loginViaUi(page, customer.email, TEST_PASSWORD, "customer");

      // Dashboard shows the "پرداخت کن" link for a CONFIRMED order.
      await expect(
        page.getByRole("heading", { name: "خوش آمدید" }),
      ).toBeVisible();
      const payLink = page
        .locator(`a[href="/dashboard/customer/orders/${order.id}/pay"]`)
        .first();
      await expect(payLink).toBeVisible();
      await expect(payLink).toContainText("پرداخت کن");

      await gotoSidebar(page, "اجاره‌های من", "اجاره‌های من");
      const row = orderRow(page, order.id);
      await expect(row).toBeVisible();
      await expect(
        row.getByText("تأیید شده", { exact: true }),
      ).toBeVisible();
      await expect(
        row.getByRole("link", { name: "پرداخت کن" }),
      ).toBeVisible();

      await row.getByRole("button", { name: "لغو", exact: true }).click();
      await expectToast(page, "سفارش لغو شد.");
      await expect(row.getByText("لغو شده", { exact: true })).toBeVisible();
      await expect(
        row.getByRole("link", { name: "پرداخت کن" }),
      ).toHaveCount(0);

      const after = await apiJson(customer.ctx, "GET", "/rentals");
      const cancelled = (after.body.data as any[]).find(
        (o) => o.id === order.id,
      );
      expect(cancelled.status).toBe("CANCELLED");
    });

    test("booking a booked-out seeded gear is blocked with an unavailable state", async ({
      page,
    }) => {
      const customer = await freshUser("cust-unavail", "CUSTOMER");
      await loginViaUi(page, customer.email, TEST_PASSWORD, "customer");

      // Nikon Z6 II (stock 1) is held by a seeded CONFIRMED order.
      await page.goto("/gear/nikon-z6-ii");
      await expect(
        page.getByRole("heading", { name: "دوربین نیکون Z6 II", level: 1 }),
      ).toBeVisible();
      await expect(
        page.getByText("در حال حاضر ناموجود", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "ناموجود", exact: true }),
      ).toBeDisabled();
      await expect(
        page.getByRole("button", { name: "رزرو کنید" }),
      ).toHaveCount(0);
    });
  });

  test.describe("Payments", () => {
    test("completes a CONFIRMED order payment through the simulated gateway", async ({
      page,
    }) => {
      const { customer, gear, order } = await createOrderFixture("CONFIRMED", {
        pricePerDay: 1_500_000,
      });
      await loginViaUi(page, customer.email, TEST_PASSWORD, "customer");

      await gotoSidebar(page, "اجاره‌های من", "اجاره‌های من");
      const row = orderRow(page, order.id);
      await expect(row).toBeVisible();
      await row.getByRole("link", { name: "پرداخت کن" }).click();

      await page.waitForURL(
        new RegExp(`/dashboard/customer/orders/${order.id}/pay$`),
        { timeout: 30_000 },
      );
      await expect(
        page.getByText("تکمیل پرداخت", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText(gear.name, { exact: true }).first(),
      ).toBeVisible();

      // 3 days × 1,500,000 Rial = 450,000 Toman.
      const payButton = page.getByRole("button", {
        name: /^پرداخت .*تومان$/,
      });
      await expect(payButton).toBeDisabled();
      await expect(
        page.getByText("برای ادامه، روش پرداخت را انتخاب کنید."),
      ).toBeVisible();

      await page
        .getByRole("button", { name: /پرداخت با زرین‌پال/ })
        .click();
      await expect(payButton).toBeEnabled();
      await expect(payButton).toContainText("۴۵۰٬۰۰۰");
      await expect(
        page.getByText("برای ادامه، روش پرداخت را انتخاب کنید."),
      ).toHaveCount(0);

      await payButton.click();

      // Redirected to the backend-served mock gateway page.
      await page.waitForURL(
        /localhost:8000\/api\/v1\/payments\/simulate\//,
        { timeout: 45_000 },
      );
      await expect(
        page.getByRole("heading", { name: "درگاه پرداخت آزمایشی" }),
      ).toBeVisible();
      await expect(
        page.getByText("محیط آزمایشی — بدون پرداخت واقعی"),
      ).toBeVisible();
      await expect(page.getByText(order.id, { exact: true })).toBeVisible();
      await expect(
        page.getByText("۴۵۰٬۰۰۰ تومان", { exact: true }),
      ).toBeVisible();

      await page
        .getByRole("button", { name: "پرداخت موفق (آزمایشی)" })
        .click();

      // Gateway completes the payment and redirects back to the frontend.
      await page.waitForURL(
        new RegExp(`/payment/success\\?order=${order.id}`),
        { timeout: 45_000 },
      );
      await expect(
        page.getByRole("heading", { name: "پرداخت موفق", level: 1 }),
      ).toBeVisible();
      await expect(page.getByText(/تأیید شد/)).toBeVisible();

      await page.getByRole("link", { name: "رفتن به پنل کاربری" }).click();
      await page.waitForURL(/\/dashboard\/customer$/, { timeout: 30_000 });
      await expect(
        page.getByRole("heading", { name: "خوش آمدید" }),
      ).toBeVisible();

      // Order is now PAID on the orders page.
      await gotoSidebar(page, "اجاره‌های من", "اجاره‌های من");
      const paidRow = orderRow(page, order.id);
      await expect(
        paidRow.getByText("پرداخت شده", { exact: true }),
      ).toBeVisible();
      await expect(
        paidRow.getByRole("link", { name: "پرداخت کن" }),
      ).toHaveCount(0);

      // Payments history lists the completed payment.
      await gotoSidebar(page, "پرداخت‌ها", "تاریخچه پرداخت‌ها");
      const paymentRow = page
        .locator("tbody tr")
        .filter({ hasText: "پرداخت موفق" });
      await expect(paymentRow).toHaveCount(1);
      await expect(paymentRow).toContainText("SIMULATED");
      await expect(paymentRow).toContainText("۴۵۰٬۰۰۰");
      await expect(
        page.getByText("۱ پرداخت", { exact: true }),
      ).toBeVisible();
    });

    test("cancelling at the simulated gateway keeps the order confirmed and logs a failed payment", async ({
      page,
    }) => {
      const { customer, order } = await createOrderFixture("CONFIRMED");
      await loginViaUi(page, customer.email, TEST_PASSWORD, "customer");

      await gotoSidebar(page, "اجاره‌های من", "اجاره‌های من");
      const row = orderRow(page, order.id);
      await row.getByRole("link", { name: "پرداخت کن" }).click();
      await page.waitForURL(
        new RegExp(`/dashboard/customer/orders/${order.id}/pay$`),
        { timeout: 30_000 },
      );

      await page
        .getByRole("button", { name: /پرداخت با زرین‌پال/ })
        .click();
      await page
        .getByRole("button", { name: /^پرداخت .*تومان$/ })
        .click();
      await page.waitForURL(
        /localhost:8000\/api\/v1\/payments\/simulate\//,
        { timeout: 45_000 },
      );
      await expect(
        page.getByRole("heading", { name: "درگاه پرداخت آزمایشی" }),
      ).toBeVisible();

      await page.getByRole("button", { name: "انصراف از پرداخت" }).click();
      await page.waitForURL(
        new RegExp(`/payment/cancel\\?order=${order.id}`),
        { timeout: 45_000 },
      );
      await expect(
        page.getByRole("heading", { name: "پرداخت لغو شد", level: 1 }),
      ).toBeVisible();

      await page.getByRole("link", { name: "بازگشت به اجاره‌های من" }).click();
      await page.waitForURL(/\/dashboard\/customer\/orders$/, {
        timeout: 30_000,
      });
      await expect(
        page.getByRole("heading", { name: "اجاره‌های من" }),
      ).toBeVisible();

      // The order is still CONFIRMED and can be paid again.
      const confirmedRow = orderRow(page, order.id);
      await expect(
        confirmedRow.getByText("تأیید شده", { exact: true }),
      ).toBeVisible();
      await expect(
        confirmedRow.getByRole("link", { name: "پرداخت کن" }),
      ).toBeVisible();

      // The aborted attempt is recorded as a failed payment.
      await gotoSidebar(page, "پرداخت‌ها", "تاریخچه پرداخت‌ها");
      const failedRow = page
        .locator("tbody tr")
        .filter({ hasText: "پرداخت ناموفق" });
      await expect(failedRow).toHaveCount(1);
      await expect(failedRow).toContainText("SIMULATED");
    });

    test("an unknown order id on the pay page renders the 404 page", async ({
      page,
    }) => {
      const customer = await freshUser("cust-pay404", "CUSTOMER");
      await loginViaUi(page, customer.email, TEST_PASSWORD, "customer");

      await page.goto(
        "/dashboard/customer/orders/00000000-0000-4000-8000-000000000000/pay",
      );
      await expect(
        page.getByRole("heading", { name: "صفحه پیدا نشد" }),
      ).toBeVisible();
      await expect(page.getByText("خطای ۴۰۴")).toBeVisible();
    });

    test("a fresh customer sees empty payment and rental states until booking", async ({
      page,
    }) => {
      const customer = await freshUser("cust-empty", "CUSTOMER");
      await loginViaUi(page, customer.email, TEST_PASSWORD, "customer");

      await expect(
        page.getByRole("heading", { name: "خوش آمدید" }),
      ).toBeVisible();
      await expect(
        page.getByText("هنوز اجاره‌ای با این وضعیت ثبت نشده است."),
      ).toBeVisible();

      await gotoSidebar(page, "اجاره‌های من", "اجاره‌های من");
      await expect(
        page.getByText("هنوز سفارش اجاره‌ای ندارید."),
      ).toBeVisible();
      await expect(
        page.locator("tbody").getByRole("link", { name: "جستجوی کالا" }),
      ).toBeVisible();

      await gotoSidebar(page, "پرداخت‌ها", "تاریخچه پرداخت‌ها");
      await expect(page.getByText("هنوز پرداختی ندارید")).toBeVisible();
    });
  });

  test.describe("Order lifecycle and reviews", () => {
    test("customer confirms a return from the orders page and submits a review", async ({
      page,
    }) => {
      const { customer, gear, order } = await createOrderFixture("PICKED_UP");
      await loginViaUi(page, customer.email, TEST_PASSWORD, "customer");

      await gotoSidebar(page, "اجاره‌های من", "اجاره‌های من");
      const row = orderRow(page, order.id);
      await expect(row).toBeVisible();
      await expect(
        row.getByText("تحویل گرفته‌شده", { exact: true }),
      ).toBeVisible();

      // Customer confirms the return.
      await row.getByRole("button", { name: "تأیید بازگشت" }).click();
      await expectToast(page, "بازگشت کالا تأیید شد.");
      await expect(
        row.getByText("بازگردانده‌شده", { exact: true }),
      ).toBeVisible();

      const reviewButton = row.getByRole("button", {
        name: "ثبت نظر",
        exact: true,
      });
      await expect(reviewButton).toBeEnabled();

      // Open the review dialog.
      await reviewButton.click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByRole("heading", { name: "ثبت نظر" }),
      ).toBeVisible();

      const submitButton = dialog.getByRole("button", {
        name: "ثبت نظر",
        exact: true,
      });
      await expect(submitButton).toBeDisabled();

      // A too-short comment keeps submit disabled.
      const commentBox = dialog.getByPlaceholder(
        "کالا و تجربه اجاره چطور بود؟",
      );
      await commentBox.fill("بد");
      await expect(submitButton).toBeDisabled();

      // Pick 4 stars and write a real comment.
      await dialog.getByRole("button", { name: "۴ ستاره" }).click();
      const comment = `تجربه اجاره عالی بود ${Date.now()}`;
      await commentBox.fill(comment);
      await expect(submitButton).toBeEnabled();
      await submitButton.click();

      await expectToast(page, "نظر شما ثبت شد.");
      await expect(dialog).toBeHidden();
      await expect(
        row.getByRole("button", { name: "نظر ثبت شد" }),
      ).toBeDisabled();

      // The review is visible on the public gear page and via the API.
      await page.goto(`/gear/${gear.slug}`);
      await expect(
        page.getByRole("heading", { name: gear.name, level: 1 }),
      ).toBeVisible();
      const main = page.locator("main");
      await expect(main.getByText(comment, { exact: true })).toBeVisible();
      await expect(
        main.getByText(customer.name, { exact: true }).first(),
      ).toBeVisible();

      const detail = await apiJson(customer.ctx, "GET", `/gear/${gear.slug}`);
      expect(detail.status).toBe(200);
      const review = (detail.body.data.reviews as any[]).find(
        (r) => r.comment === comment,
      );
      expect(review).toBeTruthy();
      expect(review.rating).toBe(4);
    });
  });

  test.describe("Seeded customer dashboard", () => {
    test("shows seeded orders, stat cards, status tabs and payment history", async ({
      page,
    }) => {
      await loginViaUi(page, ACCOUNTS.customer, DEMO_PASSWORD, "customer");

      await expect(
        page.getByRole("heading", { name: "خوش آمدید" }),
      ).toBeVisible();

      // Stat cards.
      for (const label of [
        "اجاره‌های فعال",
        "مجموع پرداختی",
        "تحویل بعدی",
        "نظرهای باقی‌مانده",
      ]) {
        await expect(page.getByText(label, { exact: true })).toBeVisible();
      }

      await expect(
        page.getByText("تاریخچه سفارش‌های اجاره", { exact: true }),
      ).toBeVisible();

      // Seeded orders: PAID playstation and PLACED canon.
      const playstationRow = page
        .locator("tbody tr")
        .filter({ hasText: "پلی‌استیشن ۵ (نسخه دیسک‌خور)" })
        .first();
      const canonRow = page
        .locator("tbody tr")
        .filter({ hasText: "دوربین کانن EOS R6" })
        .first();
      await expect(playstationRow).toBeVisible();
      await expect(
        playstationRow.getByText("پرداخت شده", { exact: true }),
      ).toBeVisible();
      await expect(canonRow).toBeVisible();
      await expect(
        canonRow.getByText("ثبت‌شده", { exact: true }),
      ).toBeVisible();

      // Status tabs filter the rental history table.
      for (const tab of [
        "همه",
        "ثبت‌شده",
        "تأیید شده",
        "پرداخت شده",
        "تحویل گرفته‌شده",
        "بازگردانده‌شده",
      ]) {
        await expect(
          page.getByRole("tab", { name: tab, exact: true }),
        ).toBeVisible();
      }

      await page.getByRole("tab", { name: "ثبت‌شده", exact: true }).click();
      await expect(canonRow).toBeVisible();
      await expect(playstationRow).toHaveCount(0);

      await page.getByRole("tab", { name: "پرداخت شده", exact: true }).click();
      await expect(playstationRow).toBeVisible();
      await expect(canonRow).toHaveCount(0);

      await page
        .getByRole("tab", { name: "تحویل گرفته‌شده", exact: true })
        .click();
      await expect(
        page.getByText("هنوز اجاره‌ای با این وضعیت ثبت نشده است."),
      ).toBeVisible();

      await page.getByRole("tab", { name: "همه", exact: true }).click();
      await expect(playstationRow).toBeVisible();
      await expect(canonRow).toBeVisible();

      // Dedicated payments page lists the seeded payments (one completed for
      // the playstation order, one pending for the placed canon order).
      await gotoSidebar(page, "پرداخت‌ها", "تاریخچه پرداخت‌ها");
      const completedRow = page
        .locator("tbody tr")
        .filter({ hasText: "پرداخت موفق" });
      await expect(completedRow).toHaveCount(1);
      await expect(completedRow).toContainText("SIMULATED");
      await expect(completedRow).toContainText("SIM-SEED-1");
      // 3 days × 4,000,000 Rial = 1,200,000 Toman.
      await expect(completedRow).toContainText("۱٬۲۰۰٬۰۰۰");

      const pendingRow = page
        .locator("tbody tr")
        .filter({ hasText: "در انتظار پرداخت" });
      await expect(pendingRow).toHaveCount(1);
      await expect(pendingRow).toContainText("SIM-SEED-2");
      // 2 days × 7,000,000 Rial = 1,400,000 Toman.
      await expect(pendingRow).toContainText("۱٬۴۰۰٬۰۰۰");

      await expect(
        page.getByRole("heading", { name: "۲ پرداخت" }),
      ).toBeVisible();
    });
  });

  test.describe("Profile", () => {
    test("shows the profile form, validates input and persists a name change", async ({
      page,
    }) => {
      const customer = await freshUser("cust-profile", "CUSTOMER");
      const newName = `پروفایل ${Date.now().toString().slice(-6)}`;
      await loginViaUi(page, customer.email, TEST_PASSWORD, "customer");

      await gotoSidebar(page, "پروفایل", /^پروفایل$/);
      await expect(
        page.getByText("پروفایل شما", { exact: true }),
      ).toBeVisible();
      await expect(page.locator("#name")).toHaveValue(customer.name);
      await expect(page.locator("#email")).toHaveValue(customer.email);
      await expect(page.locator("#email")).toBeDisabled();

      // Client-side validation errors.
      await page.locator("#name").fill("ا");
      await page.locator("#avatarUrl").fill("not-a-url");
      await page.getByRole("button", { name: "ذخیره تغییرات" }).click();
      await expect(
        page.getByText("نام باید حداقل ۲ حرف باشد"),
      ).toBeVisible();
      await expect(
        page.getByText("باید یک آدرس معتبر باشد"),
      ).toBeVisible();

      // Valid input saves through the API.
      await page.locator("#name").fill(newName);
      await page
        .locator("#avatarUrl")
        .fill("https://example.com/avatar.png");
      await page.getByRole("button", { name: "ذخیره تغییرات" }).click();
      await expectToast(page, "پروفایل به‌روزرسانی شد");

      const me = await page.request.get(`${API_BASE}/auth/me`);
      expect(me.status()).toBe(200);
      expect((await me.json()).data.name).toBe(newName);

      // The updated name survives a reload and the email stays read-only.
      await page.reload();
      await expect(page.locator("#name")).toHaveValue(newName);
      await expect(page.locator("#email")).toBeDisabled();
      await expect(page.locator("#email")).toHaveValue(customer.email);
    });
  });
});
