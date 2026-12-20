import { GearAvailability, Role } from "@prisma/client";
import request from "supertest";
import {
  API,
  TEST_PASSWORD,
  createAdmin,
  createCategory,
  createGear,
  expectEnvelope,
  expectError,
  initSuite,
  loginViaApi,
  registerViaApi,
  type Agent,
  type SuiteContext,
} from "./helpers";

const validGear = (categoryId: string, overrides: Record<string, unknown> = {}) => ({
  name: "دوربین تست یکپارچه",
  description: "توضیحات کافی برای ثبت کالای تست یکپارچه.",
  categoryId,
  brand: "Canon",
  images: ["/images/cameras.svg"],
  pricePerDay: 7_000_000,
  stock: 3,
  specifications: { حسگر: "فول‌فریم", لنز: "24-70" },
  ...overrides,
});

describe("Provider & admin gear management (API integration)", () => {
  let ctx: SuiteContext;
  let admin: Agent;
  let provider: Agent;
  let provider2: Agent;
  let customer: Agent;
  let providerId: string;
  let provider2Id: string;
  let cameras: any;
  let consoles: any;

  beforeAll(async () => {
    ctx = await initSuite();
    await createAdmin(ctx.prisma);
    admin = (await loginViaApi(ctx.app, "admin-integration@rentino.test")).agent;

    const p1 = await registerViaApi(ctx.app, {
      name: "تأمین‌کننده یک",
      email: "provider1@gear.test",
      role: Role.PROVIDER,
    });
    provider = p1.agent;
    providerId = p1.user.id;

    const p2 = await registerViaApi(ctx.app, {
      name: "تأمین‌کننده دو",
      email: "provider2@gear.test",
      role: Role.PROVIDER,
    });
    provider2 = p2.agent;
    provider2Id = p2.user.id;

    customer = (
      await registerViaApi(ctx.app, {
        name: "مشتری",
        email: "customer@gear.test",
        role: Role.CUSTOMER,
      })
    ).agent;

    cameras = await createCategory(ctx.prisma, { slug: "cameras", name: "دوربین" });
    consoles = await createCategory(ctx.prisma, { slug: "consoles", name: "کنسول بازی" });
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe("role protection", () => {
    it("requires authentication for provider gear routes", async () => {
      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/provider/gear`),
        401,
      );
      expectError(
        await request(ctx.app.getHttpServer())
          .post(`${API}/provider/gear`)
          .send(validGear(cameras.id)),
        401,
      );
    });

    it("keeps customers and admins out of provider routes", async () => {
      expectError(await customer.get(`${API}/provider/gear`), 403);
      expectError(await admin.get(`${API}/provider/gear`), 403);
      expectError(
        await customer
          .post(`${API}/provider/gear`)
          .send(validGear(cameras.id)),
        403,
      );
    });

    it("keeps non-admins out of admin gear routes", async () => {
      expectError(await provider.get(`${API}/admin/gear`), 403);
      expectError(await customer.get(`${API}/admin/gear`), 403);
      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/admin/gear`),
        401,
      );
      expectError(
        await provider
          .patch(`${API}/admin/gear/00000000-0000-4000-8000-000000000000`)
          .send({ isActive: false }),
        403,
      );
    });
  });

  describe("provider creates listings", () => {
    let created: any;

    it("creates a listing with a server-derived slug and trims/normalizes fields", async () => {
      const res = await provider
        .post(`${API}/provider/gear`)
        .send(
          validGear(cameras.id, {
            name: "  دوربین تست یکپارچه  ",
            brand: "  Canon  ",
            description: "  توضیحات کافی برای ثبت کالای تست یکپارچه.  ",
            specifications: { " حسگر ": " فول‌فریم ", لنز: "" },
          }),
        )
        .expect(201);
      expect(res.body.message).toBe("کالا به فهرست شما اضافه شد");
      created = res.body.data;
      expect(created).toEqual(
        expect.objectContaining({
          id: expect.any(String),
          providerId,
          categoryId: cameras.id,
          name: "دوربین تست یکپارچه",
          slug: "دوربین-تست-یکپارچه",
          description: "توضیحات کافی برای ثبت کالای تست یکپارچه.",
          brand: "Canon",
          images: ["/images/cameras.svg"],
          pricePerDay: 7_000_000,
          stock: 3,
          availableStock: 3,
          specifications: { حسگر: "فول‌فریم" },
          availability: GearAvailability.AVAILABLE,
          unavailableReason: null,
          isActive: true,
          avgRating: 0,
          reviewCount: 0,
        }),
      );
      expect(created.provider).toEqual({
        id: providerId,
        name: "تأمین‌کننده یک",
        avatarUrl: null,
      });
      expect(created.provider.email).toBeUndefined();
      expect(created.category).toEqual(
        expect.objectContaining({ slug: "cameras", name: "دوربین" }),
      );
    });

    it("suffixes duplicate slugs and falls back for symbols-only names", async () => {
      const duplicate = await provider
        .post(`${API}/provider/gear`)
        .send(validGear(cameras.id))
        .expect(201);
      expect(duplicate.body.data.slug).toBe("دوربین-تست-یکپارچه-2");

      const symbols = await provider
        .post(`${API}/provider/gear`)
        .send(
          validGear(cameras.id, {
            name: "!!!",
            brand: "   ",
            images: [],
            specifications: undefined,
          }),
        )
        .expect(201);
      expect(symbols.body.data.slug).toBe("listing");
      expect(symbols.body.data.brand).toBeNull();
      expect(symbols.body.data.images).toEqual([]);
      expect(symbols.body.data.specifications).toEqual({});

      const symbols2 = await provider
        .post(`${API}/provider/gear`)
        .send(validGear(cameras.id, { name: "???", images: ["https://cdn.example.com/a.png"] }))
        .expect(201);
      expect(symbols2.body.data.slug).toBe("listing-2");
    });

    it("allows zero stock and coerces numeric strings", async () => {
      const res = await provider
        .post(`${API}/provider/gear`)
        .send(
          validGear(cameras.id, {
            name: "Out of stock",
            stock: "0",
            pricePerDay: "1500000",
            specifications: undefined,
            images: [],
          }),
        )
        .expect(201);
      expect(res.body.data.stock).toBe(0);
      expect(res.body.data.availableStock).toBe(0);
      expect(res.body.data.pricePerDay).toBe(1_500_000);
    });

    it("rejects a non-existent category and invalid category ids", async () => {
      const missing = await provider
        .post(`${API}/provider/gear`)
        .send(validGear("00000000-0000-4000-8000-000000000000"));
      expectError(missing, 400);
      expect(missing.body.message).toContain("دسته‌بندی");

      const invalid = await provider
        .post(`${API}/provider/gear`)
        .send(validGear("not-a-uuid"));
      expect(expectError(invalid, 400).errors.categoryId).toBeDefined();
    });

    it("rejects specification keys outside the category allow-list", async () => {
      const notAllowed = await provider
        .post(`${API}/provider/gear`)
        .send(validGear(cameras.id, { specifications: { نسل: "نهم" } }));
      expectError(notAllowed, 400);
      expect(notAllowed.body.message).toContain("نسل");

      const consolesOk = await provider
        .post(`${API}/provider/gear`)
        .send(
          validGear(consoles.id, {
            name: "کنسول تست",
            specifications: { نسل: "نهم", حافظه: "۱ ترابایت" },
            images: [],
          }),
        )
        .expect(201);
      expect(consolesOk.body.data.specifications).toEqual({
        نسل: "نهم",
        حافظه: "۱ ترابایت",
      });

      const tooMany: Record<string, string> = {};
      for (let i = 0; i < 11; i += 1) {
        tooMany[`حسگر${" ".repeat(i)}`] = "x";
      }
      const tooManyRes = await provider
        .post(`${API}/provider/gear`)
        .send(validGear(cameras.id, { specifications: tooMany }));
      expect(expectError(tooManyRes, 400).errors.specifications).toBeDefined();

      const arraySpecs = await provider
        .post(`${API}/provider/gear`)
        .send(validGear(cameras.id, { specifications: ["a", "b"] }));
      expect(expectError(arraySpecs, 400).errors.specifications).toBeDefined();

      const longValue = await provider
        .post(`${API}/provider/gear`)
        .send(validGear(cameras.id, { specifications: { حسگر: "x".repeat(201) } }));
      expectError(longValue, 400);
    });

    it("validates images, pricing, stock and text lengths", async () => {
      const invalidCases: Array<Record<string, unknown>> = [
        { images: "not-an-array" },
        { images: Array.from({ length: 6 }, (_, i) => `/images/${i}.png`) },
        { images: ["ftp://example.com/a.png"] },
        { images: ["//evil.example.com/a.png"] },
        { images: ["images/relative.png"] },
        { images: [`/images/${"x".repeat(510)}.png`] },
        { pricePerDay: 0 },
        { pricePerDay: -100 },
        { pricePerDay: 10.5 },
        { pricePerDay: "abc" },
        { stock: -1 },
        { stock: 1.5 },
        { name: "a" },
        { name: "x".repeat(121) },
        { description: "a" },
        { description: "x".repeat(2001) },
        { brand: "x".repeat(81) },
      ];
      for (const override of invalidCases) {
        const res = await provider
          .post(`${API}/provider/gear`)
          .send(validGear(cameras.id, override));
        expectError(res, 400);
      }

      const missing = await provider
        .post(`${API}/provider/gear`)
        .send({ name: "x" });
      const body = expectError(missing, 400);
      expect(Object.keys(body.errors)).toEqual(
        expect.arrayContaining(["name", "description", "categoryId", "pricePerDay", "stock"]),
      );
    });
  });

  describe("provider listing & updates", () => {
    let otherGear: any;
    let ownGear: any;

    beforeAll(async () => {
      otherGear = await createGear(ctx.prisma, {
        providerId: provider2Id,
        categoryId: cameras.id,
        slug: "other-provider-gear",
        name: "کالای تأمین‌کننده دیگر",
        pricePerDay: 9_000_000,
      });
      ownGear = await createGear(ctx.prisma, {
        providerId,
        categoryId: cameras.id,
        slug: "own-gear",
        name: "کالای خودم",
        brand: "Nikon",
        pricePerDay: 2_000_000,
        stock: 5,
        availableStock: 3,
      });
    });

    it("lists only the provider's own listings with filters and provider email", async () => {
      const all = await provider.get(`${API}/provider/gear?limit=100`).expect(200);
      expect(all.body.meta.total).toBeGreaterThanOrEqual(6);
      for (const item of all.body.data) {
        expect(item.providerId).toBe(providerId);
        expect(item.provider.email).toBe("provider1@gear.test");
      }
      expect(all.body.data.map((g: any) => g.id)).not.toContain(otherGear.id);

      const other = await provider2.get(`${API}/provider/gear`).expect(200);
      expect(other.body.data.map((g: any) => g.id)).toEqual([otherGear.id]);

      const filtered = await provider
        .get(`${API}/provider/gear?search=خودم&category=cameras&brand=nikon&minPrice=1000000&maxPrice=3000000&sort=price-asc`)
        .expect(200);
      expect(filtered.body.data.map((g: any) => g.id)).toEqual([ownGear.id]);
    });

    it("includes inactive listings by default and excludes them with includeInactive=false", async () => {
      const inactive = await createGear(ctx.prisma, {
        providerId,
        categoryId: cameras.id,
        slug: "inactive-own",
        name: "کالای بایگانی‌شده",
        isActive: false,
      });
      const defaultList = await provider.get(`${API}/provider/gear?limit=100`).expect(200);
      expect(defaultList.body.data.map((g: any) => g.id)).toContain(inactive.id);

      const activeOnly = await provider
        .get(`${API}/provider/gear?includeInactive=false&limit=100`)
        .expect(200);
      expect(activeOnly.body.data.map((g: any) => g.id)).not.toContain(inactive.id);
    });

    it("updates all editable fields and keeps stock availability consistent", async () => {
      const res = await provider
        .put(`${API}/provider/gear/${ownGear.id}`)
        .send({
          name: "  نام تازه  ",
          description: "  توضیح تازه برای کالا.  ",
          brand: "   ",
          images: ["https://cdn.example.com/new.png"],
          pricePerDay: 3_000_000,
          stock: 4,
          categoryId: consoles.id,
          specifications: { نسل: "نهم" },
        })
        .expect(200);
      expect(res.body.message).toBe("کالا با موفقیت به‌روزرسانی شد");
      expect(res.body.data).toEqual(
        expect.objectContaining({
          name: "نام تازه",
          description: "توضیح تازه برای کالا.",
          brand: null,
          images: ["https://cdn.example.com/new.png"],
          pricePerDay: 3_000_000,
          stock: 4,
          // delta -1 applied to the previous availableStock of 3
          availableStock: 2,
          categoryId: consoles.id,
          specifications: { نسل: "نهم" },
        }),
      );

      const noop = await provider
        .put(`${API}/provider/gear/${ownGear.id}`)
        .send({})
        .expect(200);
      expect(noop.body.data.name).toBe("نام تازه");

      const brandEmpty = await provider
        .put(`${API}/provider/gear/${ownGear.id}`)
        .send({ brand: "Sony", images: ["/images/cameras.svg"] })
        .expect(200);
      expect(brandEmpty.body.data.brand).toBe("Sony");

      // Stock increase delta.
      const increased = await provider
        .put(`${API}/provider/gear/${ownGear.id}`)
        .send({ stock: 6 })
        .expect(200);
      expect(increased.body.data.stock).toBe(6);
      expect(increased.body.data.availableStock).toBe(4);
    });

    it("updates availability state, reason and clearing behavior", async () => {
      const maintenance = await provider
        .put(`${API}/provider/gear/${ownGear.id}`)
        .send({ availability: "MAINTENANCE", unavailableReason: "  در حال تعمیر  " })
        .expect(200);
      expect(maintenance.body.data.availability).toBe("MAINTENANCE");
      expect(maintenance.body.data.unavailableReason).toBe("در حال تعمیر");

      // Updating to UNAVAILABLE without a reason keeps the previous one.
      const unavailable = await provider
        .put(`${API}/provider/gear/${ownGear.id}`)
        .send({ availability: "UNAVAILABLE" })
        .expect(200);
      expect(unavailable.body.data.availability).toBe("UNAVAILABLE");
      expect(unavailable.body.data.unavailableReason).toBe("در حال تعمیر");

      const replaced = await provider
        .put(`${API}/provider/gear/${ownGear.id}`)
        .send({ availability: "UNAVAILABLE", unavailableReason: "خراب است" })
        .expect(200);
      expect(replaced.body.data.unavailableReason).toBe("خراب است");

      // Blank reason becomes null when sent with an availability change.
      const blank = await provider
        .put(`${API}/provider/gear/${ownGear.id}`)
        .send({ availability: "UNAVAILABLE", unavailableReason: "   " })
        .expect(200);
      expect(blank.body.data.unavailableReason).toBeNull();

      // A reason without an availability change is ignored.
      await provider
        .put(`${API}/provider/gear/${ownGear.id}`)
        .send({ availability: "MAINTENANCE", unavailableReason: "نیاز به سرویس" })
        .expect(200);
      const ignored = await provider
        .put(`${API}/provider/gear/${ownGear.id}`)
        .send({ unavailableReason: "دلیل بی‌اثر" })
        .expect(200);
      expect(ignored.body.data.availability).toBe("MAINTENANCE");
      expect(ignored.body.data.unavailableReason).toBe("نیاز به سرویس");

      // AVAILABLE always clears the reason.
      await provider
        .put(`${API}/provider/gear/${ownGear.id}`)
        .send({ unavailableReason: "دلیل" })
        .expect(200);
      const available = await provider
        .put(`${API}/provider/gear/${ownGear.id}`)
        .send({ availability: "AVAILABLE" })
        .expect(200);
      expect(available.body.data.availability).toBe("AVAILABLE");
      expect(available.body.data.unavailableReason).toBeNull();
    });

    it("uses the existing category when specs are sent without a categoryId", async () => {
      const valid = await provider
        .put(`${API}/provider/gear/${ownGear.id}`)
        .send({ specifications: { حافظه: "۵۱۲ گیگابایت" } })
        .expect(200);
      expect(valid.body.data.specifications).toEqual({ حافظه: "۵۱۲ گیگابایت" });

      const invalid = await provider
        .put(`${API}/provider/gear/${ownGear.id}`)
        .send({ specifications: { لنز: "24-70" } });
      expectError(invalid, 400);
      expect(invalid.body.message).toContain("لنز");

      const newCategoryInvalid = await provider
        .put(`${API}/provider/gear/${ownGear.id}`)
        .send({ categoryId: cameras.id, specifications: { نسل: "نهم" } });
      expectError(newCategoryInvalid, 400);
    });

    it("reports validation errors, unknown listings and ownership violations", async () => {
      expectError(
        await provider
          .put(`${API}/provider/gear/${ownGear.id}`)
          .send({ categoryId: "00000000-0000-4000-8000-000000000000" }),
        400,
      );
      expectError(
        await provider
          .put(`${API}/provider/gear/${ownGear.id}`)
          .send({ availability: "BROKEN" }),
        400,
      );
      expectError(
        await provider
          .put(`${API}/provider/gear/${ownGear.id}`)
          .send({ pricePerDay: -10 }),
        400,
      );
      expectError(
        await provider
          .put(`${API}/provider/gear/00000000-0000-4000-8000-000000000000`)
          .send({ name: "Ghost" }),
        404,
      );
      const forbidden = await provider
        .put(`${API}/provider/gear/${otherGear.id}`)
        .send({ name: "Hijack" });
      expectError(forbidden, 403);
      expect(forbidden.body.message).toContain("متعلق به شما");
    });

    it("deletes listings without history and archives listings with order history", async () => {
      const disposable = await provider
        .post(`${API}/provider/gear`)
        .send(validGear(cameras.id, { name: "قابل حذف", images: [], specifications: undefined }))
        .expect(201);
      const removed = await provider
        .delete(`${API}/provider/gear/${disposable.body.data.id}`)
        .expect(200);
      expect(removed.body.message).toBe("کالا حذف شد");
      expect(removed.body.data).toEqual({ deleted: true, archived: false });
      expect(
        await ctx.prisma.gearItem.findUnique({
          where: { id: disposable.body.data.id },
        }),
      ).toBeNull();

      const customerRow = await ctx.prisma.user.findUniqueOrThrow({
        where: { email: "customer@gear.test" },
      });
      const order = await ctx.prisma.rentalOrder.create({
        data: {
          customerId: customerRow.id,
          startDate: new Date(Date.now() + 86_400_000),
          endDate: new Date(Date.now() + 2 * 86_400_000),
          totalAmount: 1_000_000,
          items: {
            create: [
              {
                gearItemId: otherGear.id,
                quantity: 1,
                pricePerDay: 9_000_000,
                subtotal: 9_000_000,
              },
            ],
          },
        },
      });
      expect(order.id).toBeTruthy();

      const archived = await provider2
        .delete(`${API}/provider/gear/${otherGear.id}`)
        .expect(200);
      expect(archived.body.data).toEqual({ deleted: false, archived: true });
      const row = await ctx.prisma.gearItem.findUnique({
        where: { id: otherGear.id },
      });
      expect(row?.isActive).toBe(false);

      expectError(
        await provider.delete(
          `${API}/provider/gear/00000000-0000-4000-8000-000000000000`,
        ),
        404,
      );
      const forbidden = await provider.delete(`${API}/provider/gear/${otherGear.id}`);
      expectError(forbidden, 403);
    });
  });

  describe("admin gear oversight", () => {
    it("lists every listing including inactive ones with provider emails", async () => {
      const all = await admin.get(`${API}/admin/gear?limit=100`).expect(200);
      const ids = all.body.data.map((g: any) => g.id);
      // The inactive listing created by the other provider is included.
      const archived = await ctx.prisma.gearItem.findUniqueOrThrow({
        where: { slug: "other-provider-gear" },
      });
      expect(ids).toContain(archived.id);
      expect(all.body.data.find((g: any) => g.id === archived.id).isActive).toBe(false);
      expect(all.body.data[0].provider.email).toBeTruthy();

      const activeOnly = await admin
        .get(`${API}/admin/gear?includeInactive=false&limit=100`)
        .expect(200);
      expect(activeOnly.body.data.every((g: any) => g.isActive === true)).toBe(true);
      expect(activeOnly.body.data.map((g: any) => g.id)).not.toContain(archived.id);

      const filtered = await admin
        .get(`${API}/admin/gear?category=consoles&search=تست&sort=price-desc`)
        .expect(200);
      expect(filtered.body.meta.total).toBeGreaterThanOrEqual(1);
    });

    it("publishes and unpublishes listings", async () => {
      const target = await createGear(ctx.prisma, {
        providerId: provider2Id,
        categoryId: laptopsOrCameras(cameras),
        name: "Admin toggle",
        slug: "admin-toggle",
      });
      const off = await admin
        .patch(`${API}/admin/gear/${target.id}`)
        .send({ isActive: false })
        .expect(200);
      expect(off.body.message).toBe("وضعیت کالا به‌روزرسانی شد");
      expect(off.body.data.isActive).toBe(false);
      expect(off.body.data.provider.email).toBe("provider2@gear.test");

      const on = await admin
        .patch(`${API}/admin/gear/${target.id}`)
        .send({ isActive: true })
        .expect(200);
      expect(on.body.data.isActive).toBe(true);

      const noop = await admin
        .patch(`${API}/admin/gear/${target.id}`)
        .send({})
        .expect(200);
      expect(noop.body.data.isActive).toBe(true);
    });

    it("validates the toggle and reports unknown listings", async () => {
      const target = await ctx.prisma.gearItem.findUniqueOrThrow({
        where: { slug: "admin-toggle" },
      });
      const invalid = await admin
        .patch(`${API}/admin/gear/${target.id}`)
        .send({ isActive: "false" });
      expect(expectError(invalid, 400).errors.isActive).toBeDefined();

      expectError(
        await admin
          .patch(`${API}/admin/gear/00000000-0000-4000-8000-000000000000`)
          .send({ isActive: true }),
        404,
      );
    });
  });
});

function laptopsOrCameras(cameras: any) {
  return cameras.id;
}
