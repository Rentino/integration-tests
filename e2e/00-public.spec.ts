import { expect, test } from "@playwright/test";
import { isoDay, pickOption } from "./helpers";

test.describe("Public pages (browser E2E)", () => {
  test.describe("Home page", () => {
    test("renders hero, categories, featured gear, blog and FAQ from the live backend", async ({
      page,
    }) => {
      await page.goto("/");

      await expect(page.locator("h1")).toContainText(
        "هر کالایی که لازم دارید",
      );
      await expect(page.getByText("اجاره آسان · تحویل سریع", { exact: true })).toBeVisible();

      // Primary hero CTAs.
      await expect(
        page.locator("section").first().getByRole("link", { name: /جستجوی کالا/ }),
      ).toBeVisible();
      await expect(
        page.locator("section").first().getByRole("link", { name: "تأمین‌کننده شوید" }),
      ).toBeVisible();

      // Categories loaded from the API (not the fallback).
      await expect(
        page.getByRole("heading", { name: "مرور بر اساس دسته‌بندی" }),
      ).toBeVisible();
      const categoryLinks = page.locator('a[href^="/gear?category="]');
      expect(await categoryLinks.count()).toBeGreaterThanOrEqual(4);
      await expect(categoryLinks.filter({ hasText: "دوربین" })).toBeVisible();
      await expect(categoryLinks.filter({ hasText: "کنسول بازی" })).toBeVisible();

      // Platform stats come from the Next server-side fetch, which has a short
      // revalidate window. Categories never change in other suites, while gear
      // counts may reflect slightly stale data after other E2E runs have
      // created listings — accept any persisted value at or above the seed.
      await expect(page.getByText("آگهی فعال")).toBeVisible();
      const statValue = async (label: string): Promise<number> => {
        const dd = page.locator("dt", { hasText: label }).locator("+ dd");
        await expect(dd).toHaveText(/^[۰-۹]+$/);
        return Number(
          (await dd.innerText()).replace(/[۰-۹]/g, (d) =>
            String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)),
          ),
        );
      };
      expect(await statValue("آگهی فعال")).toBeGreaterThanOrEqual(13);
      expect(await statValue("موجود همین حالا")).toBeGreaterThan(0);
      expect(await statValue("دسته‌بندی")).toBe(5);

      // Featured gear section renders cards from the API.
      await expect(
        page.getByRole("heading", { name: "پیشنهاد این هفته" }),
      ).toBeVisible();
      const featuredLinks = page.locator('a.font-display[href^="/gear/"]');
      await expect(featuredLinks.first()).toBeVisible();
      expect(await featuredLinks.count()).toBeGreaterThan(0);

      // Sections that showcase the product.
      await expect(
        page.getByRole("heading", { name: "نحوه کار", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "چرا رنتینو؟" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "اعتماد کاربران رنتینو" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "کالای بلااستفاده‌تان را به درآمد تبدیل کنید." }),
      ).toBeVisible();

      // Blog teasers loaded from the API.
      await expect(
        page.getByRole("heading", { name: "از وبلاگ", exact: true }),
      ).toBeVisible();
      const blogTeasers = page.locator('a[href^="/blog/"]');
      await expect(blogTeasers.first()).toBeVisible();
      await expect(
        page
          .locator(
            'a[href="/blog/how-to-choose-camera"], a[href="/blog/best-consoles-for-party"], a[href="/blog/rahnama-rent-car"]',
          )
          .first(),
      ).toBeVisible();

      // FAQ accordion expands on click.
      await expect(
        page.getByRole("heading", { name: "سوالات متداول" }),
      ).toBeVisible();
      const faqButtons = page.locator("button[data-state]");
      await expect(faqButtons.first()).toBeVisible();
      const faqCount = await faqButtons.count();
      await faqButtons.first().click();
      await expect(faqButtons.first()).toHaveAttribute("data-state", "open");
    });

    test("category tile deep-links to the filtered gear listing", async ({
      page,
    }) => {
      await page.goto("/");
      await page
        .locator('a[href="/gear?category=consoles"]')
        .click();

      await expect(page).toHaveURL(/\/gear\?category=consoles$/);
      await expect(
        page.getByRole("heading", { name: "جستجوی کالا" }),
      ).toBeVisible();

      await expect(
        page.getByRole("link", { name: /پلی‌استیشن ۵/ }).first(),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "ایکس‌باکس سری S" }).first(),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "دوربین نیکون Z6 II" }),
      ).toHaveCount(0);
    });
  });

  test.describe("Gear listing (/gear)", () => {
    test("loads all seeded gear and paginates six per page", async ({
      page,
    }) => {
      await page.goto("/gear");

      await expect(
        page.getByRole("heading", { name: "جستجوی کالا" }),
      ).toBeVisible();
      await expect(page.getByText(/آگهی مطابق فیلترهای شما/)).toContainText(
        "۱۳",
      );

      const cards = page.locator('main a.font-display[href^="/gear/"]');
      await expect(cards).toHaveCount(6);

      await expect(page.getByText("صفحه ۱ از ۳")).toBeVisible();
      await expect(page.getByRole("button", { name: "قبلی" })).toBeDisabled();

      await page.getByRole("button", { name: "بعدی" }).click();
      await expect(page.getByText("صفحه ۲ از ۳")).toBeVisible();
      await expect(cards).toHaveCount(6);
      await expect(page.getByRole("button", { name: "قبلی" })).toBeEnabled();

      await page.getByRole("button", { name: "بعدی" }).click();
      await expect(page.getByText("صفحه ۳ از ۳")).toBeVisible();
      await expect(cards).toHaveCount(1);
      await expect(page.getByRole("button", { name: "بعدی" })).toBeDisabled();

      await page.getByRole("button", { name: "قبلی" }).click();
      await expect(page.getByText("صفحه ۲ از ۳")).toBeVisible();
    });

    test("search input filters by name/brand and updates the URL", async ({
      page,
    }) => {
      await page.goto("/gear");
      const titles = page.locator('main a.font-display[href^="/gear/"]');
      await expect(
        page.locator('main a.font-display[href="/gear/tennis-racket-wilson"]'),
      ).toBeVisible();

      const search = page.getByLabel("جستجوی کالا");
      await search.fill("Nikon");
      await search.press("Enter");

      await expect(page).toHaveURL(/\/gear\?search=Nikon$/);
      await expect(titles).toHaveCount(1);
      await expect(titles.first()).toHaveText("دوربین نیکون Z6 II");
      await expect(
        page.locator('main a.font-display[href="/gear/playstation-5-disc"]'),
      ).toHaveCount(0);

      // Clears the search and restores the full list.
      await search.fill("");
      await search.press("Enter");
      await expect(page).toHaveURL(/\/gear$/);
      await expect(page.locator('main a.font-display[href^="/gear/"]')).toHaveCount(6);
    });

    test("search is normalised for Persian letters and supports deep links", async ({
      page,
    }) => {
      // Deep link with `search` param (as shared by URL) and Arabic yeh/kaf.
      const titles = page.locator('main a.font-display[href^="/gear/"]');
      // Arabic yeh/kaf and ZWNJ differences in the query still match.
      await page.goto("/gear?search=" + encodeURIComponent("پلي استيشن"));
      await expect(page).toHaveURL(/search=/);
      await expect(titles).toHaveCount(1);
      await expect(titles.first()).toHaveText("پلی‌استیشن ۵ (نسخه دیسک‌خور)");

      // `q` is accepted as an alias for `search` and is read by the input.
      await page.goto("/gear?q=" + encodeURIComponent("مک‌بوک"));
      await expect(page.getByLabel("جستجوی کالا")).toHaveValue("مک‌بوک");
      await expect(titles).toHaveCount(1);
      await expect(titles.first()).toHaveText("مک‌بوک ایر M2");

      // Typing into the box and blurring commits the search.
      await page.getByLabel("جستجوی کالا").fill("GoPro");
      await page.getByLabel("جستجوی کالا").blur();
      await expect(page).toHaveURL(/search=GoPro/);
      await expect(titles).toHaveCount(1);
      await expect(titles.first()).toHaveText("دوربین گوپرو Hero 11");
    });

    test("category select filters the list and keeps the category in the URL", async ({
      page,
    }) => {
      await page.goto("/gear");
      await expect(page.locator('main a.font-display[href^="/gear/"]')).toHaveCount(6);

      // Select triggers are rendered in DOM order: category, price, sort.
      const triggers = page.getByRole("combobox");
      await expect(triggers).toHaveCount(3);

      await pickOption(page, triggers.nth(0), "دوربین");

      const titles = page.locator('main a.font-display[href^="/gear/"]');
      await expect(page).toHaveURL(/category=cameras/);
      await expect(page.getByText(/آگهی مطابق فیلترهای شما/)).toContainText(
        "۶",
      );
      await expect(titles).toHaveCount(6);
      await expect(
        page.locator('main a.font-display[href="/gear/canon-eos-r6"]'),
      ).toBeVisible();
      await expect(
        page.locator('main a.font-display[href="/gear/playstation-5-disc"]'),
      ).toHaveCount(0);

      // Switch to bikes.
      await pickOption(page, triggers.nth(0), "دوچرخه");
      await expect(page).toHaveURL(/category=bikes/);
      await expect(titles).toHaveCount(2);
      await expect(titles.filter({ hasText: "دوچرخه شهری سبک" })).toBeVisible();
      await expect(
        page.locator('main a.font-display[href="/gear/canon-eos-r6"]'),
      ).toHaveCount(0);

      // Back to all categories removes the query parameter.
      await pickOption(page, triggers.nth(0), "همه دسته‌بندی‌ها");
      await expect(page).toHaveURL(/\/gear$/);
      await expect(page.locator('main a.font-display[href^="/gear/"]')).toHaveCount(6);
    });

    test("price bucket filter, empty state and reset work", async ({ page }) => {
      await page.goto("/gear");
      const triggers = page.getByRole("combobox");
      await expect(triggers).toHaveCount(3);

      // Lowest bucket holds all seeded items (prices are in Rial).
      await pickOption(page, triggers.nth(1), "تا ۳ میلیون تومان");
      await expect(page.getByText(/آگهی مطابق فیلترهای شما/)).toContainText(
        "۱۳",
      );

      // Highest bucket has no matches -> empty state.
      await pickOption(page, triggers.nth(1), "بالای ۶ میلیون تومان");
      await expect(
        page.getByRole("heading", { name: "کالایی یافت نشد" }),
      ).toBeVisible();
      await expect(page.locator('main a.font-display[href^="/gear/"]')).toHaveCount(0);

      // Reset via the empty-state button restores everything.
      await page.getByRole("button", { name: "حذف فیلترها" }).click();
      await expect(page.locator('main a.font-display[href^="/gear/"]')).toHaveCount(6);
      await expect(page.getByText(/آگهی مطابق فیلترهای شما/)).toContainText(
        "۱۳",
      );

      // Empty state from a search with no matches.
      await page.getByLabel("جستجوی کالا").fill("چیزی-که-وجود-ندارد");
      await page.getByLabel("جستجوی کالا").press("Enter");
      await expect(
        page.getByRole("heading", { name: "کالایی یافت نشد" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "حذف فیلترها" }).click();
      await expect(page).toHaveURL(/\/gear$/);
      await expect(page.getByLabel("جستجوی کالا")).toHaveValue("");
      await expect(page.locator('main a.font-display[href^="/gear/"]')).toHaveCount(6);
    });

    test("sorting reorders results by price and rating", async ({ page }) => {
      await page.goto("/gear");
      const triggers = page.getByRole("combobox");
      const titles = page.locator('main a.font-display[href^="/gear/"]');

      // Cheapest first: tennis racket (900,000 Rial).
      await pickOption(page, triggers.nth(2), "قیمت: کم به زیاد");
      await expect(titles.first()).toHaveText("ست راکت تنیس ویلسون");

      // Most expensive first: Canon EOS R6 (7,000,000 Rial).
      await pickOption(page, triggers.nth(2), "قیمت: زیاد به کم");
      await expect(titles.first()).toHaveText("دوربین کانن EOS R6");

      // Highest rating first keeps all results and returns to first page.
      await pickOption(page, triggers.nth(2), "بیشترین امتیاز");
      await expect(titles).toHaveCount(6);
      await expect(titles.first()).toBeVisible();

      // Picks a specific sort option, then resets with the empty state path.
      await pickOption(page, triggers.nth(2), "پیشنهادی");
      await expect(titles).toHaveCount(6);
    });
  });

  test.describe("Gear details (/gear/[slug])", () => {
    test("shows gear info, specs, provider, reviews and related gear", async ({
      page,
    }) => {
      await page.goto("/gear/nikon-z6-ii");

      await expect(
        page.getByRole("heading", { name: "دوربین نیکون Z6 II", level: 1 }),
      ).toBeVisible();
      await expect(page.getByText("Nikon").first()).toBeVisible();
      await expect(page.getByText("دوربین", { exact: true }).first()).toBeVisible();

      // Description & specifications from the API.
      await expect(
        page.getByRole("heading", { name: "توضیحات", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText(/دوربین فول‌فریم بدون آینه نیکون/),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "مشخصات", exact: true }),
      ).toBeVisible();
      const definitionList = page.locator("dl");
      await expect(definitionList.getByText("فول‌فریم CMOS")).toBeVisible();
      await expect(definitionList.getByText("۲۴ مگاپیکسل")).toBeVisible();
      await expect(definitionList.getByText("Nikon Z")).toBeVisible();

      // Provider card.
      await expect(
        page.getByRole("heading", { name: "تأمین‌کننده", exact: true }),
      ).toBeVisible();
      await expect(page.getByText("علی رضایی")).toBeVisible();
      await expect(page.getByText(/تأمین‌کننده تأییدشده/)).toBeVisible();

      // Seeded review rendered.
      await expect(
        page.getByRole("heading", { name: /نظرات/ }),
      ).toBeVisible();
      await expect(page.getByText("رضا کاظمی").first()).toBeVisible();
      await expect(
        page.getByText(/بدنه تمیز و لنز سالم بود/),
      ).toBeVisible();

      // Related gear section lists same-category items.
      await expect(
        page.getByRole("heading", { name: "کالاهای مشابه" }),
      ).toBeVisible();
      await expect(
        page.locator('main a.font-display[href="/gear/canon-eos-r6"]'),
      ).toBeVisible();
    });

    test("the booked-out seeded gear shows as unavailable", async ({ page }) => {
      // Nikon Z6 II has a CONFIRMED seeded order and stock 1.
      await page.goto("/gear/nikon-z6-ii");
      await expect(page.getByText("در حال حاضر ناموجود")).toBeVisible();
      await expect(page.getByRole("button", { name: "ناموجود" })).toBeDisabled();
    });

    test("shows the booking card with computed total and redirects guests to login", async ({
      page,
    }) => {
      // Fujifilm X-T4 has no active seeded reservation (stock 2).
      await page.goto("/gear/fujifilm-xt4");

      const rentButton = page.getByRole("button", { name: "رزرو کنید" });
      await expect(rentButton).toBeVisible();
      await expect(rentButton).toBeDisabled();

      // 2 days × 4,200,000 Rial = 840,000 Toman.
      await page.locator("#start").fill(isoDay(2));
      await expect(page.locator("#end")).toBeEnabled();
      await page.locator("#end").fill(isoDay(4));

      await expect(page.getByText("جمع کل")).toBeVisible();
      await expect(page.getByText("۸۴۰٬۰۰۰ تومان").first()).toBeVisible();
      await expect(page.getByText("۴۲۰٬۰۰۰ تومان × ۲ روز")).toBeVisible();
      await expect(rentButton).toBeEnabled();

      await rentButton.click();
      await page.waitForURL(/\/login\?next=/);
      await expect(page.locator("#email")).toBeVisible();
    });

    test("shows an empty reviews notice for gear without reviews", async ({
      page,
    }) => {
      // Seeded gear without any reviews (sports category).
      await page.goto("/gear/tennis-racket-wilson");
      await expect(
        page.getByRole("heading", { name: "ست راکت تنیس ویلسون", level: 1 }),
      ).toBeVisible();
      await expect(
        page.getByText(/هنوز نظری ثبت نشده/),
      ).toBeVisible();
    });

    test("unknown gear slug renders the 404 page", async ({ page }) => {
      await page.goto("/gear/invalid-gear-slug");
      await expect(
        page.getByRole("heading", { name: "صفحه پیدا نشد" }),
      ).toBeVisible();
      await expect(page.getByText("خطای ۴۰۴")).toBeVisible();
      await page.getByRole("link", { name: "بازگشت به خانه" }).click();
      await expect(page).toHaveURL(/\/$/);
    });
  });

  test.describe("Blog", () => {
    test("lists seeded posts and opens a post detail", async ({ page }) => {
      await page.goto("/blog");

      await expect(
        page.getByRole("heading", { name: "وبلاگ", level: 1 }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "راهنمای کامل اجاره خودرو در ایران" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "بهترین کنسول‌های بازی برای دورهمی" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "چطور دوربین مناسب پروژه‌تان را انتخاب کنید" }),
      ).toBeVisible();

      await page
        .locator('a[href="/blog/rahnama-rent-car"]')
        .click();
      await expect(page).toHaveURL(/\/blog\/rahnama-rent-car$/);
      await expect(
        page.getByRole("heading", {
          name: "راهنمای کامل اجاره خودرو در ایران",
          level: 1,
        }),
      ).toBeVisible();
      await expect(
        page.getByText(/مهم‌ترین نکته، بررسی بیمه‌نامه/),
      ).toBeVisible();
      await expect(page.getByText("راهنما").first()).toBeVisible();

      await page.getByRole("link", { name: /بازگشت به وبلاگ/ }).click();
      await expect(page).toHaveURL(/\/blog$/);
    });

    test("unknown blog slug renders the not-found notice", async ({ page }) => {
      await page.goto("/blog/no-such-post");
      await expect(
        page.getByRole("heading", { name: "نوشته یافت نشد", level: 1 }),
      ).toBeVisible();
      await expect(
        page.getByText(/ممکن است این نوشته منتشر نشده باشد/),
      ).toBeVisible();
      await page.getByRole("link", { name: "بازگشت به وبلاگ" }).click();
      await expect(page).toHaveURL(/\/blog$/);
    });
  });

  test.describe("Static pages", () => {
    test("about page renders mission, stats and values", async ({ page }) => {
      await page.goto("/about");
      await expect(
        page.getByRole("heading", { name: "درباره رنتینو", level: 1 }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "باور ما" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "دسترسی به‌جای مالکیت" }),
      ).toBeVisible();
    });

    test("how-it-works page explains both journeys", async ({ page }) => {
      await page.goto("/how-it-works");
      await expect(
        page.getByRole("heading", { name: "رنتینو چطور کار می‌کند؟", level: 1 }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "برای اجاره‌کنندگان" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "برای تأمین‌کنندگان" }),
      ).toBeVisible();
      await expect(page.getByText("جستجو و فیلتر")).toBeVisible();
    });

    test("help page expands FAQ accordion and links to contact", async ({
      page,
    }) => {
      await page.goto("/help");
      await expect(
        page.getByRole("heading", { name: "راهنما و پشتیبانی", level: 1 }),
      ).toBeVisible();

      const question = page.getByRole("button", {
        name: "چطور یک سفارش اجاره را لغو کنم؟",
      });
      await question.click();
      await expect(
        page.getByText(/سفارش‌هایی که هنوز توسط تأمین‌کننده تأیید نشده‌اند/),
      ).toBeVisible();

      await page.getByRole("link", { name: "تماس با پشتیبانی" }).click();
      await expect(page).toHaveURL(/\/contact$/);
    });

    test("privacy and terms pages render their content", async ({ page }) => {
      await page.goto("/privacy");
      await expect(
        page.getByRole("heading", { name: "حریم خصوصی", level: 1 }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "اطلاعاتی که جمع‌آوری می‌کنیم" }),
      ).toBeVisible();

      await page.goto("/terms");
      await expect(
        page.getByRole("heading", { name: "شرایط استفاده", level: 1 }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "پرداخت‌ها" }),
      ).toBeVisible();
    });

    test("contact page validates and submits the message form", async ({
      page,
    }) => {
      await page.goto("/contact");
      await expect(
        page.getByRole("heading", { name: "تماس با ما", level: 1 }),
      ).toBeVisible();
      await expect(page.getByText("hello@rentino.ir").first()).toBeVisible();

      // Empty submit surfaces validation errors.
      await page.getByRole("button", { name: "ارسال پیام" }).click();
      await expect(page.getByText("نام باید حداقل ۲ حرف باشد")).toBeVisible();
      await expect(page.getByText("یک ایمیل معتبر وارد کنید").first()).toBeVisible();

      await page.locator("#name").fill("کاربر تست");
      await page.locator("#email").fill("tester@rentino.test");
      await page.locator("#message").fill("سلام، این یک پیام آزمایشی برای پشتیبانی است.");
      await page.getByRole("button", { name: "ارسال پیام" }).click();

      await expect(
        page.getByText("پیام ارسال شد — ظرف یک روز کاری پاسخ می‌دهیم."),
      ).toBeVisible();
      await expect(page.getByText("ممنون — پیام شما ارسال شد.")).toBeVisible();
      await expect(page.locator("#name")).toHaveValue("");
      await expect(page.locator("#message")).toHaveValue("");
    });
  });

  test.describe("Navbar & footer navigation", () => {
    test("navbar exposes guest links and auth CTAs", async ({ page }) => {
      await page.goto("/");

      const nav = page.locator("header nav");
      await expect(nav.getByRole("link", { name: "خانه" })).toBeVisible();
      await expect(nav.getByRole("link", { name: "جستجوی کالا" })).toBeVisible();
      await expect(nav.getByRole("link", { name: "نحوه کار" })).toBeVisible();
      await expect(nav.getByRole("link", { name: "درباره ما" })).toBeVisible();
      await expect(page.locator("header").getByRole("link", { name: "ورود" })).toBeVisible();
      await expect(page.locator("header").getByRole("link", { name: "شروع کنید" })).toBeVisible();

      await nav.getByRole("link", { name: "نحوه کار" }).click();
      await expect(page).toHaveURL(/\/how-it-works$/);
      await expect(
        page.getByRole("heading", { name: "رنتینو چطور کار می‌کند؟" }),
      ).toBeVisible();

      await page.locator("header").getByRole("link", { name: "ورود" }).click();
      await expect(page).toHaveURL(/\/login$/);
      await expect(
        page.getByRole("heading", { name: "ورود به حساب کاربری" }),
      ).toBeVisible();
    });

    test("footer links navigate to support, blog and auth pages", async ({
      page,
    }) => {
      await page.goto("/");
      const footer = page.locator("footer");
      await expect(footer).toBeVisible();
      await expect(footer.getByText("کاوش", { exact: true })).toBeVisible();
      await expect(footer.getByText("حساب کاربری", { exact: true })).toBeVisible();
      await expect(footer.getByText("پشتیبانی", { exact: true })).toBeVisible();

      await footer.getByRole("link", { name: "راهنما و پشتیبانی" }).click();
      await expect(page).toHaveURL(/\/help$/);
      await expect(
        page.getByRole("heading", { name: "راهنما و پشتیبانی" }),
      ).toBeVisible();

      await page.locator("footer").getByRole("link", { name: "وبلاگ" }).click();
      await expect(page).toHaveURL(/\/blog$/);
      await expect(page.getByRole("heading", { name: "وبلاگ" })).toBeVisible();

      await page.locator("footer").getByRole("link", { name: "تماس با ما" }).click();
      await expect(page).toHaveURL(/\/contact$/);

      await page.locator("footer").getByRole("link", { name: "ساخت حساب" }).click();
      await expect(page).toHaveURL(/\/register$/);
      await expect(
        page.getByRole("heading", { name: "ساخت حساب کاربری" }),
      ).toBeVisible();
    });

    test("404 page offers links back to home and gear", async ({ page }) => {
      const response = await page.goto("/this-route-does-not-exist");
      expect(response?.status()).toBe(404);
      await expect(
        page.getByRole("heading", { name: "صفحه پیدا نشد" }),
      ).toBeVisible();
      await page.getByRole("link", { name: "جستجوی کالا" }).click();
      await expect(page).toHaveURL(/\/gear$/);
    });
  });
});
