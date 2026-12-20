import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import {
  ACCOUNTS,
  API_BASE,
  DEMO_PASSWORD,
  TEST_PASSWORD,
  apiJson,
  apiLogin,
  createGearViaApi,
  expectToast,
  gotoSidebar,
  loginViaUi,
  pickOption,
  registerViaApi,
} from "./helpers";

interface FreshUser {
  ctx: APIRequestContext;
  email: string;
  password: string;
  name: string;
  user: any;
}

const openContexts: APIRequestContext[] = [];

test.afterEach(async () => {
  await Promise.all(
    openContexts.splice(0).map((ctx) => ctx.dispose().catch(() => undefined)),
  );
});

const faNumber = (n: number): string => new Intl.NumberFormat("fa-IR").format(n);
const faToman = (rial: number): string =>
  `${faNumber(Math.round(rial / 10))} تومان`;

async function freshUser(
  prefix: string,
  role: "CUSTOMER" | "PROVIDER" = "CUSTOMER",
): Promise<FreshUser> {
  const user = await registerViaApi(prefix, role);
  openContexts.push(user.ctx);
  return user;
}

async function freshAdminCtx(): Promise<APIRequestContext> {
  const ctx = await apiLogin(ACCOUNTS.admin, DEMO_PASSWORD);
  openContexts.push(ctx);
  return ctx;
}

async function adminLogin(page: Page): Promise<void> {
  await loginViaUi(page, ACCOUNTS.admin, DEMO_PASSWORD, "admin");
}

function userRow(page: Page, text: string) {
  return page.locator("tbody tr").filter({ hasText: text }).first();
}

function gearRow(page: Page, text: string) {
  return page.locator("tbody tr").filter({ hasText: text }).first();
}

function categoryRow(page: Page, name: string) {
  return page.locator("tbody tr").filter({
    has: page.getByRole("cell", { name, exact: true }),
  });
}

function blogRow(page: Page, title: string) {
  return page.locator("tbody tr").filter({ hasText: title }).first();
}

test.describe("Admin dashboard & management flows (browser E2E)", () => {
  test.describe("Overview", () => {
    test("seeded admin overview shows stat cards, order status summary and chart cards", async ({
      page,
    }) => {
      await adminLogin(page);

      await expect(
        page.getByRole("heading", { name: "نمای کلی پلتفرم", level: 1 }),
      ).toBeVisible();
      await expect(
        page.getByText("وضعیت کلی کاربران، کالاها و اجاره‌ها.", {
          exact: true,
        }),
      ).toBeVisible();

      // Values shown in the stat cards must match the live admin dashboard API
      // (other E2E suites may add users/orders before this spec runs).
      const response = await page.request.get(`${API_BASE}/admin/dashboard`);
      expect(response.status()).toBe(200);
      const stats = (await response.json()).data;

      const primary: [string, string][] = [
        ["کل کاربران", faNumber(Number(stats.totalUsers))],
        ["کالاهای فعال", faNumber(Number(stats.totalGear))],
        ["کل اجاره‌ها", faNumber(Number(stats.totalOrders))],
        ["کل درآمد", faToman(Number(stats.totalRevenue))],
        ["مشتریان", faNumber(Number(stats.totalCustomers))],
        ["تأمین‌کنندگان", faNumber(Number(stats.totalProviders))],
        ["سفارش‌های فعال", faNumber(Number(stats.activeOrders))],
      ];
      for (const [label, value] of primary) {
        const card = page.getByText(label, { exact: true }).locator("..");
        await expect(card).toContainText(value);
      }

      await expect(
        page.getByRole("heading", { name: "سفارش‌ها بر اساس وضعیت" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "خلاصه سفارش‌ها" }),
      ).toBeVisible();

      // Seeded orders guarantee these three statuses are present in the summary.
      for (const label of ["ثبت‌شده", "تأیید شده", "پرداخت شده"]) {
        await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
      }
      await expect(
        page.getByText("سفارش‌های اجاره", { exact: true }).first(),
      ).toBeVisible();
      await expect(
        page.getByText("داده‌ای برای سفارش موجود نیست."),
      ).toHaveCount(0);
    });
  });

  test.describe("Users", () => {
    test("admin searches, filters by role and pages through users", async ({
      page,
    }) => {
      const tag = `adm-pg-${Date.now().toString().slice(-6)}`;
      for (let i = 0; i < 4; i += 1) {
        await freshUser(tag, "CUSTOMER");
      }
      for (let i = 0; i < 2; i += 1) {
        await freshUser(tag, "PROVIDER");
      }

      await adminLogin(page);
      await gotoSidebar(page, "مدیریت کاربران", "مدیریت کاربران");
      await expect(page.getByText("همه کاربران", { exact: true })).toBeVisible();

      // Search narrows the list to the six fresh accounts.
      const search = page.getByPlaceholder("جستجوی نام یا ایمیل...");
      await search.fill(tag);
      await expect(
        page.getByText("۶ کاربر با فیلترهای شما مطابقت دارد.", { exact: true }),
      ).toBeVisible();

      const rows = page.locator("tbody tr");
      await expect(rows).toHaveCount(5);
      await expect(page.getByText("صفحه ۱ از ۲", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "قبلی" })).toBeDisabled();
      await expect(page.getByRole("button", { name: "بعدی" })).toBeEnabled();

      // Second page has the remaining user.
      await page.getByRole("button", { name: "بعدی" }).click();
      await expect(page.getByText("صفحه ۲ از ۲", { exact: true })).toBeVisible();
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText(tag);
      await expect(page.getByRole("button", { name: "بعدی" })).toBeDisabled();

      await page.getByRole("button", { name: "قبلی" }).click();
      await expect(page.getByText("صفحه ۱ از ۲", { exact: true })).toBeVisible();
      await expect(rows).toHaveCount(5);

      // Role filter: two providers.
      await pickOption(page, page.getByRole("combobox"), "تأمین‌کننده");
      await expect(
        page.getByText("۲ کاربر با فیلترهای شما مطابقت دارد.", { exact: true }),
      ).toBeVisible();
      await expect(rows).toHaveCount(2);
      for (let i = 0; i < 2; i += 1) {
        await expect(rows.nth(i)).toContainText("تأمین‌کننده");
      }
      await expect(page.getByText("صفحه ۱ از ۱", { exact: true })).toBeVisible();

      // Role filter: four customers.
      await pickOption(page, page.getByRole("combobox"), "مشتری");
      await expect(
        page.getByText("۴ کاربر با فیلترهای شما مطابقت دارد.", { exact: true }),
      ).toBeVisible();
      await expect(rows).toHaveCount(4);
      for (let i = 0; i < 4; i += 1) {
        await expect(rows.nth(i)).toContainText("مشتری");
      }

      // No admin accounts match the fresh-user search tag.
      await pickOption(page, page.getByRole("combobox"), "مدیر");
      await expect(
        page.getByText("۰ کاربر با فیلترهای شما مطابقت دارد.", { exact: true }),
      ).toBeVisible();
      await expect(page.getByText("کاربری یافت نشد", { exact: true })).toBeVisible();
      await expect(
        page.getByText("جستجو یا فیلتر نقش را تغییر دهید.", { exact: true }),
      ).toBeVisible();

      // Reset the role filter: all six accounts come back.
      await pickOption(page, page.getByRole("combobox"), "همه نقش‌ها");
      await expect(
        page.getByText("۶ کاربر با فیلترهای شما مطابقت دارد.", { exact: true }),
      ).toBeVisible();
      await expect(rows).toHaveCount(5);
    });

    test("admin blocks and reactivates a user; suspended users cannot log in", async ({
      page,
    }) => {
      const user = await freshUser("adm-block", "CUSTOMER");
      await adminLogin(page);
      await gotoSidebar(page, "مدیریت کاربران", "مدیریت کاربران");

      await page.getByPlaceholder("جستجوی نام یا ایمیل...").fill(user.email);
      const row = userRow(page, user.email);
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(user.name);
      await expect(row).toContainText("مشتری");
      await expect(row.getByText("فعال", { exact: true })).toBeVisible();

      // Block the account.
      await row.getByRole("button", { name: "مسدود کردن" }).click();
      await expectToast(page, `${user.name} مسدود شد`);
      await expect(row.getByText("مسدود", { exact: true })).toBeVisible();
      await expect(
        row.getByRole("button", { name: "فعال کردن" }),
      ).toBeVisible();

      const blockedLogin = await apiJson(user.ctx, "POST", "/auth/login", {
        email: user.email,
        password: user.password,
      });
      expect(blockedLogin.status).toBe(403);
      expect(blockedLogin.body.message).toBe("حساب کاربری شما مسدود شده است");

      // Reactivate the account.
      await row.getByRole("button", { name: "فعال کردن" }).click();
      await expectToast(page, `${user.name} فعال شد`);
      await expect(row.getByText("فعال", { exact: true })).toBeVisible();
      await expect(
        row.getByRole("button", { name: "مسدود کردن" }),
      ).toBeVisible();

      const activeLogin = await apiJson(user.ctx, "POST", "/auth/login", {
        email: user.email,
        password: user.password,
      });
      expect(activeLogin.status).toBe(200);
      expect(activeLogin.body.data.user.email).toBe(user.email);
      expect(activeLogin.body.data.user.status).toBe("ACTIVE");

      // Reload from the server: the persisted state is active.
      await page.getByRole("button", { name: "بارگذاری مجدد" }).click();
      await expect(row).toHaveCount(1);
      await expect(row.getByText("فعال", { exact: true })).toBeVisible();
    });
  });

  test.describe("Gear moderation", () => {
    test("admin paginates the gear list and hides/restores a fresh listing", async ({
      page,
    }) => {
      const provider = await freshUser("adm-gear-prov", "PROVIDER");
      const gear = await createGearViaApi(provider.ctx, {
        name: `کالای مدیریت ${Date.now()}`,
        brand: "AdminBrand",
        categorySlug: "cameras",
        pricePerDay: 1_000_000,
        stock: 1,
      });
      const adminCtx = await freshAdminCtx();

      const firstPage = await apiJson(adminCtx, "GET", "/admin/gear?page=1&limit=10");
      expect(firstPage.status).toBe(200);
      const total = Number(firstPage.body.meta.total);
      const totalPages = Number(firstPage.body.meta.totalPages);
      expect(total).toBeGreaterThan(10);
      expect(totalPages).toBeGreaterThanOrEqual(2);

      await adminLogin(page);
      await gotoSidebar(page, "مدیریت کالاها", "فهرست کالاها");
      await expect(
        page.getByText(
          "مدیریت کالاهایی که تأمین‌کنندگان در پلتفرم ثبت کرده‌اند.",
          { exact: true },
        ),
      ).toBeVisible();
      await expect(
        page.getByText(`${faNumber(total)} کالا`, { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: /همه کالاها/ }),
      ).toBeVisible();

      const rows = page.locator("tbody tr");
      await expect(rows).toHaveCount(10);
      await expect(
        page.getByText(
          new RegExp(`نمایش\\s+۱\\s+تا\\s+۱۰\\s+از\\s+${faNumber(total)}`),
        ),
      ).toBeVisible();
      await expect(
        page.getByText(`صفحه ۱ از ${faNumber(totalPages)}`, { exact: true }),
      ).toBeVisible();

      // Next page.
      await page.getByRole("button", { name: "بعدی" }).click();
      await expect(
        page.getByText(`صفحه ۲ از ${faNumber(totalPages)}`, { exact: true }),
      ).toBeVisible();
      await expect(rows).toHaveCount(Math.min(10, total - 10));

      // Back to page 1.
      await page.getByRole("button", { name: "قبلی" }).click();
      await expect(
        page.getByText(`صفحه ۱ از ${faNumber(totalPages)}`, { exact: true }),
      ).toBeVisible();
      await expect(rows).toHaveCount(10);

      // The fresh listing is newest, so it is on the first page.
      const row = gearRow(page, gear.name);
      await expect(row).toBeVisible();
      await expect(row).toContainText("AdminBrand");
      await expect(row).toContainText(provider.name);
      await expect(row).toContainText(provider.email);
      await expect(row).toContainText("دوربین");
      await expect(row).toContainText("۱۰۰٬۰۰۰ تومان");
      await expect(row).toContainText("۱ / ۱");
      await expect(row.getByText("قابل نمایش", { exact: true })).toBeVisible();
      await expect(row.getByRole("button", { name: "پنهان", exact: true })).toBeVisible();

      // Hide the listing: the public detail disappears.
      // NOTE: the admin table's fill-mode gear images overlap row actions in
      // the current frontend layout, so activate the button via keyboard.
      const hideButton = row.getByRole("button", { name: "پنهان", exact: true });
      await hideButton.focus();
      await page.keyboard.press("Enter");
      await expect(row.getByText("پنهان", { exact: true })).toBeVisible();
      await expect(row.getByRole("button", { name: "نمایش", exact: true })).toBeVisible();

      const hiddenPublic = await apiJson(adminCtx, "GET", `/gear/${gear.slug}`);
      expect(hiddenPublic.status).toBe(404);
      const providerHidden = await apiJson(provider.ctx, "GET", "/provider/gear");
      expect(providerHidden.status).toBe(200);
      const storedHidden = (providerHidden.body.data as any[]).find(
        (item) => item.id === gear.id,
      );
      expect(storedHidden.isActive).toBe(false);

      // Show it again: the public detail is back.
      const showButton = row.getByRole("button", { name: "نمایش", exact: true });
      await showButton.focus();
      await page.keyboard.press("Enter");
      await expect(row.getByText("قابل نمایش", { exact: true })).toBeVisible();
      await expect(row.getByRole("button", { name: "پنهان", exact: true })).toBeVisible();

      const visiblePublic = await apiJson(adminCtx, "GET", `/gear/${gear.slug}`);
      expect(visiblePublic.status).toBe(200);
      const providerVisible = await apiJson(provider.ctx, "GET", "/provider/gear");
      const storedVisible = (providerVisible.body.data as any[]).find(
        (item) => item.id === gear.id,
      );
      expect(storedVisible.isActive).toBe(true);

      // Explicit refresh reloads the table from the API.
      await page.getByRole("button", { name: "بارگذاری مجدد" }).click();
      await expect(rows).toHaveCount(10);
      await expect(gearRow(page, gear.name)).toBeVisible();

      // Clean the fixture listing out of the shared test database.
      const removed = await apiJson(
        provider.ctx,
        "DELETE",
        `/provider/gear/${gear.id}`,
      );
      expect(removed.status).toBe(200);
    });
  });

  test.describe("Rentals", () => {
    test("admin rentals list shows seeded orders and filters by status", async ({
      page,
    }) => {
      await adminLogin(page);
      await gotoSidebar(page, "اجاره‌ها", "همه اجاره‌ها");
      await expect(
        page.getByText("همه سفارش‌های اجاره ثبت‌شده در پلتفرم.", {
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "سفارش‌های اجاره" }),
      ).toBeVisible();

      const allResponse = await page.request.get(
        `${API_BASE}/admin/rentals?page=1&limit=12`,
      );
      expect(allResponse.status()).toBe(200);
      const allBody = await allResponse.json();
      await expect(
        page.getByText(`${faNumber(Number(allBody.meta.total))} سفارش`, {
          exact: true,
        }),
      ).toBeVisible();

      const rows = page.locator("tbody tr");

      // Seeded PAID order (playstation, completed payment).
      const paidRow = rows.filter({
        hasText: "پلی‌استیشن ۵ (نسخه دیسک‌خور)",
      });
      await expect(paidRow).toHaveCount(1);
      await expect(paidRow).toContainText("#aaaaaaaa");
      await expect(paidRow).toContainText("مریم احمدی");
      await expect(paidRow).toContainText("customer@rentino.ir");
      await expect(paidRow).toContainText("۱٬۲۰۰٬۰۰۰ تومان");
      await expect(paidRow).toContainText("پرداخت موفق");
      await expect(paidRow.getByText("پرداخت شده", { exact: true })).toBeVisible();

      // Seeded PLACED order (canon, pending payment).
      const placedRow = rows.filter({ hasText: "دوربین کانن EOS R6" });
      await expect(placedRow).toHaveCount(1);
      await expect(placedRow).toContainText("مریم احمدی");
      await expect(placedRow).toContainText("۱٬۴۰۰٬۰۰۰ تومان");
      await expect(placedRow).toContainText("در انتظار پرداخت");
      await expect(placedRow.getByText("ثبت‌شده", { exact: true })).toBeVisible();

      // Seeded CONFIRMED order (nikon, no payment yet).
      const confirmedRow = rows.filter({ hasText: "دوربین نیکون Z6 II" });
      await expect(confirmedRow).toHaveCount(1);
      await expect(confirmedRow).toContainText("رضا کاظمی");
      await expect(confirmedRow).toContainText("customer2@rentino.ir");
      await expect(confirmedRow).toContainText("۲٬۲۰۰٬۰۰۰ تومان");
      await expect(confirmedRow).toContainText("پرداخت نشده");
      await expect(confirmedRow.getByText("تأیید شده", { exact: true })).toBeVisible();

      const filter = page.getByRole("combobox");

      // Filter: PLACED.
      await pickOption(page, filter, "ثبت‌شده");
      await expect(placedRow).toBeVisible();
      await expect(rows.filter({ hasText: "دوربین کانن EOS R6" })).toContainText(
        "در انتظار پرداخت",
      );
      await expect(rows.filter({ hasText: "دوربین نیکون Z6 II" })).toHaveCount(0);
      await expect(
        rows.filter({ hasText: "پلی‌استیشن ۵ (نسخه دیسک‌خور)" }),
      ).toHaveCount(0);
      let count = await rows.count();
      expect(count).toBeGreaterThan(0);
      for (let i = 0; i < count; i += 1) {
        await expect(rows.nth(i)).toContainText("ثبت‌شده");
      }
      const placedApi = await page.request.get(
        `${API_BASE}/admin/rentals?page=1&limit=12&status=PLACED`,
      );
      const placedBody = await placedApi.json();
      await expect(
        page.getByText(`${faNumber(Number(placedBody.meta.total))} سفارش`, {
          exact: true,
        }),
      ).toBeVisible();

      // Filter: CONFIRMED.
      await pickOption(page, filter, "تأیید شده");
      await expect(confirmedRow).toBeVisible();
      await expect(confirmedRow).toContainText("پرداخت نشده");
      await expect(rows.filter({ hasText: "دوربین کانن EOS R6" })).toHaveCount(0);
      await expect(
        rows.filter({ hasText: "پلی‌استیشن ۵ (نسخه دیسک‌خور)" }),
      ).toHaveCount(0);
      count = await rows.count();
      expect(count).toBeGreaterThan(0);
      for (let i = 0; i < count; i += 1) {
        await expect(rows.nth(i)).toContainText("تأیید شده");
      }

      // Filter: PAID.
      await pickOption(page, filter, "پرداخت شده");
      await expect(paidRow).toBeVisible();
      await expect(paidRow).toContainText("پرداخت موفق");
      await expect(rows.filter({ hasText: "دوربین کانن EOS R6" })).toHaveCount(0);
      await expect(rows.filter({ hasText: "دوربین نیکون Z6 II" })).toHaveCount(0);
      count = await rows.count();
      expect(count).toBeGreaterThan(0);
      for (let i = 0; i < count; i += 1) {
        await expect(rows.nth(i)).toContainText("پرداخت شده");
      }

      // Reset to all statuses and refresh from the server.
      await pickOption(page, filter, "همه وضعیت‌ها");
      await expect(placedRow).toBeVisible();
      await expect(confirmedRow).toBeVisible();
      await page.getByRole("button", { name: "بارگذاری مجدد" }).click();
      await expect(paidRow).toBeVisible();
      await expect(
        page.getByText(`${faNumber(Number(allBody.meta.total))} سفارش`, {
          exact: true,
        }),
      ).toBeVisible();
    });
  });

  test.describe("Categories", () => {
    test("admin creates, edits and deletes a category with a guarded confirm", async ({
      page,
    }) => {
      const tag = Date.now().toString().slice(-6);
      const name = `دسته تست ${tag}`;
      const updatedName = `دسته ویرایش ${tag}`;
      const adminCtx = await freshAdminCtx();

      await adminLogin(page);
      await gotoSidebar(page, "دسته‌بندی‌ها", "دسته‌بندی کالاها");
      await expect(
        page.getByText(
          "مدیریت دسته‌بندی‌هایی که مشتریان برای فیلتر کالاها استفاده می‌کنند.",
          { exact: true },
        ),
      ).toBeVisible();

      // Seeded category row shows slug and actions.
      const seedRow = categoryRow(page, "دوربین");
      await expect(seedRow).toHaveCount(1);
      await expect(seedRow).toContainText("cameras");
      await expect(
        seedRow.getByRole("button", { name: "ویرایش دسته‌بندی" }),
      ).toBeVisible();
      await expect(
        seedRow.getByRole("button", { name: "حذف دسته‌بندی" }),
      ).toBeVisible();

      // Open the create dialog and exercise client-side validation.
      await page.getByRole("button", { name: "افزودن دسته‌بندی" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByRole("heading", { name: "دسته‌بندی جدید" }),
      ).toBeVisible();

      await dialog.getByRole("button", { name: "ایجاد", exact: true }).click();
      await expect(
        dialog.getByText("نام دسته‌بندی الزامی است.", { exact: true }),
      ).toBeVisible();

      await page.locator("#category-name").fill("ا");
      await dialog.getByRole("button", { name: "ایجاد", exact: true }).click();
      await expect(
        dialog.getByText("نام دسته‌بندی باید حداقل ۲ نویسه باشد.", {
          exact: true,
        }),
      ).toBeVisible();

      // Create.
      await page.locator("#category-name").fill(name);
      await dialog.getByRole("button", { name: "ایجاد", exact: true }).click();
      await expectToast(page, "دسته‌بندی افزوده شد.");
      await expect(dialog).toBeHidden();

      let createdRow = categoryRow(page, name);
      await expect(createdRow).toHaveCount(1);

      const listAfterCreate = await apiJson(adminCtx, "GET", "/categories");
      expect(listAfterCreate.status).toBe(200);
      const created = (listAfterCreate.body.data as any[]).find(
        (category) => category.name === name,
      );
      expect(created).toBeTruthy();
      expect(created.slug).toBeTruthy();

      // Edit: dialog is prefilled with the current name.
      await createdRow
        .getByRole("button", { name: "ویرایش دسته‌بندی" })
        .click();
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByRole("heading", { name: "ویرایش دسته‌بندی" }),
      ).toBeVisible();
      await expect(page.locator("#category-name")).toHaveValue(name);

      await page.locator("#category-name").fill(updatedName);
      await dialog
        .getByRole("button", { name: "به‌روزرسانی", exact: true })
        .click();
      await expectToast(page, "دسته‌بندی به‌روزرسانی شد.");
      await expect(dialog).toBeHidden();

      await expect(categoryRow(page, name)).toHaveCount(0);
      const updatedRow = categoryRow(page, updatedName);
      await expect(updatedRow).toHaveCount(1);

      const listAfterUpdate = await apiJson(adminCtx, "GET", "/categories");
      const updated = (listAfterUpdate.body.data as any[]).find(
        (category) => category.id === created.id,
      );
      expect(updated.name).toBe(updatedName);
      expect(updated.slug).toBe(created.slug);

      // Delete, but dismiss the browser confirm first: nothing is removed.
      let confirmMessage = "";
      page.once("dialog", (browserDialog) => {
        confirmMessage = browserDialog.message();
        void browserDialog.dismiss();
      });
      await updatedRow
        .getByRole("button", { name: "حذف دسته‌بندی" })
        .click();
      await expect.poll(() => confirmMessage).toContain(`«${updatedName}»`);
      await expect(updatedRow).toHaveCount(1);
      const stillThere = await apiJson(adminCtx, "GET", "/categories");
      expect(
        (stillThere.body.data as any[]).some(
          (category) => category.id === created.id,
        ),
      ).toBe(true);

      // Accept the confirm this time.
      let acceptedMessage = "";
      page.once("dialog", (browserDialog) => {
        acceptedMessage = browserDialog.message();
        void browserDialog.accept();
      });
      await updatedRow
        .getByRole("button", { name: "حذف دسته‌بندی" })
        .click();
      await expect.poll(() => acceptedMessage).toContain(`«${updatedName}»`);
      await expectToast(page, "دسته‌بندی حذف شد.");
      await expect(categoryRow(page, updatedName)).toHaveCount(0);

      const listAfterDelete = await apiJson(adminCtx, "GET", "/categories");
      expect(
        (listAfterDelete.body.data as any[]).some(
          (category) => category.id === created.id,
        ),
      ).toBe(false);
    });

    test("deleting a category that still has gear is rejected with an error toast", async ({
      page,
    }) => {
      const adminCtx = await freshAdminCtx();
      await adminLogin(page);
      await gotoSidebar(page, "دسته‌بندی‌ها", "دسته‌بندی کالاها");

      const row = categoryRow(page, "دوربین");
      await expect(row).toHaveCount(1);

      let message = "";
      page.once("dialog", (browserDialog) => {
        message = browserDialog.message();
        void browserDialog.accept();
      });
      await row.getByRole("button", { name: "حذف دسته‌بندی" }).click();
      await expect.poll(() => message).toContain("«دوربین»");
      await expectToast(
        page,
        "این دسته‌بندی دارای آگهی است و قابل حذف نیست",
      );

      // The category stays in place and in the API.
      await expect(categoryRow(page, "دوربین")).toHaveCount(1);
      const listed = await apiJson(adminCtx, "GET", "/categories");
      expect(
        (listed.body.data as any[]).some(
          (category: any) => category.name === "دوربین" && category.slug === "cameras",
        ),
      ).toBe(true);
    });
  });

  test.describe("Blog", () => {
    test("admin sees validation errors, creates a draft and filters posts by status tabs", async ({
      page,
    }) => {
      const tag = Date.now().toString().slice(-6);
      const title = `راهنمای تست وبلاگ ${tag}`;
      const excerpt = "خلاصه تست برای مقاله وبلاگ رنتینو.";
      const content =
        "متن کامل مقاله تست برای بررسی جریان پیش‌نویس و انتشار در پنل مدیریت رنتینو.";
      const coverImage = "https://images.example.com/cover.jpg";
      const adminCtx = await freshAdminCtx();

      await adminLogin(page);
      await gotoSidebar(page, "وبلاگ", "نوشته‌های وبلاگ");
      await expect(
        page.getByText("ساخت، مدیریت و انتشار نوشته‌ها برای وبلاگ رنتینو.", {
          exact: true,
        }),
      ).toBeVisible();

      // Seeded published posts.
      const rows = page.locator("tbody tr");
      await expect(rows).toHaveCount(3);
      const seedTitles = [
        "چطور دوربین مناسب پروژه‌تان را انتخاب کنید",
        "بهترین کنسول‌های بازی برای دورهمی",
        "راهنمای کامل اجاره خودرو در ایران",
      ];
      for (const seedTitle of seedTitles) {
        const row = blogRow(page, seedTitle);
        await expect(row).toBeVisible();
        await expect(row.getByText("منتشر شده", { exact: true })).toBeVisible();
        await expect(
          row.getByRole("button", { name: "بازگشت به پیش‌نویس" }),
        ).toBeVisible();
      }
      await expect(blogRow(page, seedTitles[2])).toContainText("راهنما");
      await expect(
        blogRow(page, seedTitles[0]).locator('a[href*="/edit"]'),
      ).toBeVisible();

      for (const tab of ["همه", "منتشر شده", "پیش‌نویس"]) {
        await expect(page.getByRole("tab", { name: tab })).toBeVisible();
      }

      // Open the new-post form.
      await page.getByRole("link", { name: "نوشته جدید" }).click();
      await page.waitForURL(/\/dashboard\/admin\/blog\/new$/);
      await expect(
        page.getByRole("heading", { name: "نوشته جدید" }),
      ).toBeVisible();

      // Publishing an empty form surfaces validation errors.
      await page
        .getByRole("button", { name: "انتشار", exact: true })
        .click();
      await expectToast(page, "لطفاً خطاهای فرم را برطرف کنید");
      for (const error of [
        "عنوان را وارد کنید",
        "خلاصه را وارد کنید",
        "محتوا را وارد کنید",
        "دسته‌بندی را انتخاب کنید",
      ]) {
        await expect(page.getByText(error, { exact: true })).toBeVisible();
      }
      await expect(page).toHaveURL(/\/dashboard\/admin\/blog\/new$/);

      // Fill and save as draft.
      await page
        .getByLabel("عنوان", { exact: true })
        .fill(title);
      await pickOption(page, page.getByRole("combobox"), "دوربین");
      await page
        .getByLabel("آدرس تصویر جلد (اختیاری)", { exact: true })
        .fill(coverImage);
      await page.getByLabel("خلاصه", { exact: true }).fill(excerpt);
      await page.getByLabel("محتوا", { exact: true }).fill(content);

      await page
        .getByRole("button", { name: "ذخیره به‌عنوان پیش‌نویس" })
        .click();
      await page.waitForURL(/\/dashboard\/admin\/blog$/);
      await expectToast(page, "پیش‌نویس ذخیره شد");

      const draftRow = blogRow(page, title);
      await expect(draftRow).toBeVisible();
      await expect(draftRow).toContainText("دوربین");
      await expect(draftRow.getByText("پیش‌نویس", { exact: true })).toBeVisible();
      await expect(
        draftRow.getByRole("button", { name: "انتشار", exact: true }),
      ).toBeVisible();

      // Stored draft matches what was submitted and is hidden from the public API.
      const draftList = await apiJson(
        adminCtx,
        "GET",
        "/admin/blog?status=DRAFT&limit=100",
      );
      expect(draftList.status).toBe(200);
      const createdPost = (draftList.body.data as any[]).find(
        (post) => post.title === title,
      );
      expect(createdPost).toBeTruthy();
      expect(createdPost.slug).toBeTruthy();
      expect(createdPost.category).toBe("دوربین");
      expect(createdPost.excerpt).toBe(excerpt);
      expect(createdPost.content).toBe(content);
      expect(createdPost.coverImage).toBe(coverImage);
      expect(createdPost.isPublished).toBe(false);
      expect(createdPost.publishedAt).toBeNull();
      expect(createdPost.author.name).toBe("مدیر سیستم");

      const publicDetail = await apiJson(
        adminCtx,
        "GET",
        `/blog/${createdPost.slug}`,
      );
      expect(publicDetail.status).toBe(404);
      const publicList = await apiJson(adminCtx, "GET", "/blog?limit=100");
      expect(publicList.status).toBe(200);
      expect(
        (publicList.body.data as any[]).some(
          (post) => post.slug === createdPost.slug,
        ),
      ).toBe(false);

      // Status tabs filter the table.
      await page.getByRole("tab", { name: "منتشر شده" }).click();
      await expect(blogRow(page, title)).toHaveCount(0);
      await expect(rows).toHaveCount(3);
      await expect(blogRow(page, seedTitles[0])).toBeVisible();

      await page.getByRole("tab", { name: "پیش‌نویس" }).click();
      await expect(blogRow(page, title)).toBeVisible();
      await expect(blogRow(page, seedTitles[0])).toHaveCount(0);
      await expect(rows).toHaveCount(1);

      await page.getByRole("tab", { name: "همه" }).click();
      await expect(blogRow(page, title)).toBeVisible();
      await expect(blogRow(page, seedTitles[0])).toBeVisible();
      await expect(rows).toHaveCount(4);

      // Clean the draft out of the shared test database.
      const removed = await apiJson(
        adminCtx,
        "DELETE",
        `/admin/blog/${createdPost.id}`,
      );
      expect(removed.status).toBe(200);
    });

    test("admin publishes, edits and deletes a blog post", async ({ page }) => {
      const tag = Date.now().toString().slice(-6);
      const title = `پیش‌نویس مدیریتی ${tag}`;
      const excerpt = "خلاصه اولیه نوشته مدیریتی برای تست.";
      const content =
        "متن کامل نوشته مدیریتی برای بررسی انتشار، ویرایش و حذف در پنل ادمین.";
      const editedTitle = `نوشته ویرایش‌شده ${tag}`;
      const editedExcerpt = "خلاصه ویرایش‌شده پس از تغییر در فرم.";
      const finalTitle = `نوشته نهایی ${tag}`;

      const adminCtx = await freshAdminCtx();
      const created = await apiJson(adminCtx, "POST", "/admin/blog", {
        title,
        excerpt,
        content,
        category: "دوربین",
      });
      expect(created.status).toBe(201);
      const post = created.body.data;
      expect(post.id).toBeTruthy();
      expect(post.slug).toBeTruthy();
      expect(post.isPublished).toBe(false);

      await adminLogin(page);
      await gotoSidebar(page, "وبلاگ", "نوشته‌های وبلاگ");

      const row = blogRow(page, title);
      await expect(row).toBeVisible();
      await expect(row).toContainText("دوربین");
      await expect(row.getByText("پیش‌نویس", { exact: true })).toBeVisible();
      await expect(
        row.locator(`a[href="/dashboard/admin/blog/${post.id}/edit"]`),
      ).toBeVisible();
      await expect(row.locator("button")).toHaveCount(2);

      // Publish from the list.
      await row.getByRole("button", { name: "انتشار", exact: true }).click();
      await expectToast(page, "نوشته منتشر شد");
      await expect(row.getByText("منتشر شده", { exact: true })).toBeVisible();
      await expect(
        row.getByRole("button", { name: "بازگشت به پیش‌نویس" }),
      ).toBeVisible();

      const publishedPublic = await apiJson(adminCtx, "GET", `/blog/${post.slug}`);
      expect(publishedPublic.status).toBe(200);
      expect(publishedPublic.body.data.title).toBe(title);
      const publicList = await apiJson(adminCtx, "GET", "/blog?limit=100");
      expect(
        (publicList.body.data as any[]).some((item) => item.slug === post.slug),
      ).toBe(true);

      // Edit the published post: the form is prefilled and keeps it published.
      await row
        .locator(`a[href="/dashboard/admin/blog/${post.id}/edit"]`)
        .click();
      await page.waitForURL(
        new RegExp(`/dashboard/admin/blog/${post.id}/edit$`),
      );
      await expect(
        page.getByRole("heading", { name: "ویرایش نوشته" }),
      ).toBeVisible();
      await expect(page.getByText("منتشر شده", { exact: true }).first()).toBeVisible();
      await expect(
        page.getByRole("button", { name: "ذخیره و نگه‌داشتن انتشار" }),
      ).toBeVisible();
      await expect(page.getByLabel("عنوان", { exact: true })).toHaveValue(title);
      await expect(page.getByLabel("خلاصه", { exact: true })).toHaveValue(excerpt);
      await expect(page.getByLabel("محتوا", { exact: true })).toHaveValue(content);
      await expect(page.getByRole("combobox")).toContainText("دوربین");

      await page.getByLabel("عنوان", { exact: true }).fill(editedTitle);
      await page.getByLabel("خلاصه", { exact: true }).fill(editedExcerpt);
      await pickOption(page, page.getByRole("combobox"), "لپ‌تاپ");
      await page
        .getByRole("button", { name: "ذخیره و نگه‌داشتن انتشار" })
        .click();

      await page.waitForURL(/\/dashboard\/admin\/blog$/);
      await expectToast(page, "نوشته منتشر شد");
      const editedRow = blogRow(page, editedTitle);
      await expect(editedRow).toBeVisible();
      await expect(editedRow).toContainText("لپ‌تاپ");
      await expect(editedRow.getByText("منتشر شده", { exact: true })).toBeVisible();
      await expect(blogRow(page, title)).toHaveCount(0);

      let stored = await apiJson(adminCtx, "GET", `/admin/blog/${post.id}`);
      expect(stored.status).toBe(200);
      expect(stored.body.data.title).toBe(editedTitle);
      expect(stored.body.data.excerpt).toBe(editedExcerpt);
      expect(stored.body.data.content).toBe(content);
      expect(stored.body.data.category).toBe("لپ‌تاپ");
      expect(stored.body.data.isPublished).toBe(true);
      expect(stored.body.data.slug).toBe(post.slug);

      const editedPublic = await apiJson(adminCtx, "GET", `/blog/${post.slug}`);
      expect(editedPublic.status).toBe(200);
      expect(editedPublic.body.data.title).toBe(editedTitle);
      expect(editedPublic.body.data.category).toBe("لپ‌تاپ");

      // Unpublish back to draft.
      await editedRow
        .getByRole("button", { name: "بازگشت به پیش‌نویس" })
        .click();
      await expectToast(page, "به پیش‌نویس بازگشت");
      await expect(editedRow.getByText("پیش‌نویس", { exact: true })).toBeVisible();
      await expect(
        editedRow.getByRole("button", { name: "انتشار", exact: true }),
      ).toBeVisible();
      const hiddenPublic = await apiJson(adminCtx, "GET", `/blog/${post.slug}`);
      expect(hiddenPublic.status).toBe(404);

      // Edit the draft again and publish it from the form.
      await editedRow
        .locator(`a[href="/dashboard/admin/blog/${post.id}/edit"]`)
        .click();
      await page.waitForURL(
        new RegExp(`/dashboard/admin/blog/${post.id}/edit$`),
      );
      await expect(
        page.getByRole("heading", { name: "ویرایش نوشته" }),
      ).toBeVisible();
      await expect(page.getByText("پیش‌نویس", { exact: true }).first()).toBeVisible();
      await expect(page.getByLabel("عنوان", { exact: true })).toHaveValue(editedTitle);
      await expect(page.getByRole("combobox")).toContainText("لپ‌تاپ");

      await page.getByLabel("عنوان", { exact: true }).fill(finalTitle);
      await page.getByRole("button", { name: "انتشار", exact: true }).click();

      await page.waitForURL(/\/dashboard\/admin\/blog$/);
      await expectToast(page, "نوشته منتشر شد");
      const finalRow = blogRow(page, finalTitle);
      await expect(finalRow).toBeVisible();
      await expect(finalRow).toContainText("لپ‌تاپ");
      await expect(finalRow.getByText("منتشر شده", { exact: true })).toBeVisible();
      await expect(blogRow(page, editedTitle)).toHaveCount(0);

      stored = await apiJson(adminCtx, "GET", `/admin/blog/${post.id}`);
      expect(stored.body.data.title).toBe(finalTitle);
      expect(stored.body.data.isPublished).toBe(true);
      expect(stored.body.data.slug).toBe(post.slug);
      const finalPublic = await apiJson(adminCtx, "GET", `/blog/${post.slug}`);
      expect(finalPublic.status).toBe(200);
      expect(finalPublic.body.data.title).toBe(finalTitle);

      // Delete: cancel in the alert dialog first, then confirm.
      await finalRow.locator("button").last().click();
      const alert = page.getByRole("alertdialog");
      await expect(alert).toBeVisible();
      await expect(
        alert.getByRole("heading", { name: `«${finalTitle}» حذف شود؟` }),
      ).toBeVisible();
      await expect(
        alert.getByText("این عمل قابل بازگشت نیست.", { exact: true }),
      ).toBeVisible();
      await alert.getByRole("button", { name: "انصراف" }).click();
      await expect(alert).toBeHidden();
      await expect(finalRow).toBeVisible();
      expect(
        (await apiJson(adminCtx, "GET", `/admin/blog/${post.id}`)).status,
      ).toBe(200);

      await finalRow.locator("button").last().click();
      await expect(alert).toBeVisible();
      await alert.getByRole("button", { name: "حذف", exact: true }).click();
      await expectToast(page, "نوشته حذف شد");
      await expect(alert).toBeHidden();
      await expect(blogRow(page, finalTitle)).toHaveCount(0);

      expect(
        (await apiJson(adminCtx, "GET", `/admin/blog/${post.id}`)).status,
      ).toBe(404);
      expect(
        (await apiJson(adminCtx, "GET", `/blog/${post.slug}`)).status,
      ).toBe(404);

      // Seeded posts were never touched.
      const seeded = blogRow(page, "چطور دوربین مناسب پروژه‌تان را انتخاب کنید");
      await expect(seeded).toBeVisible();
      await expect(seeded.getByText("منتشر شده", { exact: true })).toBeVisible();
    });

    test("edit page for an unknown blog post shows an error banner", async ({
      page,
    }) => {
      await adminLogin(page);
      await page.goto(
        "/dashboard/admin/blog/00000000-0000-4000-8000-000000000000/edit",
      );
      await expect(page.getByText("مقاله یافت نشد", { exact: true })).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "ویرایش نوشته" }),
      ).toHaveCount(0);
    });
  });

  test.describe("Profile", () => {
    test("a promoted admin can open the admin profile and update their name", async ({
      page,
    }) => {
      const user = await freshUser("adm-profile", "CUSTOMER");
      const adminCtx = await freshAdminCtx();

      const promoted = await apiJson(
        adminCtx,
        "PATCH",
        `/admin/users/${user.user.id}`,
        { role: "ADMIN" },
      );
      expect(promoted.status).toBe(200);
      expect(promoted.body.data.role).toBe("ADMIN");
      expect(promoted.body.data.email).toBe(user.email);

      await loginViaUi(page, user.email, TEST_PASSWORD, "admin");
      await expect(
        page.getByRole("heading", { name: "نمای کلی پلتفرم", level: 1 }),
      ).toBeVisible();
      await expect(
        page.locator("aside").getByText("مدیر", { exact: true }),
      ).toBeVisible();

      await gotoSidebar(page, "پروفایل", "پروفایل");
      await expect(
        page.getByText("مدیریت اطلاعات شخصی شما.", { exact: true }),
      ).toBeVisible();
      await expect(page.getByText("پروفایل شما", { exact: true })).toBeVisible();
      await expect(page.locator("#name")).toHaveValue(user.name);
      await expect(page.locator("#email")).toHaveValue(user.email);
      await expect(page.locator("#email")).toBeDisabled();

      const newName = `مدیر تازه ${Date.now().toString().slice(-6)}`;
      await page.locator("#name").fill(newName);
      await page.getByRole("button", { name: "ذخیره تغییرات" }).click();
      await expectToast(page, "پروفایل به‌روزرسانی شد");

      const me = await page.request.get(`${API_BASE}/auth/me`);
      expect(me.status()).toBe(200);
      const meBody = await me.json();
      expect(meBody.data.name).toBe(newName);
      expect(meBody.data.role).toBe("ADMIN");

      await page.reload();
      await expect(page.locator("#name")).toHaveValue(newName);
      await expect(page.locator("#email")).toHaveValue(user.email);
    });
  });
});
