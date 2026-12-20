import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import * as fs from "node:fs";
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
  loginViaUi,
  payOrderViaApi,
  pickOption,
  registerViaApi,
  removeUploadedFile,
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

async function freshUser(
  prefix: string,
  role: "CUSTOMER" | "PROVIDER",
): Promise<FreshUser> {
  const user = await registerViaApi(prefix, role);
  openContexts.push(user.ctx);
  return user;
}

function gearRow(page: Page, text: string) {
  return page.locator("tbody tr").filter({ hasText: text }).first();
}

async function fetchProviderGear(
  ctx: APIRequestContext,
  name: string,
): Promise<any[]> {
  const { status, body } = await apiJson(ctx, "GET", "/provider/gear");
  if (status !== 200) {
    throw new Error(`GET /provider/gear failed: ${status}`);
  }
  return (body.data as any[]).filter((g) => g.name === name);
}

test.describe("Provider dashboard & management flows (browser E2E)", () => {
  test.describe("Overview and inventory", () => {
    test("seeded provider sees dashboard stats, revenue card and incoming orders", async ({
      page,
    }) => {
      await loginViaUi(page, ACCOUNTS.provider, DEMO_PASSWORD, "provider");

      await expect(
        page.getByRole("heading", { name: "نمای کلی", level: 1 }),
      ).toBeVisible();

      for (const label of [
        "کالاهای ثبت‌شده",
        "اجاره‌های فعال",
        "درخواست‌های در انتظار",
        "درآمد کل",
        "میانگین امتیاز",
      ]) {
        await expect(page.getByText(label, { exact: true })).toBeVisible();
      }

      await expect(
        page.getByText("درآمد، ۶ ماه اخیر", { exact: true }),
      ).toBeVisible();

      // Seeded incoming order: customer2's CONFIRMED nikon order.
      await expect(
        page.getByText("سفارش‌های ورودی", { exact: true }),
      ).toBeVisible();
      const orderRow = page
        .locator("tbody tr")
        .filter({ hasText: "دوربین نیکون Z6 II" })
        .first();
      await expect(orderRow).toBeVisible();
      await expect(orderRow).toContainText("رضا کاظمی");
      await expect(
        orderRow.getByText("تأیید شده", { exact: true }),
      ).toBeVisible();

      await page.getByRole("link", { name: "مشاهده همه" }).click();
      await expect(page).toHaveURL(/\/dashboard\/provider\/orders$/);
      await expect(
        page.getByRole("heading", { name: "سفارش‌های ورودی" }),
      ).toBeVisible();
    });

    test("seeded provider inventory lists gear with availability controls", async ({
      page,
    }) => {
      await loginViaUi(page, ACCOUNTS.provider, DEMO_PASSWORD, "provider");
      await gotoSidebar(page, "کالاها", "کالاها");

      await expect(
        page.getByRole("heading", { name: "کالاها", level: 1 }),
      ).toBeVisible();
      await expect(page.getByText("همه آگهی‌ها", { exact: true })).toBeVisible();

      // Seeded available gear owned by provider@.
      const fujiRow = gearRow(page, "دوربین فوجی‌فیلم X-T4");
      await expect(fujiRow).toBeVisible();
      await expect(
        fujiRow.getByRole("checkbox", { name: "موجود بودن کالا" }),
      ).toBeChecked();
      await expect(
        fujiRow.getByText("موجود", { exact: true }),
      ).toBeVisible();
      await expect(
        fujiRow.locator('a[href^="/dashboard/provider/gear/"][href$="/edit"]'),
      ).toBeVisible();
    });

    test("a fresh provider sees empty dashboard and inventory states", async ({
      page,
    }) => {
      const provider = await freshUser("prov-empty", "PROVIDER");
      await loginViaUi(page, provider.email, TEST_PASSWORD, "provider");

      await expect(
        page.getByRole("heading", { name: "نمای کلی", level: 1 }),
      ).toBeVisible();
      for (const label of [
        "کالاهای ثبت‌شده",
        "اجاره‌های فعال",
        "درخواست‌های در انتظار",
        "درآمد کل",
        "میانگین امتیاز",
      ]) {
        await expect(page.getByText(label, { exact: true })).toBeVisible();
      }
      await expect(
        page.getByText("هنوز سفارشی ثبت نشده است."),
      ).toBeVisible();

      await gotoSidebar(page, "کالاها", "کالاها");
      await expect(
        page.getByText("هنوز کالایی ثبت نشده است."),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "اولین کالای خود را اضافه کنید" }),
      ).toBeVisible();

      await gotoSidebar(page, "سفارش‌ها", "سفارش‌های ورودی");
      await expect(
        page.getByText("هنوز سفارشی ثبت نشده است."),
      ).toBeVisible();
      await expect(
        page.getByText("سفارش‌های مشتریان اینجا نمایش داده می‌شود."),
      ).toBeVisible();
    });
  });

  test.describe("Gear management", () => {
    test("provider creates a gear listing through the form after seeing validation errors", async ({
      page,
    }) => {
      const provider = await freshUser("prov-create", "PROVIDER");
      const title = `دوربین تست رابط ${Date.now()}`;
      await loginViaUi(page, provider.email, TEST_PASSWORD, "provider");

      await gotoSidebar(page, "کالاها", "کالاها");
      await page.getByRole("link", { name: "افزودن کالا", exact: true }).click();
      await page.waitForURL(/\/dashboard\/provider\/gear\/new$/);
      await expect(
        page.getByRole("heading", { name: "افزودن کالا", level: 1 }),
      ).toBeVisible();

      // Empty submit surfaces client-side validation errors.
      const submit = page.getByRole("button", {
        name: "افزودن کالا",
        exact: true,
      });
      await submit.click();
      await expect(
        page.getByText("عنوان باید حداقل ۳ کاراکتر باشد"),
      ).toBeVisible();
      await expect(page.getByText("برند را وارد کنید")).toBeVisible();
      await expect(
        page.locator("p.text-danger").filter({ hasText: "یک دسته‌بندی انتخاب کنید" }),
      ).toBeVisible();
      await expect(
        page.getByText("توضیحات باید حداقل ۲۰ کاراکتر باشد"),
      ).toBeVisible();
      await expect(
        page.getByText("قیمت باید بیشتر از صفر باشد"),
      ).toBeVisible();
      await expect(
        page.getByText("آدرس تصویر را وارد کنید"),
      ).toBeVisible();
      await expect(
        page.getByText("نام مشخصه را وارد کنید"),
      ).toBeVisible();
      await expect(
        page.getByText("مقدار مشخصه را وارد کنید"),
      ).toBeVisible();

      // Fill in the listing.
      await page.locator("#title").fill(title);
      await page.locator("#brand").fill("Canon");
      await pickOption(page, page.locator("#categoryId"), "دوربین");
      await page
        .locator("#description")
        .fill("دوربین آینه‌ای سالم با لنز و کیف حمل برای عکاسی و فیلم‌برداری.");
      await page.locator("#pricePerDay").fill("2500000");
      await expect(page.locator("#pricePerDay")).toHaveValue("۲٬۵۰۰٬۰۰۰");
      await page.locator("#stock").fill("3");
      await page
        .locator('input[placeholder^="https://example.com/image.jpg"]')
        .first()
        .fill("/images/cameras.svg");

      // First spec (default row).
      await pickOption(
        page,
        page.getByRole("combobox").filter({ hasText: "انتخاب مشخصه" }).first(),
        "حسگر",
      );
      await page.locator('input[placeholder^="مقدار"]').first().fill("فول‌فریم");

      // Add a second spec row.
      await page.getByRole("button", { name: "افزودن مشخصه" }).click();
      await pickOption(
        page,
        page.getByRole("combobox").filter({ hasText: "انتخاب مشخصه" }).first(),
        "لنز",
      );
      await page.locator('input[placeholder^="مقدار"]').nth(1).fill("24-70mm");

      await submit.click();

      await page.waitForURL(/\/dashboard\/provider\/gear$/, {
        timeout: 30_000,
      });
      await expectToast(page, "کالا به فهرست شما اضافه شد");
      await expect(
        page.getByRole("heading", { name: "کالاها", level: 1 }),
      ).toBeVisible();

      const row = gearRow(page, title);
      await expect(row).toBeVisible();
      await expect(row).toContainText("Canon");
      await expect(row).toContainText("۲۵۰٬۰۰۰ تومان");
      await expect(row).toContainText("۳");
      await expect(row.getByText("موجود", { exact: true })).toBeVisible();

      // Backend stored the listing with its specs and image.
      const created = await fetchProviderGear(provider.ctx, title);
      expect(created).toHaveLength(1);
      expect(created[0].brand).toBe("Canon");
      expect(created[0].pricePerDay).toBe(2_500_000);
      expect(created[0].stock).toBe(3);
      expect(created[0].images).toEqual(["/images/cameras.svg"]);
      expect(created[0].specifications).toEqual({
        "حسگر": "فول‌فریم",
        لنز: "24-70mm",
      });
      expect(created[0].category?.slug).toBe("cameras");
      expect(created[0].slug).toBeTruthy();
    });

    test("provider edits an existing listing from the inventory table", async ({
      page,
    }) => {
      const provider = await freshUser("prov-edit", "PROVIDER");
      const gear = await createGearViaApi(provider.ctx, {
        name: `کالای ویرایش ${Date.now()}`,
        brand: "OldBrand",
        categorySlug: "laptops",
        pricePerDay: 3_000_000,
        stock: 2,
        specifications: { "پردازنده": "Core i7" },
      });
      const newTitle = `لپ‌تاپ ویرایش‌شده ${Date.now()}`;
      await loginViaUi(page, provider.email, TEST_PASSWORD, "provider");

      await gotoSidebar(page, "کالاها", "کالاها");
      const row = gearRow(page, gear.name);
      await expect(row).toBeVisible();
      await row
        .locator(`a[href="/dashboard/provider/gear/${gear.id}/edit"]`)
        .click();

      await page.waitForURL(
        new RegExp(`/dashboard/provider/gear/${gear.id}/edit$`),
      );
      await expect(
        page.getByRole("heading", { name: "ویرایش کالا", level: 1 }),
      ).toBeVisible();

      // Form is prefilled from the listing.
      await expect(page.locator("#title")).toHaveValue(gear.name);
      await expect(page.locator("#brand")).toHaveValue("OldBrand");
      await expect(page.locator("#pricePerDay")).toHaveValue("۳٬۰۰۰٬۰۰۰");
      await expect(page.locator("#stock")).toHaveValue("2");
      await expect(page.locator('input[placeholder^="مقدار"]').first()).toHaveValue(
        "Core i7",
      );

      await page.locator("#title").fill(newTitle);
      await page.locator("#brand").fill("NewBrand");
      await page.locator("#pricePerDay").fill("1500000");
      await expect(page.locator("#pricePerDay")).toHaveValue("۱٬۵۰۰٬۰۰۰");
      await page.locator("#stock").fill("4");

      await page.getByRole("button", { name: "ذخیره تغییرات" }).click();

      await page.waitForURL(/\/dashboard\/provider\/gear$/, {
        timeout: 30_000,
      });
      await expectToast(page, "کالا با موفقیت به‌روزرسانی شد");

      const updatedRow = gearRow(page, newTitle);
      await expect(updatedRow).toBeVisible();
      await expect(updatedRow).toContainText("NewBrand");
      await expect(updatedRow).toContainText("۱۵۰٬۰۰۰ تومان");
      await expect(updatedRow).toContainText("۴");

      const updated = await fetchProviderGear(provider.ctx, newTitle);
      expect(updated).toHaveLength(1);
      expect(updated[0].id).toBe(gear.id);
      expect(updated[0].brand).toBe("NewBrand");
      expect(updated[0].pricePerDay).toBe(1_500_000);
      expect(updated[0].stock).toBe(4);
      expect(updated[0].specifications).toEqual({ "پردازنده": "Core i7" });
    });

    test("edit page shows a not-found message for an unknown gear id", async ({
      page,
    }) => {
      const provider = await freshUser("prov-edit404", "PROVIDER");
      await loginViaUi(page, provider.email, TEST_PASSWORD, "provider");

      await page.goto(
        "/dashboard/provider/gear/00000000-0000-4000-8000-000000000000/edit",
      );
      await expect(page.getByText("کالا یافت نشد.")).toBeVisible();
    });

    test("provider toggles availability off and back on; public catalog follows", async ({
      page,
    }) => {
      const provider = await freshUser("prov-avail", "PROVIDER");
      const gear = await createGearViaApi(provider.ctx, {
        name: `کالای موجودی ${Date.now()}`,
        categorySlug: "cameras",
        stock: 1,
      });
      await loginViaUi(page, provider.email, TEST_PASSWORD, "provider");

      await gotoSidebar(page, "کالاها", "کالاها");
      const row = gearRow(page, gear.name);
      await expect(row).toBeVisible();

      const checkbox = row.getByRole("checkbox", {
        name: "موجود بودن کالا",
      });
      await expect(checkbox).toBeChecked();
      await expect(row.getByText("موجود", { exact: true })).toBeVisible();

      // Mark as unavailable.
      await checkbox.click();
      await expectToast(page, "کالا ناموجود شد");
      await expect(row.getByText("در تعمیر", { exact: true })).toBeVisible();
      await expect(checkbox).not.toBeChecked();

      let stored = await fetchProviderGear(provider.ctx, gear.name);
      expect(stored[0].availability).toBe("UNAVAILABLE");
      const hiddenPublic = await apiJson(
        provider.ctx,
        "GET",
        `/gear/${gear.slug}`,
      );
      expect(hiddenPublic.status).toBe(404);

      // Make it available again.
      await checkbox.click();
      await expectToast(page, "کالا دوباره موجود شد");
      await expect(row.getByText("موجود", { exact: true })).toBeVisible();
      await expect(checkbox).toBeChecked();

      stored = await fetchProviderGear(provider.ctx, gear.name);
      expect(stored[0].availability).toBe("AVAILABLE");
      const publicDetail = await apiJson(
        provider.ctx,
        "GET",
        `/gear/${gear.slug}`,
      );
      expect(publicDetail.status).toBe(200);
    });

    test("provider deletes a listing after confirming the dialog", async ({
      page,
    }) => {
      const provider = await freshUser("prov-delete", "PROVIDER");
      const gear = await createGearViaApi(provider.ctx, {
        name: `کالای حذف ${Date.now()}`,
        categorySlug: "sports",
        stock: 1,
      });
      await loginViaUi(page, provider.email, TEST_PASSWORD, "provider");

      await gotoSidebar(page, "کالاها", "کالاها");
      const row = gearRow(page, gear.name);
      await expect(row).toBeVisible();

      // Open the dialog and cancel first: nothing is deleted.
      await row.locator('button:not([role="checkbox"])').click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByText("این کالا حذف شود؟", { exact: true }),
      ).toBeVisible();
      await dialog.getByRole("button", { name: "انصراف" }).click();
      await expect(dialog).toBeHidden();
      await expect(row).toBeVisible();

      // Confirm the deletion.
      await row.locator('button:not([role="checkbox"])').click();
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "حذف", exact: true }).click();
      await expectToast(page, "کالا از فهرست کالاها حذف شد");
      await expect(dialog).toBeHidden();
      await expect(gearRow(page, gear.name)).toHaveCount(0);
      await expect(page.getByText("هنوز کالایی ثبت نشده است.")).toBeVisible();

      const remaining = await fetchProviderGear(provider.ctx, gear.name);
      expect(remaining).toHaveLength(0);
    });

    test("provider uploads an image in the gear form and rejects non-image files", async ({
      page,
    }, testInfo) => {
      const provider = await freshUser("prov-upload", "PROVIDER");
      const title = `کالای آپلود ${Date.now()}`;
      const notImage = testInfo.outputPath("notes.txt");
      const image = testInfo.outputPath("upload.png");
      fs.writeFileSync(notImage, "this is not an image");
      fs.writeFileSync(
        image,
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
          "base64",
        ),
      );

      let uploadedUrl = "";
      try {
        await loginViaUi(page, provider.email, TEST_PASSWORD, "provider");
        await page.goto("/dashboard/provider/gear/new");
        await expect(
          page.getByRole("heading", { name: "افزودن کالا", level: 1 }),
        ).toBeVisible();

        const fileInput = page.locator('input[type="file"]');
        const imageUrlInput = page
          .locator('input[placeholder^="https://example.com/image.jpg"]')
          .first();

        // Non-image upload is rejected client-side.
        await fileInput.setInputFiles(notImage);
        await expectToast(page, "فقط فایل تصویر می‌توانید آپلود کنید");
        await expect(imageUrlInput).toHaveValue("");

        // Real image upload fills the URL input with the backend path.
        await fileInput.setInputFiles(image);
        await expectToast(page, "تصویر آپلود شد");
        await expect(imageUrlInput).toHaveValue(/^\/uploads\/.+\.png$/);
        uploadedUrl = await imageUrlInput.inputValue();

        // Submit the form using the uploaded image.
        await page.locator("#title").fill(title);
        await page.locator("#brand").fill("UploadBrand");
        await pickOption(page, page.locator("#categoryId"), "دوربین");
        await page
          .locator("#description")
          .fill("کالای ساخته‌شده با تصویر آپلودشده برای تست یکپارچه.");
        await page.locator("#pricePerDay").fill("1200000");
        await page.locator("#stock").fill("1");
        await pickOption(
          page,
          page
            .getByRole("combobox")
            .filter({ hasText: "انتخاب مشخصه" })
            .first(),
          "حسگر",
        );
        await page.locator('input[placeholder^="مقدار"]').first().fill("APS-C");
        await page
          .getByRole("button", { name: "افزودن کالا", exact: true })
          .click();

        await page.waitForURL(/\/dashboard\/provider\/gear$/, {
          timeout: 30_000,
        });
        await expectToast(page, "کالا به فهرست شما اضافه شد");

        const created = await fetchProviderGear(provider.ctx, title);
        expect(created).toHaveLength(1);
        expect(created[0].images).toEqual([uploadedUrl]);

        // Clean the created listing from the shared test database.
        const removed = await apiJson(
          provider.ctx,
          "DELETE",
          `/provider/gear/${created[0].id}`,
        );
        expect(removed.status).toBe(200);
      } finally {
        if (uploadedUrl) {
          removeUploadedFile(uploadedUrl);
        }
      }
    });
  });

  test.describe("Orders", () => {
    test("provider confirms a placed order, hands it over after payment and awaits customer return", async ({
      page,
    }) => {
      const provider = await freshUser("prov-orders", "PROVIDER");
      const customer = await freshUser("prov-orders-cust", "CUSTOMER");
      const gear = await createGearViaApi(provider.ctx, {
        name: `کالای سفارش ${Date.now()}`,
        categorySlug: "consoles",
        pricePerDay: 1_200_000,
        stock: 1,
      });
      const order = await createOrderViaApi(customer.ctx, gear.id, 210, 212);

      await loginViaUi(page, provider.email, TEST_PASSWORD, "provider");
      await gotoSidebar(page, "سفارش‌ها", "سفارش‌های ورودی");

      let row = page.locator("tbody tr").filter({ hasText: order.id });
      await expect(row).toBeVisible();
      await expect(row).toContainText(gear.name);
      await expect(row).toContainText(customer.name);
      // 2 days × 1,200,000 Rial = 240,000 Toman.
      await expect(row).toContainText("۲۴۰٬۰۰۰ تومان");
      await expect(row.getByText("ثبت‌شده", { exact: true })).toBeVisible();

      // PLACED -> CONFIRMED.
      await row.getByRole("button", { name: "تأیید", exact: true }).click();
      await expectToast(page, "سفارش با موفقیت به‌روز شد.");
      await expect(row.getByText("تأیید شده", { exact: true })).toBeVisible();
      await expect(
        row.getByRole("button", { name: "تأیید", exact: true }),
      ).toHaveCount(0);
      await expect(row.getByText("بدون اقدام", { exact: true })).toBeVisible();

      // Customer pays; provider reloads and hands over the item.
      await payOrderViaApi(customer.ctx, order.id, true);
      await page.reload();
      await expect(
        page.getByRole("heading", { name: "سفارش‌های ورودی" }),
      ).toBeVisible();
      row = page.locator("tbody tr").filter({ hasText: order.id });
      await expect(row.getByText("پرداخت شده", { exact: true })).toBeVisible();
      await row.getByRole("button", { name: "ثبت تحویل" }).click();
      await expectToast(page, "سفارش با موفقیت به‌روز شد.");
      await expect(
        row.getByText("تحویل گرفته‌شده", { exact: true }),
      ).toBeVisible();
      await expect(
        row.getByText("در انتظار تأیید مشتری", { exact: true }),
      ).toBeVisible();

      // After the customer confirms the return the provider has no action left.
      const returned = await apiJson(
        customer.ctx,
        "PATCH",
        `/rentals/${order.id}/return`,
      );
      expect(returned.status).toBe(200);
      await page.reload();
      row = page.locator("tbody tr").filter({ hasText: order.id });
      await expect(
        row.getByText("بازگردانده‌شده", { exact: true }),
      ).toBeVisible();
      await expect(row.getByText("بدون اقدام", { exact: true })).toBeVisible();

      // Orders list via API reflects the final RETURNED status.
      const listed = await apiJson(provider.ctx, "GET", "/provider/orders");
      expect(listed.status).toBe(200);
      const stored = (listed.body.data as any[]).find(
        (o) => o.id === order.id,
      );
      expect(stored.status).toBe("RETURNED");
    });
  });

  test.describe("Profile", () => {
    test("provider updates their profile name", async ({ page }) => {
      const provider = await freshUser("prov-profile", "PROVIDER");
      const newName = `تأمین‌کننده جدید ${Date.now().toString().slice(-6)}`;
      await loginViaUi(page, provider.email, TEST_PASSWORD, "provider");

      await gotoSidebar(page, "پروفایل", /^پروفایل$/);
      await expect(page.getByText("پروفایل شما", { exact: true })).toBeVisible();
      await expect(page.locator("#name")).toHaveValue(provider.name);
      await expect(page.locator("#email")).toHaveValue(provider.email);
      await expect(page.locator("#email")).toBeDisabled();

      await page.locator("#name").fill(newName);
      await page.getByRole("button", { name: "ذخیره تغییرات" }).click();
      await expectToast(page, "پروفایل به‌روزرسانی شد");

      const me = await page.request.get(`${API_BASE}/auth/me`);
      expect(me.status()).toBe(200);
      const body = await me.json();
      expect(body.data.name).toBe(newName);
      expect(body.data.role).toBe("PROVIDER");

      await page.reload();
      await expect(page.locator("#name")).toHaveValue(newName);
    });
  });
});
