import { GearAvailability, RentalStatus, Role } from "@prisma/client";
import request from "supertest";
import {
  API,
  createAdmin,
  createCategory,
  createGear,
  expectEnvelope,
  expectError,
  initSuite,
  isoDay,
  loginViaApi,
  registerViaApi,
  type Agent,
  type SuiteContext,
} from "./helpers";

describe("Reviews creation and rating aggregation (API integration)", () => {
  let ctx: SuiteContext;
  let provider: Agent;
  let customer1: Agent;
  let customer2: Agent;
  let customer3: Agent;
  let providerId: string;
  let customer1Id: string;
  let customer2Id: string;
  let customer3Id: string;
  let gearA: any;
  let gearB: any;
  let offset = 10;

  const createOrder = async (agent: Agent, gearItemId: string) => {
    offset += 3;
    const res = await agent
      .post(`${API}/rentals`)
      .send({
        startDate: isoDay(offset),
        endDate: isoDay(offset + 2),
        items: [{ gearItemId }],
      })
      .expect(201);
    return res.body.data;
  };

  const postReview = (agent: Agent, body: Record<string, unknown>) =>
    agent.post(`${API}/reviews`).send(body);

  const comment = "تجربه بسیار خوبی از اجاره این کالا داشتم.";

  beforeAll(async () => {
    ctx = await initSuite();
    await createAdmin(ctx.prisma);

    const p = await registerViaApi(ctx.app, {
      name: "تأمین‌کننده نظر",
      email: "provider@reviews.test",
      role: Role.PROVIDER,
    });
    provider = p.agent;
    providerId = p.user.id;

    const c1 = await registerViaApi(ctx.app, {
      name: "مشتری یک",
      email: "customer1@reviews.test",
      role: Role.CUSTOMER,
    });
    customer1 = c1.agent;
    customer1Id = c1.user.id;

    const c2 = await registerViaApi(ctx.app, {
      name: "مشتری دو",
      email: "customer2@reviews.test",
      role: Role.CUSTOMER,
    });
    customer2 = c2.agent;
    customer2Id = c2.user.id;

    const c3 = await registerViaApi(ctx.app, {
      name: "مشتری سه",
      email: "customer3@reviews.test",
      role: Role.CUSTOMER,
    });
    customer3 = c3.agent;
    customer3Id = c3.user.id;

    const category = await createCategory(ctx.prisma, {
      slug: "cameras",
      name: "دوربین",
    });
    gearA = await createGear(ctx.prisma, {
      providerId,
      categoryId: category.id,
      name: "دوربین نظر",
      pricePerDay: 1_000_000,
      stock: 5,
    });
    gearB = await createGear(ctx.prisma, {
      providerId,
      categoryId: category.id,
      name: "سه‌پایه نظر",
      pricePerDay: 500_000,
      stock: 5,
      availability: GearAvailability.AVAILABLE,
    });
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe("role protection & validation", () => {
    it("only lets authenticated customers post reviews", async () => {
      expectError(
        await request(ctx.app.getHttpServer())
          .post(`${API}/reviews`)
          .send({ gearItemId: gearA.id, rating: 5, comment }),
        401,
      );
      expectError(
        await postReview(provider, {
          gearItemId: gearA.id,
          rating: 5,
          comment,
        }),
        403,
      );
      const admin = (await loginViaApi(ctx.app, "admin-integration@rentino.test"))
        .agent;
      expectError(
        await postReview(admin, { gearItemId: gearA.id, rating: 5, comment }),
        403,
      );
    });

    it("validates rating, comment and ids", async () => {
      const empty = await postReview(customer1, {});
      const body = expectError(empty, 400);
      expect(Object.keys(body.errors)).toEqual(
        expect.arrayContaining(["rating", "comment"]),
      );

      for (const rating of [0, 6, 2.5, "abc"]) {
        const res = await postReview(customer1, {
          gearItemId: gearA.id,
          rating,
          comment,
        });
        expectError(res, 400);
      }

      const shortComment = await postReview(customer1, {
        gearItemId: gearA.id,
        rating: 5,
        comment: "کوتاه",
      });
      expect(expectError(shortComment, 400).errors.comment).toBeDefined();

      const longComment = await postReview(customer1, {
        gearItemId: gearA.id,
        rating: 5,
        comment: "x".repeat(1001),
      });
      expectError(longComment, 400);

      const badIds = await postReview(customer1, {
        gearItemId: "nope",
        gearId: "nope",
        rentalOrderId: "nope",
        rating: 5,
        comment,
      });
      const badIdsBody = expectError(badIds, 400);
      expect(badIdsBody.errors.gearItemId).toBeDefined();
      expect(badIdsBody.errors.gearId).toBeDefined();
      expect(badIdsBody.errors.rentalOrderId).toBeDefined();
    });

    it("requires at least one gear id in the body", async () => {
      const res = await postReview(customer1, { rating: 5, comment });
      expectError(res, 400);
      expect(res.body.message).toBe("شناسه کالا نامعتبر است");
    });

    it("rejects unknown gear", async () => {
      const res = await postReview(customer1, {
        gearItemId: "00000000-0000-4000-8000-000000000000",
        rating: 5,
        comment,
      });
      expectError(res, 404);
      expect(res.body.message).toBe("کالا یافت نشد");
    });
  });

  describe("rental eligibility", () => {
    it("refuses reviews for gear the customer never rented", async () => {
      const res = await postReview(customer1, {
        gearItemId: gearA.id,
        rating: 5,
        comment,
      });
      expectError(res, 403);
      expect(res.body.message).toBe(
        "برای ثبت نظر باید ابتدا این کالا را اجاره کرده باشید",
      );
    });

    it("does not count cancelled rentals as eligible", async () => {
      const order = await createOrder(customer1, gearB.id);
      await customer1
        .patch(`${API}/rentals/${order.id}/cancel`)
        .expect(200);
      const res = await postReview(customer1, {
        gearItemId: gearB.id,
        rating: 4,
        comment,
      });
      expectError(res, 403);
    });

    it("accepts reviews after any non-cancelled rental", async () => {
      // PLACED order is enough to be eligible.
      const order = await createOrder(customer1, gearA.id);
      const res = await postReview(customer1, {
        gearItemId: gearA.id,
        rating: 5,
        comment,
      }).expect(201);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe("نظر شما ثبت شد");
      expect(res.body.data).toEqual(
        expect.objectContaining({
          gearId: gearA.id,
          customerId: customer1Id,
          rating: 5,
          comment,
        }),
      );
      expect(res.body.data.id).toEqual(expect.any(String));
      expect(res.body.data.createdAt).toEqual(expect.any(String));
      expect(res.body.data.customer).toEqual({
        name: "مشتری یک",
        avatarUrl: null,
      });
      expect(res.body.data.gearItemId).toBeUndefined();

      const [gear, orderRow] = await Promise.all([
        ctx.prisma.gearItem.findUniqueOrThrow({ where: { id: gearA.id } }),
        ctx.prisma.rentalOrder.findUniqueOrThrow({ where: { id: order.id } }),
      ]);
      expect(gear.avgRating).toBe(5);
      expect(gear.reviewCount).toBe(1);
      expect(orderRow.status).toBe(RentalStatus.PLACED);
    });

    it("accepts completed/returned histories, the gearId alias and rentalOrderId", async () => {
      const order = await createOrder(customer2, gearA.id);
      await ctx.prisma.rentalOrder.update({
        where: { id: order.id },
        data: { status: RentalStatus.RETURNED },
      });
      const res = await postReview(customer2, {
        gearId: gearA.id,
        rentalOrderId: order.id,
        rating: 2,
        comment: "کیفیت خوب بود ولی دیر تحویل داده شد.",
      }).expect(201);
      expect(res.body.data.gearId).toBe(gearA.id);
      expect(res.body.data.rating).toBe(2);

      const gear = await ctx.prisma.gearItem.findUniqueOrThrow({
        where: { id: gearA.id },
      });
      expect(gear.avgRating).toBe(3.5);
      expect(gear.reviewCount).toBe(2);
    });

    it("refuses a second review from the same customer for the same gear", async () => {
      const res = await postReview(customer1, {
        gearItemId: gearA.id,
        rating: 1,
        comment: "تلاش دوباره برای ثبت نظر تکراری.",
      });
      expectError(res, 409);
      expect(res.body.message).toBe(
        "شما قبلاً برای این کالا نظر ثبت کرده‌اید",
      );
    });

    it("rounds the average rating to 2 decimals and accepts numeric strings", async () => {
      await createOrder(customer3, gearA.id);
      const res = await postReview(customer3, {
        gearItemId: gearA.id,
        rating: "4",
        comment: "امتیاز چهار از پنج برای این کالا.",
      }).expect(201);
      expect(res.body.data.rating).toBe(4);

      const gear = await ctx.prisma.gearItem.findUniqueOrThrow({
        where: { id: gearA.id },
      });
      // (5 + 2 + 4) / 3 = 3.666... -> 3.67
      expect(gear.avgRating).toBe(3.67);
      expect(gear.reviewCount).toBe(3);
    });

    it("keeps per-gear uniqueness independent across listings", async () => {
      await createOrder(customer1, gearB.id);
      const res = await postReview(customer1, {
        gearItemId: gearB.id,
        rating: 4,
        comment: "سه‌پایه محکم و باکیفیت بود.",
      }).expect(201);
      expect(res.body.data.gearId).toBe(gearB.id);

      const [gearA2, gearB2] = await Promise.all([
        ctx.prisma.gearItem.findUniqueOrThrow({ where: { id: gearA.id } }),
        ctx.prisma.gearItem.findUniqueOrThrow({ where: { id: gearB.id } }),
      ]);
      expect(gearA2.reviewCount).toBe(3);
      expect(gearB2.reviewCount).toBe(1);
      expect(gearB2.avgRating).toBe(4);
    });
  });

  describe("reading reviews after creation", () => {
    it("returns reviews for a gear newest first with pagination", async () => {
      const res = await request(ctx.app.getHttpServer())
        .get(`${API}/reviews?gearId=${gearA.id}&page=1&limit=2`)
        .expect(200);
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 2,
        total: 3,
        totalPages: 2,
      });
      expect(res.body.data).toHaveLength(2);
      expect(
        res.body.data.every((r: any) => r.gearId === gearA.id),
      ).toBe(true);
      expect(res.body.data[0].customer.name).toBeTruthy();

      const second = await request(ctx.app.getHttpServer())
        .get(`${API}/reviews?gearId=${gearA.id}&page=2&limit=2`)
        .expect(200);
      expect(second.body.data).toHaveLength(1);
      expect(second.body.meta.page).toBe(2);

      const all = await request(ctx.app.getHttpServer())
        .get(`${API}/reviews?limit=100`)
        .expect(200);
      expect(all.body.meta.total).toBe(4);
    });

    it("reflects the computed rating in gear detail and list responses", async () => {
      const detail = await request(ctx.app.getHttpServer())
        .get(`${API}/gear/${gearA.slug}`)
        .expect(200);
      expect(detail.body.data.avgRating).toBe(3.67);
      expect(detail.body.data.reviewCount).toBe(3);
      expect(detail.body.data.reviews).toHaveLength(3);
      expect(detail.body.data.reviews[0].customer.name).toBeTruthy();
    });
  });
});
