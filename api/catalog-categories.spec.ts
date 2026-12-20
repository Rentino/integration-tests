import { GearAvailability, Role } from "@prisma/client";
import request from "supertest";
import {
  API,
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

describe("Catalog, categories, gear reads & reviews listing (API integration)", () => {
  let ctx: SuiteContext;
  let admin: Agent;
  let provider: Agent;
  let customer: Agent;
  let providerId: string;
  let cameras: any;
  let laptops: any;

  let gearA: any;
  let gearB: any;
  let gearC: any;
  let gearD: any;
  let gearE: any;
  let gearF: any;
  let gearG: any;

  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

  beforeAll(async () => {
    ctx = await initSuite();
    await createAdmin(ctx.prisma, "admin@cat.test", "مدیر اصلی");
    admin = (await loginViaApi(ctx.app, "admin@cat.test")).agent;

    const prov = await registerViaApi(ctx.app, {
      name: "تأمین‌کننده کاتالوگ",
      email: "provider@cat.test",
      role: Role.PROVIDER,
    });
    provider = prov.agent;
    providerId = prov.user.id;

    customer = (
      await registerViaApi(ctx.app, {
        name: "مشتری کاتالوگ",
        email: "customer@cat.test",
        role: Role.CUSTOMER,
      })
    ).agent;

    cameras = await createCategory(ctx.prisma, { slug: "cameras", name: "دوربین" });
    laptops = await createCategory(ctx.prisma, { slug: "laptops", name: "لپ‌تاپ" });

    gearA = await createGear(ctx.prisma, {
      providerId,
      categoryId: cameras.id,
      slug: "alpha-camera",
      name: "Alpha Camera",
      brand: "Nikon",
      pricePerDay: 5_000_000,
      createdAt: daysAgo(3),
    });
    gearB = await createGear(ctx.prisma, {
      providerId,
      categoryId: cameras.id,
      slug: "beta-camera",
      name: "Beta Camera",
      brand: "Canon",
      pricePerDay: 2_000_000,
      createdAt: daysAgo(2),
    });
    gearC = await createGear(ctx.prisma, {
      providerId,
      categoryId: cameras.id,
      slug: "gamma-camera",
      name: "Gamma Camera",
      brand: "Sony",
      description: "این کالا شامل special keyword برای جستجو است.",
      pricePerDay: 8_000_000,
      createdAt: daysAgo(1),
    });
    gearD = await createGear(ctx.prisma, {
      providerId,
      categoryId: cameras.id,
      slug: "delta-camera",
      name: "Delta Camera",
      brand: "Nikon",
      pricePerDay: 3_000_000,
      availability: GearAvailability.MAINTENANCE,
      unavailableReason: "در حال تعمیر",
      createdAt: daysAgo(4),
    });
    gearE = await createGear(ctx.prisma, {
      providerId,
      categoryId: cameras.id,
      slug: "epsilon-camera",
      name: "Epsilon Hidden Camera",
      brand: "Nikon",
      pricePerDay: 1_000_000,
      availability: GearAvailability.UNAVAILABLE,
      unavailableReason: "ناموجود",
      createdAt: daysAgo(5),
    });
    gearF = await createGear(ctx.prisma, {
      providerId,
      categoryId: cameras.id,
      slug: "inactive-camera",
      name: "Inactive Camera",
      brand: "Nikon",
      pricePerDay: 1_500_000,
      isActive: false,
      createdAt: daysAgo(6),
    });
    gearG = await createGear(ctx.prisma, {
      providerId,
      categoryId: laptops.id,
      slug: "laptop-one",
      name: "Laptop One",
      brand: "Asus",
      description: "لپ‌تاپ قدرتمند برای کار و بازی.",
      pricePerDay: 4_000_000,
      createdAt: new Date(Date.now() - 4 * 3_600_000),
    });

    // Rating aggregates drive `rating` / `recommended` sorting and related items.
    await ctx.prisma.gearItem.update({
      where: { id: gearA.id },
      data: { avgRating: 4.5, reviewCount: 3 },
    });
    await ctx.prisma.gearItem.update({
      where: { id: gearB.id },
      data: { avgRating: 4.8, reviewCount: 1 },
    });
    await ctx.prisma.gearItem.update({
      where: { id: gearC.id },
      data: { avgRating: 4.5, reviewCount: 5 },
    });
    await ctx.prisma.gearItem.update({
      where: { id: gearG.id },
      data: { avgRating: 5, reviewCount: 2 },
    });
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe("public categories", () => {
    it("lists categories publicly in creation order", async () => {
      const res = await request(ctx.app.getHttpServer()).get(`${API}/categories`)
        .expect(200);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe("OK");
      expect(res.body.data.map((c: any) => c.slug)).toEqual(["cameras", "laptops"]);
      expect(res.body.data[0]).toEqual(
        expect.objectContaining({
          id: cameras.id,
          name: "دوربین",
          icon: "cameras",
          description: cameras.description,
        }),
      );
      expect(typeof res.body.data[0].createdAt).toBe("string");
    });
  });

  describe("admin category CRUD", () => {
    let created: any;

    it("rejects unauthenticated and non-admin callers", async () => {
      expectError(
        await request(ctx.app.getHttpServer()).post(`${API}/categories`)
          .send({ name: "Unauthorized" }),
        401,
      );
      expectError(
        await customer.post(`${API}/categories`).send({ name: "Nope" }),
        403,
      );
      expectError(
        await provider.post(`${API}/categories`).send({ name: "Nope" }),
        403,
      );
    });

    it("creates a category with an auto-generated slug and messages", async () => {
      const res = await admin
        .post(`${API}/categories`)
        .send({ name: "Drones", icon: "drone", description: "پهپادها" })
        .expect(201);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe("دسته‌بندی ایجاد شد");
      expect(res.body.data).toEqual(
        expect.objectContaining({
          name: "Drones",
          slug: "drones",
          icon: "drone",
          description: "پهپادها",
        }),
      );
      created = res.body.data;
    });

    it("suffixes duplicate auto and explicit slugs", async () => {
      const second = await admin
        .post(`${API}/categories`)
        .send({ name: "Drones" })
        .expect(201);
      expect(second.body.data.slug).toBe("drones-2");
      expect(second.body.data.icon).toBeNull();
      expect(second.body.data.description).toBeNull();

      const third = await admin
        .post(`${API}/categories`)
        .send({ name: "Drones" })
        .expect(201);
      expect(third.body.data.slug).toBe("drones-3");

      const explicit = await admin
        .post(`${API}/categories`)
        .send({ name: "Explicit", slug: "custom-slug" })
        .expect(201);
      expect(explicit.body.data.slug).toBe("custom-slug");
      const explicitDup = await admin
        .post(`${API}/categories`)
        .send({ name: "Explicit 2", slug: "custom-slug" })
        .expect(201);
      expect(explicitDup.body.data.slug).toBe("custom-slug-2");
    });

    it("validates create payloads", async () => {
      const shortName = await admin
        .post(`${API}/categories`)
        .send({ name: "a" });
      expect(expectError(shortName, 400).errors.name).toBeDefined();

      const badType = await admin
        .post(`${API}/categories`)
        .send({ name: 123, slug: 42 });
      const body = expectError(badType, 400);
      expect(Object.keys(body.errors)).toEqual(
        expect.arrayContaining(["name", "slug"]),
      );

      expectError(await admin.post(`${API}/categories`).send({}), 400);
      expectError(
        await admin
          .post(`${API}/categories`)
          .send({ name: "Valid", slug: "x".repeat(81) }),
        400,
      );
    });

    it("updates fields, trims names and slugifies new slugs", async () => {
      const res = await admin
        .put(`${API}/categories/${created.id}`)
        .send({
          name: "  Quadcopters  ",
          slug: "New Slug!",
          icon: "quad",
          description: "توضیح جدید",
        })
        .expect(200);
      expect(res.body.message).toBe("دسته‌بندی به‌روزرسانی شد");
      expect(res.body.data).toEqual(
        expect.objectContaining({
          id: created.id,
          name: "Quadcopters",
          slug: "new-slug",
          icon: "quad",
          description: "توضیح جدید",
        }),
      );

      // Updating its own slug to the same value does not append a suffix.
      const same = await admin
        .put(`${API}/categories/${created.id}`)
        .send({ slug: "new-slug" })
        .expect(200);
      expect(same.body.data.slug).toBe("new-slug");

      // Colliding with another category gets a suffix.
      const collision = await admin
        .put(`${API}/categories/${created.id}`)
        .send({ slug: "cameras" })
        .expect(200);
      expect(collision.body.data.slug).toBe("cameras-2");

      // Partial update keeps other fields.
      const partial = await admin
        .put(`${API}/categories/${created.id}`)
        .send({ name: "Only Name" })
        .expect(200);
      expect(partial.body.data.name).toBe("Only Name");
      expect(partial.body.data.icon).toBe("quad");
    });

    it("reports update validation and missing categories", async () => {
      const invalid = await admin
        .put(`${API}/categories/${created.id}`)
        .send({ name: "x" });
      expect(expectError(invalid, 400).errors.name).toBeDefined();

      expectError(
        await admin
          .put(`${API}/categories/00000000-0000-4000-8000-000000000000`)
          .send({ name: "Ghost" }),
        404,
      );
      expectError(
        await customer.put(`${API}/categories/${created.id}`).send({ name: "No" }),
        403,
      );
    });

    it("deletes an empty category and refuses categories with gear", async () => {
      const empty = await admin
        .post(`${API}/categories`)
        .send({ name: "Temporary" })
        .expect(201);
      const removed = await admin
        .delete(`${API}/categories/${empty.body.data.id}`)
        .expect(200);
      expect(removed.body.message).toBe("دسته‌بندی حذف شد");
      expect(removed.body.data).toBeNull();

      const blocked = await admin.delete(`${API}/categories/${cameras.id}`);
      expectError(blocked, 409);
      expect(blocked.body.message).toContain("آگهی");

      expectError(
        await admin.delete(
          `${API}/categories/00000000-0000-4000-8000-000000000000`,
        ),
        404,
      );
      expectError(
        await customer.delete(`${API}/categories/${created.id}`),
        403,
      );
    });
  });

  describe("public gear catalog", () => {
    const list = (query = "") =>
      request(ctx.app.getHttpServer()).get(`${API}/gear${query}`);

    it("returns only active, non-unavailable listings wrapped in an envelope", async () => {
      const res = await list().expect(200);
      expect(res.body.success).toBe(true);
      const names = res.body.data.map((g: any) => g.name);
      expect(names).toEqual(
        expect.arrayContaining([
          "Alpha Camera",
          "Beta Camera",
          "Gamma Camera",
          "Delta Camera",
          "Laptop One",
        ]),
      );
      expect(names).not.toContain("Epsilon Hidden Camera");
      expect(names).not.toContain("Inactive Camera");
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 20,
        total: 5,
        totalPages: 1,
      });
      // Public responses never leak provider email.
      expect(res.body.data[0].provider.email).toBeUndefined();
    });

    it("includes maintenance items in the public catalog", async () => {
      const res = await list("?search=Delta").expect(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].availability).toBe("MAINTENANCE");
      expect(res.body.data[0].unavailableReason).toBe("در حال تعمیر");
    });

    it("pages results and computes meta", async () => {
      const first = await list("?page=1&limit=2&sort=newest").expect(200);
      expect(first.body.data).toHaveLength(2);
      expect(first.body.meta).toEqual({
        page: 1,
        limit: 2,
        total: 5,
        totalPages: 3,
      });
      const third = await list("?page=3&limit=2&sort=newest").expect(200);
      expect(third.body.data).toHaveLength(1);
      const outOfRange = await list("?page=9&limit=2").expect(200);
      expect(outOfRange.body.data).toEqual([]);
      expect(outOfRange.body.meta.page).toBe(9);
    });

    it("filters by category slug and UUID and returns empty for unknown categories", async () => {
      const bySlug = await list("?category=cameras").expect(200);
      expect(bySlug.body.meta.total).toBe(4);
      const byId = await list(`?category=${laptops.id}`).expect(200);
      expect(byId.body.data.map((g: any) => g.id)).toEqual([gearG.id]);
      const missing = await list("?category=does-not-exist").expect(200);
      expect(missing.body.data).toEqual([]);
      expect(missing.body.meta.total).toBe(0);
    });

    it("searches name, brand and description case-insensitively and supports q", async () => {
      const byName = await list("?search=ALPHA").expect(200);
      expect(byName.body.data.map((g: any) => g.id)).toEqual([gearA.id]);
      const byBrand = await list("?q=canon").expect(200);
      expect(byBrand.body.data.map((g: any) => g.id)).toEqual([gearB.id]);
      const byDescription = await list("?search=special").expect(200);
      expect(byDescription.body.data.map((g: any) => g.id)).toEqual([gearC.id]);
      const trimmed = await list("?search=%20%20").expect(200);
      expect(trimmed.body.meta.total).toBe(5);
    });

    it("filters by brand and price range", async () => {
      const brand = await list("?brand=nikon").expect(200);
      expect(brand.body.data.map((g: any) => g.id).sort()).toEqual(
        [gearA.id, gearD.id].sort(),
      );
      const range = await list("?minPrice=3000000&maxPrice=6000000").expect(200);
      expect(range.body.data.map((g: any) => g.id).sort()).toEqual(
        [gearA.id, gearD.id, gearG.id].sort(),
      );
      const onlyMax = await list("?maxPrice=2500000").expect(200);
      expect(onlyMax.body.data.map((g: any) => g.id)).toEqual([gearB.id]);
      const onlyMin = await list("?minPrice=7000000").expect(200);
      expect(onlyMin.body.data.map((g: any) => g.id)).toEqual([gearC.id]);
      const none = await list("?minPrice=90000000").expect(200);
      expect(none.body.data).toEqual([]);
    });

    it("supports every sort mode", async () => {
      const asc = await list("?sort=price-asc").expect(200);
      expect(asc.body.data.map((g: any) => g.pricePerDay)).toEqual([
        2_000_000, 3_000_000, 4_000_000, 5_000_000, 8_000_000,
      ]);
      const desc = await list("?sort=price-desc").expect(200);
      expect(desc.body.data.map((g: any) => g.pricePerDay)).toEqual([
        8_000_000, 5_000_000, 4_000_000, 3_000_000, 2_000_000,
      ]);
      const rating = await list("?sort=rating").expect(200);
      expect(rating.body.data.map((g: any) => g.id).slice(0, 2)).toEqual([
        gearG.id,
        gearB.id,
      ]);
      const recommended = await list("?sort=recommended").expect(200);
      expect(recommended.body.data.map((g: any) => g.id).slice(0, 2)).toEqual([
        gearG.id,
        gearB.id,
      ]);
      const newest = await list("?sort=newest").expect(200);
      expect(newest.body.data.map((g: any) => g.id).slice(0, 2)).toEqual([
        gearG.id,
        gearC.id,
      ]);
    });

    it("filters by providerId and ignores includeInactive on the public endpoint", async () => {
      const own = await list(`?providerId=${providerId}`).expect(200);
      expect(own.body.meta.total).toBe(5);
      const other = await list(
        "?providerId=00000000-0000-4000-8000-000000000000",
      ).expect(200);
      expect(other.body.data).toEqual([]);
      const includeInactive = await list("?includeInactive=true").expect(200);
      expect(includeInactive.body.meta.total).toBe(5);
    });

    it("validates query parameters", async () => {
      const sort = await list("?sort=invalid");
      expect(expectError(sort, 400).errors.sort).toBeDefined();
      expectError(await list("?minPrice=-1"), 400);
      expectError(await list("?maxPrice=-5"), 400);
      expectError(await list("?page=0"), 400);
      expectError(await list("?page=abc"), 400);
      expectError(await list("?limit=0"), 400);
      expectError(await list("?limit=1.5"), 400);
    });
  });

  describe("gear detail", () => {
    beforeAll(async () => {
      const otherCustomer = await registerViaApi(ctx.app, {
        name: "مشتری دوم",
        email: "customer2@cat.test",
        role: Role.CUSTOMER,
      });
      const customerId = (
        await ctx.prisma.user.findUniqueOrThrow({
          where: { email: "customer@cat.test" },
        })
      ).id;
      await ctx.prisma.review.create({
        data: {
          gearItemId: gearB.id,
          customerId,
          rating: 5,
          comment: "دوربین بسیار خوبی بود و تحویل سریع انجام شد.",
        },
      });
      await ctx.prisma.review.create({
        data: {
          gearItemId: gearB.id,
          customerId: otherCustomer.user.id,
          rating: 4,
          comment: "کیفیت مناسب بود اما کیف حمل نداشت.",
        },
      });
    });

    it("returns detail by slug including reviews and related items", async () => {
      const res = await request(ctx.app.getHttpServer()).get(`${API}/gear/alpha-camera`)
        .expect(200);
      const data = res.body.data;
      expect(data.id).toBe(gearA.id);
      expect(data.specifications).toEqual({});
      expect(data.category).toEqual(
        expect.objectContaining({ slug: "cameras", name: "دوربین" }),
      );
      expect(data.provider).toEqual(
        expect.objectContaining({ id: providerId }),
      );
      expect(data.provider.email).toBeUndefined();
      expect(data.reviews).toBeDefined();
      expect(Array.isArray(data.related)).toBe(true);
      // Related items share the category, exclude the item itself and inactive gear.
      const relatedIds = data.related.map((item: any) => item.id);
      expect(relatedIds).not.toContain(gearA.id);
      expect(relatedIds).not.toContain(gearF.id);
      expect(relatedIds).not.toContain(gearG.id);
      expect(relatedIds).toEqual(
        expect.arrayContaining([gearB.id, gearC.id, gearD.id]),
      );
      expect(data.related[0].id).toBe(gearB.id);
    });

    it("returns detail by UUID and includes reviews with customer info", async () => {
      const res = await request(ctx.app.getHttpServer()).get(`${API}/gear/${gearB.id}`)
        .expect(200);
      expect(res.body.data.slug).toBe("beta-camera");
      expect(res.body.data.reviews).toHaveLength(2);
      expect(res.body.data.reviews[0]).toEqual(
        expect.objectContaining({
          gearId: gearB.id,
          rating: expect.any(Number),
          customer: expect.objectContaining({ name: expect.any(String) }),
        }),
      );
    });

    it("serves maintenance listings but hides unavailable and inactive ones", async () => {
      await request(ctx.app.getHttpServer()).get(`${API}/gear/delta-camera`)
        .expect(200);
      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/gear/epsilon-camera`),
        404,
      );
      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/gear/inactive-camera`),
        404,
      );
    });

    it("returns 404 for unknown slugs and UUIDs", async () => {
      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/gear/does-not-exist`),
        404,
      );
      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/gear/00000000-0000-4000-8000-000000000000`),
        404,
      );
    });
  });

  describe("reviews listing", () => {
    it("lists all reviews paginated with customer summaries", async () => {
      const res = await request(ctx.app.getHttpServer()).get(`${API}/reviews?page=1&limit=1`)
        .expect(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 1,
        total: 2,
        totalPages: 2,
      });
      expect(res.body.data[0].customer.name).toBeTruthy();
    });

    it("filters by gearId", async () => {
      const res = await request(ctx.app.getHttpServer()).get(`${API}/reviews?gearId=${gearB.id}`)
        .expect(200);
      expect(res.body.meta.total).toBe(2);
      expect(
        res.body.data.every((review: any) => review.gearId === gearB.id),
      ).toBe(true);
    });

    it("returns an empty page for unknown gear and validates pagination", async () => {
      const empty = await request(ctx.app.getHttpServer()).get(
          `${API}/reviews?gearId=00000000-0000-4000-8000-000000000000`,
        )
        .expect(200);
      expect(empty.body.data).toEqual([]);
      expect(empty.body.meta.total).toBe(0);

      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/reviews?limit=101`),
        400,
      );
      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/reviews?page=0`),
        400,
      );
    });
  });
});
