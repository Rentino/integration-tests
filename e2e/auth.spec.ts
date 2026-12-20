import { expect, test } from "@playwright/test";
import {
  ACCOUNTS,
  API_BASE,
  DEMO_PASSWORD,
  TEST_PASSWORD,
  loginViaUi,
  logoutViaUi,
  uniqueEmail,
  uniqueName,
} from "./helpers";

test.describe("Authentication (browser E2E)", () => {
  test.describe("Registration", () => {
    test("registers a new customer and lands on the customer dashboard", async ({
      page,
    }) => {
      const email = uniqueEmail("ui-customer");
      const name = uniqueName("مشتری رابط");

      await page.goto("/register");
      await expect(
        page.getByRole("heading", { name: "ساخت حساب کاربری" }),
      ).toBeVisible();

      // Customer is the default role.
      await expect(page.getByRole("radio", { name: "مشتری" })).toHaveAttribute(
        "aria-checked",
        "true",
      );

      await page.locator("#name").fill(name);
      await page.locator("#email").fill(email);
      await page.locator("#password").fill(TEST_PASSWORD);
      await page.locator("#confirmPassword").fill(TEST_PASSWORD);
      await page.getByRole("button", { name: "ساخت حساب" }).click();

      await page.waitForURL(/\/dashboard\/customer$/, { timeout: 30_000 });
      await expect(page.getByRole("heading", { name: "خوش آمدید" })).toBeVisible();
      await expect(page.locator("aside").getByText("مشتری", { exact: true })).toBeVisible();
      await expect(
        page.locator("aside").getByRole("link", { name: "اجاره‌های من" }),
      ).toBeVisible();

      // Session is a real backend session (httpOnly cookies were set).
      const me = await page.request.get(`${API_BASE}/auth/me`);
      expect(me.status()).toBe(200);
      const body = await me.json();
      expect(body.data.email).toBe(email);
      expect(body.data.name).toBe(name);
      expect(body.data.role).toBe("CUSTOMER");
    });

    test("registers a new provider and lands on the provider dashboard", async ({
      page,
    }) => {
      const email = uniqueEmail("ui-provider");
      const name = uniqueName("تأمین‌کننده رابط");

      await page.goto("/register");
      await page.getByRole("radio", { name: "تأمین‌کننده" }).click();
      await expect(
        page.getByRole("radio", { name: "تأمین‌کننده" }),
      ).toHaveAttribute("aria-checked", "true");

      await page.locator("#name").fill(name);
      await page.locator("#email").fill(email);
      await page.locator("#password").fill(TEST_PASSWORD);
      await page.locator("#confirmPassword").fill(TEST_PASSWORD);
      await page.getByRole("button", { name: "ساخت حساب" }).click();

      await page.waitForURL(/\/dashboard\/provider$/, { timeout: 30_000 });
      await expect(
        page.getByRole("heading", { name: "نمای کلی" }).first(),
      ).toBeVisible();
      await expect(
        page.locator("aside").getByText("تأمین‌کننده", { exact: true }),
      ).toBeVisible();
      await expect(
        page.locator("aside").getByRole("link", { name: "کالاها" }),
      ).toBeVisible();

      const me = await page.request.get(`${API_BASE}/auth/me`);
      expect(me.status()).toBe(200);
      const body = await me.json();
      expect(body.data.email).toBe(email);
      expect(body.data.role).toBe("PROVIDER");
    });

    test("validates empty and malformed registration input", async ({ page }) => {
      await page.goto("/register");

      // Empty submit.
      await page.getByRole("button", { name: "ساخت حساب" }).click();
      await expect(page.getByText("نام باید حداقل ۲ حرف باشد")).toBeVisible();
      await expect(page.getByText("یک ایمیل معتبر وارد کنید")).toBeVisible();
      await expect(page.getByText("رمز عبور باید حداقل ۸ کاراکتر باشد")).toBeVisible();

      // Malformed values.
      await page.locator("#name").fill("ا");
      await page.locator("#email").fill("not-an-email");
      await page.locator("#password").fill("short");
      await page.locator("#confirmPassword").fill("different");
      await page.getByRole("button", { name: "ساخت حساب" }).click();

      await expect(page.getByText("نام باید حداقل ۲ حرف باشد")).toBeVisible();
      await expect(page.getByText("یک ایمیل معتبر وارد کنید")).toBeVisible();
      await expect(page.getByText("رمز عبور باید حداقل ۸ کاراکتر باشد")).toBeVisible();
      await expect(page.getByText("رمزهای عبور یکسان نیستند")).toBeVisible();

      // Password complexity: uppercase required.
      await page.locator("#name").fill("کاربر تست");
      await page.locator("#email").fill("valid@rentino.test");
      await page.locator("#password").fill("alllowercase1");
      await page.locator("#confirmPassword").fill("alllowercase1");
      await page.getByRole("button", { name: "ساخت حساب" }).click();
      await expect(
        page.getByText("حداقل یک حرف بزرگ انگلیسی داشته باشد"),
      ).toBeVisible();

      // Password complexity: digit required.
      await page.locator("#password").fill("ALLUPPERCASE");
      await page.locator("#confirmPassword").fill("ALLUPPERCASE");
      await page.getByRole("button", { name: "ساخت حساب" }).click();
      await expect(page.getByText("حداقل یک عدد داشته باشد")).toBeVisible();

      // Still on the register page; nothing was submitted to the API.
      await expect(page).toHaveURL(/\/register$/);
      await expect(page.locator('p[role="alert"]')).toHaveCount(0);
    });

    test("shows the backend error when the email is already registered", async ({
      page,
    }) => {
      await page.goto("/register");
      await page.locator("#name").fill("کاربر تکراری");
      await page.locator("#email").fill(ACCOUNTS.customer);
      await page.locator("#password").fill(TEST_PASSWORD);
      await page.locator("#confirmPassword").fill(TEST_PASSWORD);
      await page.getByRole("button", { name: "ساخت حساب" }).click();

      const alert = page.locator('p[role="alert"]');
      await expect(alert).toBeVisible();
      await expect(alert).toContainText("این ایمیل قبلاً ثبت شده است");
      await expect(page).toHaveURL(/\/register$/);
    });

    test("links between the login and register pages", async ({ page }) => {
      await page.goto("/register");
      await page.getByRole("link", { name: "ورود", exact: true }).click();
      await expect(page).toHaveURL(/\/login$/);
      await expect(
        page.getByRole("heading", { name: "ورود به حساب کاربری" }),
      ).toBeVisible();

      await page.getByRole("link", { name: "ساخت حساب" }).click();
      await expect(page).toHaveURL(/\/register$/);
      await expect(
        page.getByRole("heading", { name: "ساخت حساب کاربری" }),
      ).toBeVisible();
    });
  });

  test.describe("Login", () => {
    test("logs a seeded customer in and redirects to the customer dashboard", async ({
      page,
    }) => {
      await loginViaUi(page, ACCOUNTS.customer, DEMO_PASSWORD, "customer");

      await expect(page.getByRole("heading", { name: "خوش آمدید" })).toBeVisible();
      await expect(page.locator("aside").getByText("مشتری", { exact: true })).toBeVisible();
      await expect(
        page.locator("aside").getByRole("link", { name: "پرداخت‌ها" }),
      ).toBeVisible();
      await expect(page.locator("aside").getByRole("link", { name: "پروفایل" })).toBeVisible();
    });

    test("logs a seeded provider in and redirects to the provider dashboard", async ({
      page,
    }) => {
      await loginViaUi(page, ACCOUNTS.provider, DEMO_PASSWORD, "provider");

      await expect(
        page.getByRole("heading", { name: "نمای کلی" }).first(),
      ).toBeVisible();
      await expect(
        page.locator("aside").getByText("تأمین‌کننده", { exact: true }),
      ).toBeVisible();
      await expect(
        page.locator("aside").getByRole("link", { name: "سفارش‌ها" }),
      ).toBeVisible();
    });

    test("logs the seeded admin in and redirects to the admin dashboard", async ({
      page,
    }) => {
      await loginViaUi(page, ACCOUNTS.admin, DEMO_PASSWORD, "admin");

      await expect(
        page.getByRole("heading", { name: "نمای کلی پلتفرم" }).first(),
      ).toBeVisible();
      await expect(page.locator("aside").getByText("مدیر", { exact: true })).toBeVisible();
      await expect(
        page.locator("aside").getByRole("link", { name: "مدیریت کاربران" }),
      ).toBeVisible();
      await expect(
        page.locator("aside").getByRole("link", { name: "مدیریت کالاها" }),
      ).toBeVisible();
    });

    test("shows an alert for a wrong password and stays on the login page", async ({
      page,
    }) => {
      await page.goto("/login");
      await page.locator("#email").fill(ACCOUNTS.customer);
      await page.locator("#password").fill("WrongPassword1");
      await page.getByRole("button", { name: "ورود", exact: true }).click();

      const alert = page.locator('p[role="alert"]');
      await expect(alert).toBeVisible();
      await expect(alert).toContainText("ایمیل یا رمز عبور نادرست است");
      await expect(page).toHaveURL(/\/login$/);
      await expect(
        page.getByRole("heading", { name: "ورود به حساب کاربری" }),
      ).toBeVisible();
    });

    test("shows an alert for an unknown email", async ({ page }) => {
      await page.goto("/login");
      await page.locator("#email").fill("nobody@rentino.test");
      await page.locator("#password").fill("SomePassword1");
      await page.getByRole("button", { name: "ورود", exact: true }).click();

      const alert = page.locator('p[role="alert"]');
      await expect(alert).toBeVisible();
      await expect(alert).toContainText("ایمیل یا رمز عبور نادرست است");
      await expect(page).toHaveURL(/\/login$/);
    });

    test("validates the login form client-side", async ({ page }) => {
      await page.goto("/login");
      await page.getByRole("button", { name: "ورود", exact: true }).click();
      await expect(page.getByText("یک ایمیل معتبر وارد کنید")).toBeVisible();
      await expect(page.getByText("رمز عبور را وارد کنید")).toBeVisible();

      await page.locator("#email").fill("bad-email");
      await page.locator("#password").fill("x");
      await page.getByRole("button", { name: "ورود", exact: true }).click();
      await expect(page.getByText("یک ایمیل معتبر وارد کنید")).toBeVisible();
      await expect(page.locator('p[role="alert"]')).toHaveCount(0);
      await expect(page).toHaveURL(/\/login$/);
    });

    test("demo login buttons sign in as each role without the backend", async ({
      page,
    }) => {
      // Customer demo.
      await page.goto("/login");
      await page.getByRole("button", { name: "مشتری", exact: true }).click();
      await page.waitForURL(/\/dashboard\/customer$/);
      await expect(page.getByRole("heading", { name: "خوش آمدید" })).toBeVisible();
      await expect(page.locator("aside").getByText("مشتری", { exact: true })).toBeVisible();
      await logoutViaUi(page);

      // Provider demo.
      await page.goto("/login");
      await page.getByRole("button", { name: "تأمین‌کننده", exact: true }).click();
      await page.waitForURL(/\/dashboard\/provider$/);
      await expect(
        page.getByRole("heading", { name: "نمای کلی" }).first(),
      ).toBeVisible();
      await expect(
        page.locator("aside").getByText("تأمین‌کننده", { exact: true }),
      ).toBeVisible();
      await logoutViaUi(page);

      // Admin demo.
      await page.goto("/login");
      await page.getByRole("button", { name: "مدیر", exact: true }).click();
      await page.waitForURL(/\/dashboard\/admin$/);
      await expect(
        page.getByRole("heading", { name: "نمای کلی پلتفرم" }).first(),
      ).toBeVisible();
      await expect(page.locator("aside").getByText("مدیر", { exact: true })).toBeVisible();
    });
  });

  test.describe("Sessions, route protection & logout", () => {
    test("unauthenticated dashboard visits redirect to login with a next parameter", async ({
      page,
    }) => {
      await page.goto("/dashboard/customer/orders");
      await page.waitForURL(/\/login\?next=/);
      expect(page.url()).toContain(
        `/login?next=${encodeURIComponent("/dashboard/customer/orders")}`,
      );
      await expect(page.locator("#email")).toBeVisible();

      // Logging in then follows `next` back to the requested dashboard page.
      await page.locator("#email").fill(ACCOUNTS.customer);
      await page.locator("#password").fill(DEMO_PASSWORD);
      await page.getByRole("button", { name: "ورود", exact: true }).click();
      await page.waitForURL(/\/dashboard\/customer\/orders$/);
      await expect(
        page.getByRole("heading", { name: "اجاره‌های من", level: 1 }),
      ).toBeVisible();
    });

    test("unauthenticated provider and admin areas redirect to login", async ({
      page,
    }) => {
      await page.goto("/dashboard/provider/gear");
      await page.waitForURL(/\/login\?next=/);
      expect(page.url()).toContain(
        encodeURIComponent("/dashboard/provider/gear"),
      );

      await page.goto("/dashboard/admin/users");
      await page.waitForURL(/\/login\?next=/);
      expect(page.url()).toContain(
        encodeURIComponent("/dashboard/admin/users"),
      );
    });

    test("logged-in users are bounced from other roles' dashboards", async ({
      page,
    }) => {
      await loginViaUi(page, ACCOUNTS.customer, DEMO_PASSWORD, "customer");

      await page.goto("/dashboard/admin");
      await page.waitForURL(/\/dashboard\/customer$/);
      await expect(page.getByRole("heading", { name: "خوش آمدید" })).toBeVisible();

      await page.goto("/dashboard/provider/orders");
      await page.waitForURL(/\/dashboard\/customer$/);
      await expect(page.getByRole("heading", { name: "خوش آمدید" })).toBeVisible();

      await logoutViaUi(page);

      await loginViaUi(page, ACCOUNTS.admin, DEMO_PASSWORD, "admin");
      await page.goto("/dashboard/customer");
      await page.waitForURL(/\/dashboard\/admin$/);
      await expect(
        page.getByRole("heading", { name: "نمای کلی پلتفرم" }).first(),
      ).toBeVisible();
    });

    test("sidebar logout clears the session on the backend and returns home", async ({
      page,
    }) => {
      await loginViaUi(page, ACCOUNTS.customer, DEMO_PASSWORD, "customer");

      // Session is valid before logging out.
      const before = await page.request.get(`${API_BASE}/auth/me`);
      expect(before.status()).toBe(200);

      await logoutViaUi(page);
      // Either the home page or the login page is shown now; never the dashboard.
      expect(new URL(page.url()).pathname === "/" || new URL(page.url()).pathname === "/login").toBe(true);

      // Public navbar is back to the guest state.
      await page.goto("/");
      const header = page.locator("header");
      await expect(header.getByRole("link", { name: "ورود" })).toBeVisible();
      await expect(header.getByRole("link", { name: "شروع کنید" })).toBeVisible();
      await expect(header.getByRole("link", { name: "پنل کاربری" })).toHaveCount(0);

      // Cookies were cleared by the backend logout endpoint.
      const after = await page.request.get(`${API_BASE}/auth/me`);
      expect(after.status()).toBe(401);

      // Protected routes are inaccessible again.
      await page.goto("/dashboard/customer");
      await page.waitForURL(/\/login\?next=/);
    });

    test("navbar user menu exposes profile, dashboard and logout on the public site", async ({
      page,
    }) => {
      await loginViaUi(page, ACCOUNTS.customer, DEMO_PASSWORD, "customer");
      await page.goto("/");

      const header = page.locator("header");
      await expect(header.getByRole("link", { name: "پنل کاربری" })).toBeVisible();
      await expect(header.getByRole("link", { name: "وبلاگ" })).toBeVisible();
      await expect(header.getByRole("link", { name: "تماس با ما" })).toBeVisible();
      await expect(header.getByRole("link", { name: "ورود" })).toHaveCount(0);

      // Open the avatar dropdown.
      await header.locator("button.rounded-full").click();
      await expect(page.getByRole("menuitem", { name: "پروفایل" })).toBeVisible();
      await expect(page.getByText("مشتری", { exact: true }).last()).toBeVisible();

      await page.getByRole("menuitem", { name: "پنل کاربری" }).click();
      await page.waitForURL(/\/dashboard\/customer$/);
      await expect(page.getByRole("heading", { name: "خوش آمدید" })).toBeVisible();

      // Logout from the navbar dropdown on the public site.
      await page.goto("/");
      await page.locator("header button.rounded-full").click();
      await page.getByRole("menuitem", { name: "خروج" }).click();
      await page.waitForURL((url) => url.pathname === "/");
      await expect(page.locator("header").getByRole("link", { name: "ورود" })).toBeVisible();
    });
  });
});
