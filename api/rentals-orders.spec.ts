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

describe("Rentals, provider orders & admin rentals (API integration)", () => {
  let ctx: SuiteContext;
  let admin: Agent;
  let provider1: Agent;
  let provider2: Agent;
  let customer1: Agent;
  let customer2: Agent;
  let provider1Id: string;
  let provider2Id: string;
  let customer1Id: string;
  let customer2Id: string;
  let categoryId: string;

  let pricingGear: any;
  let pricingGear2: any;

  const createRental = (
    agent: Agent,
    body: Record<string, unknown>,
  ) => agent.post(`${API}/rentals`).send(body);

  const bookingBody = (
    items: Array<{ gearItemId?: string; gearId?: string; quantity?: number }>,
    startOffset: number,
    endOffset: number,
    extra: Record<string, unknown> = {},
  ) => ({
    startDate: isoDay(startOffset),
    endDate: isoDay(endOffset),
    items,
    ...extra,
  });

  beforeAll(async () => {
    ctx = await initSuite();
    await createAdmin(ctx.prisma);
    admin = (await loginViaApi(ctx.app, "admin-integration@rentino.test")).agent;

    const p1 = await registerViaApi(ctx.app, {
      name: "تأمین‌کننده اول",
      email: "provider1@rentals.test",
      role: Role.PROVIDER,
    });
    provider1 = p1.agent;
    provider1Id = p1.user.id;

    const p2 = await registerViaApi(ctx.app, {
      name: "تأمین‌کننده دوم",
      email: "provider2@rentals.test",
      role: Role.PROVIDER,
    });
    provider2 = p2.agent;
    provider2Id = p2.user.id;

    const c1 = await registerViaApi(ctx.app, {
      name: "مشتری اول",
      email: "customer1@rentals.test",
      role: Role.CUSTOMER,
    });
    customer1 = c1.agent;
    customer1Id = c1.user.id;

    const c2 = await registerViaApi(ctx.app, {
      name: "مشتری دوم",
      email: "customer2@rentals.test",
      role: Role.CUSTOMER,
    });
    customer2 = c2.agent;
    customer2Id = c2.user.id;

    categoryId = (
      await createCategory(ctx.prisma, { slug: "cameras", name: "دوربین" })
    ).id;

    pricingGear = await createGear(ctx.prisma, {
      providerId: provider1Id,
      categoryId,
      slug: "pricing-gear",
      name: "دوربین قیمت‌گذاری",
      pricePerDay: 2_000_000,
      stock: 5,
    });
    pricingGear2 = await createGear(ctx.prisma, {
      providerId: provider1Id,
      categoryId,
      slug: "pricing-gear-2",
      name: "سه‌پایه",
      pricePerDay: 5_000_000,
      stock: 5,
    });
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe("role protection", () => {
    it("protects customer rental routes", async () => {
      const body = bookingBody([{ gearItemId: pricingGear.id }], 10, 12);
      expectError(
        await request(ctx.app.getHttpServer())
          .post(`${API}/rentals`)
          .send(body),
        401,
      );
      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/rentals`),
        401,
      );
      expectError(
        await request(ctx.app.getHttpServer()).patch(`${API}/rentals/${pricingGear.id}/cancel`),
        401,
      );
      expectError(await provider1.post(`${API}/rentals`).send(body), 403);
      expectError(await provider1.get(`${API}/rentals`), 403);
      expectError(await admin.post(`${API}/rentals`).send(body), 403);
      expectError(await admin.get(`${API}/rentals`), 403);
    });

    it("protects provider order routes", async () => {
      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/provider/orders`),
        401,
      );
      expectError(await customer1.get(`${API}/provider/orders`), 403);
      expectError(await admin.get(`${API}/provider/orders`), 403);
      expectError(
        await customer1
          .patch(`${API}/provider/orders/00000000-0000-4000-8000-000000000000`)
          .send({ status: RentalStatus.CONFIRMED }),
        403,
      );
    });

    it("protects admin rental routes", async () => {
      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/admin/rentals`),
        401,
      );
      expectError(await customer1.get(`${API}/admin/rentals`), 403);
      expectError(await provider1.get(`${API}/admin/rentals`), 403);
    });
  });

  describe("creating rental orders", () => {
    it("validates the payload", async () => {
      const empty = await createRental(customer1, {});
      const body = expectError(empty, 400);
      expect(Object.keys(body.errors)).toEqual(
        expect.arrayContaining(["startDate", "endDate", "items"]),
      );

      const emptyItems = await createRental(customer1, {
        startDate: isoDay(10),
        endDate: isoDay(12),
        items: [],
      });
      expect(expectError(emptyItems, 400).errors.items.join(" ")).toContain(
        "حداقل یک کالا",
      );

      const badItems = await createRental(customer1, {
        startDate: isoDay(10),
        endDate: isoDay(12),
        items: [{ gearItemId: "not-a-uuid", quantity: 0 }],
      });
      const badItemsBody = expectError(badItems, 400);
      expect(badItemsBody.errors["items.0.gearItemId"]).toBeDefined();
      expect(badItemsBody.errors["items.0.quantity"]).toBeDefined();

      const tooMany = await createRental(
        customer1,
        bookingBody([{ gearItemId: pricingGear.id, quantity: 21 }], 10, 12),
      );
      expect(expectError(tooMany, 400).errors["items.0.quantity"]).toBeDefined();

      const badDates = await createRental(customer1, {
        startDate: "not-a-date",
        endDate: "2026-99-99",
        items: [{ gearItemId: pricingGear.id }],
      });
      const badDatesBody = expectError(badDates, 400);
      expect(badDatesBody.errors.startDate).toBeDefined();
      expect(badDatesBody.errors.endDate).toBeDefined();

      const longNotes = await createRental(
        customer1,
        bookingBody([{ gearItemId: pricingGear.id }], 10, 12, {
          notes: "x".repeat(501),
        }),
      );
      expectError(longNotes, 400);
    });

    it("rejects same-day and reversed date ranges", async () => {
      const sameDay = await createRental(
        customer1,
        bookingBody([{ gearItemId: pricingGear.id }], 10, 10),
      );
      expectError(sameDay, 400);
      expect(sameDay.body.message).toBe("تاریخ بازگشت باید بعد از تاریخ تحویل باشد");

      const reversed = await createRental(
        customer1,
        bookingBody([{ gearItemId: pricingGear.id }], 12, 10),
      );
      expectError(reversed, 400);
      expect(reversed.body.message).toBe("تاریخ بازگشت باید بعد از تاریخ تحویل باشد");
    });

    it("rejects missing gear ids, duplicates and inactive listings", async () => {
      const missingId = await createRental(
        customer1,
        bookingBody([{ quantity: 1 }], 10, 12),
      );
      expectError(missingId, 400);
      expect(missingId.body.message).toBe("شناسه کالا نامعتبر است");

      const duplicate = await createRental(
        customer1,
        bookingBody(
          [
            { gearItemId: pricingGear.id },
            { gearItemId: pricingGear.id, quantity: 2 },
          ],
          10,
          12,
        ),
      );
      expectError(duplicate, 400);
      expect(duplicate.body.message).toBe("کالای تکراری در سفارش مجاز نیست");

      const unknown = await createRental(
        customer1,
        bookingBody(
          [{ gearItemId: "00000000-0000-4000-8000-000000000000" }],
          10,
          12,
        ),
      );
      expectError(unknown, 400);
      expect(unknown.body.message).toBe("کالای انتخابی در دسترس نیست");

      const inactive = await createGear(ctx.prisma, {
        providerId: provider1Id,
        categoryId,
        name: "کالای غیرفعال",
        isActive: false,
      });
      const inactiveRes = await createRental(
        customer1,
        bookingBody([{ gearItemId: inactive.id }], 10, 12),
      );
      expectError(inactiveRes, 400);
      expect(inactiveRes.body.message).toBe("کالای انتخابی در دسترس نیست");
    });

    it("recomputes prices, supports gearId alias, quantity defaults and notes trimming", async () => {
      const res = await createRental(
        customer1,
        bookingBody(
          [
            { gearItemId: pricingGear.id, quantity: 2 },
            { gearId: pricingGear2.id },
          ],
          10,
          13,
          { notes: "  توضیح سفارش  " },
        ),
      ).expect(201);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe("سفارش با موفقیت ثبت شد");
      const order = res.body.data;
      expect(order).toEqual(
        expect.objectContaining({
          customerId: customer1Id,
          status: RentalStatus.PLACED,
          startDate: isoDay(10),
          endDate: isoDay(13),
          totalAmount: 27_000_000,
          notes: "توضیح سفارش",
          payment: null,
          gearTitle: "دوربین قیمت‌گذاری",
          customerName: "مشتری اول",
        }),
      );
      expect(order.customer).toEqual({
        id: customer1Id,
        name: "مشتری اول",
        avatarUrl: null,
      });
      expect(order.customer.email).toBeUndefined();
      expect(order.items).toHaveLength(2);
      expect(order.items[0]).toEqual(
        expect.objectContaining({
          gearItemId: pricingGear.id,
          gearId: pricingGear.id,
          quantity: 2,
          pricePerDay: 2_000_000,
          subtotal: 12_000_000,
        }),
      );
      expect(order.items[0].gearItem).toEqual(
        expect.objectContaining({
          id: pricingGear.id,
          name: "دوربین قیمت‌گذاری",
          title: "دوربین قیمت‌گذاری",
          images: ["/images/cameras.svg"],
          image: "/images/cameras.svg",
          pricePerDay: 2_000_000,
          stock: 5,
        }),
      );
      expect(order.items[0].gear).toEqual(order.items[0].gearItem);
      expect(order.items[1]).toEqual(
        expect.objectContaining({
          gearItemId: pricingGear2.id,
          quantity: 1,
          pricePerDay: 5_000_000,
          subtotal: 15_000_000,
        }),
      );
      expect(order.createdAt).toEqual(expect.any(String));
      expect(order.updatedAt).toEqual(expect.any(String));

      // Server-side price is never trusted from the client.
      const tampered = await createRental(
        customer1,
        bookingBody([{ gearItemId: pricingGear.id, quantity: 1 }], 14, 15, {
          totalAmount: 1,
          status: "PAID",
        }),
      ).expect(201);
      expect(tampered.body.data.status).toBe(RentalStatus.PLACED);
      expect(tampered.body.data.totalAmount).toBe(2_000_000);
      expect(tampered.body.data.notes).toBeNull();
    });

    it("accepts ISO datetimes and normalizes to Tehran calendar dates", async () => {
      const res = await createRental(customer1, {
        startDate: `${isoDay(20)}T10:00:00.000Z`,
        endDate: `${isoDay(23)}T10:00:00.000Z`,
        items: [{ gearItemId: pricingGear.id, quantity: 1 }],
      }).expect(201);
      expect(res.body.data.startDate).toBe(isoDay(20));
      expect(res.body.data.endDate).toBe(isoDay(23));
      expect(res.body.data.totalAmount).toBe(6_000_000);
    });

    it("rejects a single line whose quantity exceeds stock", async () => {
      const limited = await createGear(ctx.prisma, {
        providerId: provider1Id,
        categoryId,
        name: "تک‌نسخه",
        pricePerDay: 1_000_000,
        stock: 1,
      });
      const res = await createRental(
        customer1,
        bookingBody([{ gearItemId: limited.id, quantity: 2 }], 30, 32),
      );
      expectError(res, 409);
      expect(res.body.message).toContain("تک‌نسخه");
      expect(res.body.message).toContain("در بازهٔ انتخاب‌شده در دسترس نیست");
    });
  });

  describe("overlap and stock conflicts", () => {
    let conflictGear: any;
    let firstOrder: any;

    beforeAll(async () => {
      conflictGear = await createGear(ctx.prisma, {
        providerId: provider1Id,
        categoryId,
        name: "کالای تداخل",
        pricePerDay: 1_000_000,
        stock: 2,
        availableStock: 2,
      });
    });

    it("blocks overlapping quantities beyond stock but allows adjacent ranges", async () => {
      const first = await createRental(
        customer1,
        bookingBody([{ gearItemId: conflictGear.id, quantity: 2 }], 40, 43),
      ).expect(201);
      firstOrder = first.body.data;

      const overlap = await createRental(
        customer2,
        bookingBody([{ gearItemId: conflictGear.id, quantity: 1 }], 41, 44),
      );
      expectError(overlap, 409);
      expect(overlap.body.message).toBe(
        "«کالای تداخل» در بازهٔ انتخاب‌شده در دسترس نیست",
      );

      // Boundary days are exclusive, so [43, 45) does not overlap [40, 43).
      const adjacent = await createRental(
        customer2,
        bookingBody([{ gearItemId: conflictGear.id, quantity: 2 }], 43, 45),
      ).expect(201);
      expect(adjacent.body.data.totalAmount).toBe(4_000_000);

      // Non-overlapping range can still use the full stock.
      const separate = await createRental(
        customer2,
        bookingBody([{ gearItemId: conflictGear.id, quantity: 2 }], 50, 52),
      ).expect(201);
      expect(separate.body.data.totalAmount).toBe(4_000_000);
    });

    it("frees the dates once the blocking order is cancelled", async () => {
      await customer1
        .patch(`${API}/rentals/${firstOrder.id}/cancel`)
        .expect(200);

      // [41, 43) does not overlap the adjacent [43, 45) order.
      const rebooked = await createRental(
        customer2,
        bookingBody([{ gearItemId: conflictGear.id, quantity: 2 }], 41, 43),
      ).expect(201);
      expect(rebooked.body.data.totalAmount).toBe(4_000_000);
    });
  });

  describe("customer order listing and retrieval", () => {
    it("lists only the caller's orders newest-first with pagination metadata", async () => {
      const list = await customer1
        .get(`${API}/rentals?page=1&limit=2`)
        .expect(200);
      expect(list.body.success).toBe(true);
      expect(list.body.meta.page).toBe(1);
      expect(list.body.meta.limit).toBe(2);
      expect(list.body.meta.total).toBeGreaterThanOrEqual(4);
      expect(list.body.data).toHaveLength(2);
      expect(
        list.body.data.every((order: any) => order.customerId === customer1Id),
      ).toBe(true);
      const serialized = JSON.stringify(list.body.data);
      expect(serialized).not.toContain("email");
      // Newest first.
      expect(
        new Date(list.body.data[0].createdAt).getTime(),
      ).toBeGreaterThanOrEqual(new Date(list.body.data[1].createdAt).getTime());

      const other = await customer2.get(`${API}/rentals?limit=100`).expect(200);
      expect(other.body.meta.total).toBeGreaterThanOrEqual(3);
      expect(
        other.body.data.every((order: any) => order.customerId === customer2Id),
      ).toBe(true);
    });

    it("gets one order by id only for its owner", async () => {
      const mine = await customer2.get(`${API}/rentals?limit=1`).expect(200);
      const orderId = mine.body.data[0].id;

      const res = await customer2.get(`${API}/rentals/${orderId}`).expect(200);
      expect(res.body.data.id).toBe(orderId);

      const other = await customer1.get(`${API}/rentals/${orderId}`);
      expectError(other, 404);
      expect(other.body.message).toBe("سفارش یافت نشد");

      expectError(
        await customer2.get(
          `${API}/rentals/00000000-0000-4000-8000-000000000000`,
        ),
        404,
      );
    });

    it("validates pagination parameters", async () => {
      expectError(await customer1.get(`${API}/rentals?page=0`), 400);
      expectError(await customer1.get(`${API}/rentals?limit=0`), 400);
      expectError(await customer1.get(`${API}/rentals?limit=101`), 400);
    });
  });

  describe("customer cancel and return", () => {
    let cancelGear: any;

    beforeAll(async () => {
      cancelGear = await createGear(ctx.prisma, {
        providerId: provider1Id,
        categoryId,
        name: "کالای لغو",
        pricePerDay: 1_000_000,
        stock: 2,
        availableStock: 2,
      });
    });

    it("cancels a PLACED order and refuses cancelling it twice", async () => {
      const order = (
        await createRental(
          customer1,
          bookingBody([{ gearItemId: cancelGear.id }], 60, 62),
        ).expect(201)
      ).body.data;

      const cancelled = await customer1
        .patch(`${API}/rentals/${order.id}/cancel`)
        .expect(200);
      expect(cancelled.body.success).toBe(true);
      expect(cancelled.body.message).toBe("سفارش لغو شد");
      expect(cancelled.body.data.status).toBe(RentalStatus.CANCELLED);

      const again = await customer1.patch(`${API}/rentals/${order.id}/cancel`);
      expectError(again, 409);
      expect(again.body.message).toBe("این سفارش در وضعیت فعلی قابل لغو نیست");
    });

    it("refuses to cancel another customer's order", async () => {
      const order = (
        await createRental(
          customer1,
          bookingBody([{ gearItemId: cancelGear.id }], 64, 66),
        ).expect(201)
      ).body.data;

      const res = await customer2.patch(`${API}/rentals/${order.id}/cancel`);
      expectError(res, 404);
      expect(res.body.message).toBe("سفارش یافت نشد");
    });

    it("cancels a CONFIRMED order as the customer and restores availability", async () => {
      const order = (
        await createRental(
          customer1,
          bookingBody([{ gearItemId: cancelGear.id, quantity: 2 }], 68, 70),
        ).expect(201)
      ).body.data;

      const confirmed = await provider1
        .patch(`${API}/provider/orders/${order.id}`)
        .send({ status: RentalStatus.CONFIRMED })
        .expect(200);
      expect(confirmed.body.data.status).toBe(RentalStatus.CONFIRMED);
      const reserved = await ctx.prisma.gearItem.findUniqueOrThrow({
        where: { id: cancelGear.id },
      });
      expect(reserved.availableStock).toBe(0);

      const cancelled = await customer1
        .patch(`${API}/rentals/${order.id}/cancel`)
        .expect(200);
      expect(cancelled.body.data.status).toBe(RentalStatus.CANCELLED);
      const restored = await ctx.prisma.gearItem.findUniqueOrThrow({
        where: { id: cancelGear.id },
      });
      expect(restored.availableStock).toBe(2);
    });

    it("refuses cancellations for PAID and PICKED_UP orders", async () => {
      for (const [index, status] of [
        RentalStatus.PAID,
        RentalStatus.PICKED_UP,
        RentalStatus.RETURNED,
      ].entries()) {
        const order = (
          await createRental(
            customer2,
            bookingBody(
              [{ gearItemId: cancelGear.id }],
              72 + index * 2,
              74 + index * 2,
            ),
          ).expect(201)
        ).body.data;
        await ctx.prisma.rentalOrder.update({
          where: { id: order.id },
          data: { status },
        });
        const res = await customer2.patch(`${API}/rentals/${order.id}/cancel`);
        expectError(res, 409);
        expect(res.body.message).toBe("این سفارش در وضعیت فعلی قابل لغو نیست");
        // Neutralise the order so it does not hold stock for later tests.
        await ctx.prisma.rentalOrder.update({
          where: { id: order.id },
          data: { status: RentalStatus.CANCELLED },
        });
      }
    });

    it("only confirms return for PICKED_UP orders and its owner", async () => {
      const order = (
        await createRental(
          customer1,
          bookingBody([{ gearItemId: cancelGear.id, quantity: 2 }], 76, 78),
        ).expect(201)
      ).body.data;

      const early = await customer1.patch(`${API}/rentals/${order.id}/return`);
      expectError(early, 409);
      expect(early.body.message).toBe(
        "این سفارش در وضعیت فعلی قابل تأیید بازگشت نیست",
      );

      await ctx.prisma.rentalOrder.update({
        where: { id: order.id },
        data: { status: RentalStatus.PICKED_UP },
      });
      await ctx.prisma.gearItem.update({
        where: { id: cancelGear.id },
        data: { availableStock: 0 },
      });

      const stranger = await customer2.patch(`${API}/rentals/${order.id}/return`);
      expectError(stranger, 404);

      const returned = await customer1
        .patch(`${API}/rentals/${order.id}/return`)
        .expect(200);
      expect(returned.body.success).toBe(true);
      expect(returned.body.message).toBe("بازگشت کالا تأیید شد");
      expect(returned.body.data.status).toBe(RentalStatus.RETURNED);

      const gear = await ctx.prisma.gearItem.findUniqueOrThrow({
        where: { id: cancelGear.id },
      });
      expect(gear.availableStock).toBe(2);

      const twice = await customer1.patch(`${API}/rentals/${order.id}/return`);
      expectError(twice, 409);

      expectError(
        await customer1.patch(
          `${API}/rentals/00000000-0000-4000-8000-000000000000/return`,
        ),
        404,
      );
    });
  });

  describe("provider orders and status transitions", () => {
    let transitionGear: any;

    beforeAll(async () => {
      transitionGear = await createGear(ctx.prisma, {
        providerId: provider1Id,
        categoryId,
        name: "کالای وضعیت",
        pricePerDay: 1_000_000,
        stock: 3,
        availableStock: 3,
      });
    });

    const makeOrder = async (quantity = 1, offset = 80) =>
      (
        await createRental(
          customer1,
          bookingBody([{ gearItemId: transitionGear.id, quantity }], offset, offset + 2),
        ).expect(201)
      ).body.data;

    it("lists orders containing the provider's listings only", async () => {
      const order = await makeOrder(1, 80);

      const own = await provider1
        .get(`${API}/provider/orders?limit=100`)
        .expect(200);
      const ids = own.body.data.map((o: any) => o.id);
      expect(ids).toContain(order.id);
      expect(own.body.data.every((o: any) => o.customer?.email === undefined)).toBe(
        true,
      );
      expect(own.body.meta.page).toBe(1);

      const other = await provider2
        .get(`${API}/provider/orders?limit=100`)
        .expect(200);
      expect(other.body.data.map((o: any) => o.id)).not.toContain(order.id);
      expect(other.body.meta.total).toBe(0);

      const paged = await provider1
        .get(`${API}/provider/orders?page=1&limit=1`)
        .expect(200);
      expect(paged.body.data).toHaveLength(1);
      expect(paged.body.meta.totalPages).toBeGreaterThanOrEqual(1);
      expectError(
        await provider1.get(`${API}/provider/orders?limit=101`),
        400,
      );
    });

    it("rejects updates for unknown orders, foreign orders and invalid statuses", async () => {
      const ownOrder = await makeOrder(1, 82);

      const missing = await provider1
        .patch(`${API}/provider/orders/00000000-0000-4000-8000-000000000000`)
        .send({ status: RentalStatus.CONFIRMED });
      expectError(missing, 404);
      expect(missing.body.message).toBe("سفارش یافت نشد");

      const foreign = await provider2
        .patch(`${API}/provider/orders/${ownOrder.id}`)
        .send({ status: RentalStatus.CONFIRMED });
      expectError(foreign, 403);
      expect(foreign.body.message).toBe("این سفارش مربوط به کالاهای شما نیست");

      const invalid = await provider1
        .patch(`${API}/provider/orders/${ownOrder.id}`)
        .send({ status: RentalStatus.PAID });
      expect(expectError(invalid, 400).errors.status).toBeDefined();

      const bogus = await provider1
        .patch(`${API}/provider/orders/${ownOrder.id}`)
        .send({ status: "UNKNOWN" });
      expectError(bogus, 400);

      // Clean up so later stock assertions are isolated.
      await customer1
        .patch(`${API}/rentals/${ownOrder.id}/cancel`)
        .expect(200);
    });

    it("walks PLACED -> CONFIRMED and blocks skipping ahead until payment", async () => {
      const order = await makeOrder(1, 84);

      const confirmed = await provider1
        .patch(`${API}/provider/orders/${order.id}`)
        .send({ status: RentalStatus.CONFIRMED })
        .expect(200);
      expect(confirmed.body.message).toBe("وضعیت سفارش به‌روزرسانی شد");
      expect(confirmed.body.data.status).toBe(RentalStatus.CONFIRMED);

      let gear = await ctx.prisma.gearItem.findUniqueOrThrow({
        where: { id: transitionGear.id },
      });
      expect(gear.availableStock).toBe(2);

      const skip = await provider1
        .patch(`${API}/provider/orders/${order.id}`)
        .send({ status: RentalStatus.PICKED_UP });
      expectError(skip, 409);
      expect(skip.body.message).toContain("CONFIRMED");
      expect(skip.body.message).toContain("PICKED_UP");

      const returned = await provider1
        .patch(`${API}/provider/orders/${order.id}`)
        .send({ status: RentalStatus.RETURNED });
      expectError(returned, 409);

      const cancelled = await provider1
        .patch(`${API}/provider/orders/${order.id}`)
        .send({ status: RentalStatus.CANCELLED })
        .expect(200);
      expect(cancelled.body.data.status).toBe(RentalStatus.CANCELLED);
      gear = await ctx.prisma.gearItem.findUniqueOrThrow({
        where: { id: transitionGear.id },
      });
      expect(gear.availableStock).toBe(3);
    });

    it("allows a provider to cancel a PLACED order", async () => {
      const order = await makeOrder(2, 86);
      const cancelled = await provider1
        .patch(`${API}/provider/orders/${order.id}`)
        .send({ status: RentalStatus.CANCELLED })
        .expect(200);
      expect(cancelled.body.data.status).toBe(RentalStatus.CANCELLED);

      const gear = await ctx.prisma.gearItem.findUniqueOrThrow({
        where: { id: transitionGear.id },
      });
      expect(gear.availableStock).toBe(3);

      const revive = await provider1
        .patch(`${API}/provider/orders/${order.id}`)
        .send({ status: RentalStatus.CONFIRMED });
      expectError(revive, 409);
      expect(revive.body.message).toContain("CANCELLED");
    });

    it("hands over PAID orders (PICKED_UP) and reserves stock until customer return", async () => {
      const order = await makeOrder(2, 88);
      await ctx.prisma.rentalOrder.update({
        where: { id: order.id },
        data: { status: RentalStatus.PAID },
      });

      const pickedUp = await provider1
        .patch(`${API}/provider/orders/${order.id}`)
        .send({ status: RentalStatus.PICKED_UP })
        .expect(200);
      expect(pickedUp.body.data.status).toBe(RentalStatus.PICKED_UP);
      let gear = await ctx.prisma.gearItem.findUniqueOrThrow({
        where: { id: transitionGear.id },
      });
      expect(gear.availableStock).toBe(1);

      const providerReturn = await provider1
        .patch(`${API}/provider/orders/${order.id}`)
        .send({ status: RentalStatus.RETURNED });
      expectError(providerReturn, 409);

      const providerCancel = await provider1
        .patch(`${API}/provider/orders/${order.id}`)
        .send({ status: RentalStatus.CANCELLED });
      expectError(providerCancel, 409);

      await customer1.patch(`${API}/rentals/${order.id}/return`).expect(200);
      gear = await ctx.prisma.gearItem.findUniqueOrThrow({
        where: { id: transitionGear.id },
      });
      expect(gear.availableStock).toBe(3);
    });
  });

  describe("admin rental oversight", () => {
    it("lists all orders with customer emails, filters and pagination", async () => {
      const all = await admin.get(`${API}/admin/rentals?limit=100`).expect(200);
      expect(all.body.meta.total).toBeGreaterThanOrEqual(5);
      expect(all.body.data[0].customer.email).toBeTruthy();
      const ids = all.body.data.map((o: any) => o.id);
      expect(new Set(ids).size).toBe(ids.length);

      const byStatus = await admin
        .get(`${API}/admin/rentals?status=CANCELLED&limit=100`)
        .expect(200);
      expect(byStatus.body.meta.total).toBeGreaterThanOrEqual(1);
      expect(
        byStatus.body.data.every(
          (o: any) => o.status === RentalStatus.CANCELLED,
        ),
      ).toBe(true);

      const byCustomer = await admin
        .get(`${API}/admin/rentals?customerId=${customer2Id}&limit=100`)
        .expect(200);
      expect(
        byCustomer.body.data.every((o: any) => o.customerId === customer2Id),
      ).toBe(true);
      expect(byCustomer.body.data[0].customer.email).toBe(
        "customer2@rentals.test",
      );

      const combined = await admin
        .get(
          `${API}/admin/rentals?customerId=${customer1Id}&status=PLACED&limit=100`,
        )
        .expect(200);
      expect(
        combined.body.data.every(
          (o: any) =>
            o.customerId === customer1Id && o.status === RentalStatus.PLACED,
        ),
      ).toBe(true);

      const paged = await admin
        .get(`${API}/admin/rentals?page=1&limit=2`)
        .expect(200);
      expect(paged.body.data).toHaveLength(2);
      expect(paged.body.meta.totalPages).toBeGreaterThanOrEqual(3);

      const none = await admin
        .get(
          `${API}/admin/rentals?customerId=00000000-0000-4000-8000-000000000000`,
        )
        .expect(200);
      expect(none.body.data).toEqual([]);
      expect(none.body.meta.total).toBe(0);
    });

    it("validates filters", async () => {
      expectError(
        await admin.get(`${API}/admin/rentals?status=BOGUS`),
        400,
      );
      expectError(await admin.get(`${API}/admin/rentals?page=0`), 400);
      expectError(await admin.get(`${API}/admin/rentals?limit=101`), 400);
    });
  });

  describe("maintenance listings remain orderable by date only", () => {
    it("allows booking a maintenance item when stock allows (current behavior)", async () => {
      const maintenance = await createGear(ctx.prisma, {
        providerId: provider1Id,
        categoryId,
        availability: GearAvailability.MAINTENANCE,
        unavailableReason: "در حال تعمیر",
        stock: 1,
      });
      const res = await createRental(
        customer1,
        bookingBody([{ gearItemId: maintenance.id }], 95, 96),
      ).expect(201);
      expectEnvelope(res, 201);
      expect(res.body.data.status).toBe(RentalStatus.PLACED);
    });
  });
});
