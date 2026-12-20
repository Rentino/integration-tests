import { PaymentStatus, RentalStatus, Role } from "@prisma/client";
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

describe("Payments (API integration)", () => {
  let ctx: SuiteContext;
  let provider: Agent;
  let customer1: Agent;
  let customer2: Agent;
  let providerId: string;
  let customer1Id: string;
  let customer2Id: string;
  let categoryId: string;
  let gear: any;

  let orderCounter = 0;

  const createOrder = async (
    agent: Agent,
    options: { quantity?: number; gearItemId?: string; price?: number } = {},
  ) => {
    orderCounter += 1;
    const start = 5 + orderCounter * 3;
    const res = await agent
      .post(`${API}/rentals`)
      .send({
        startDate: isoDay(start),
        endDate: isoDay(start + 2),
        items: [
          {
            gearItemId: options.gearItemId ?? gear.id,
            quantity: options.quantity ?? 1,
          },
        ],
      })
      .expect(201);
    return res.body.data;
  };

  const createPayment = (agent: Agent, rentalOrderId: string, extra = {}) =>
    agent.post(`${API}/payments/create`).send({ rentalOrderId, ...extra });

  beforeAll(async () => {
    ctx = await initSuite();
    await createAdmin(ctx.prisma);

    const p = await registerViaApi(ctx.app, {
      name: "تأمین‌کننده پرداخت",
      email: "provider@payments.test",
      role: Role.PROVIDER,
    });
    provider = p.agent;
    providerId = p.user.id;

    const c1 = await registerViaApi(ctx.app, {
      name: "مشتری پرداخت یک",
      email: "customer1@payments.test",
      role: Role.CUSTOMER,
    });
    customer1 = c1.agent;
    customer1Id = c1.user.id;

    const c2 = await registerViaApi(ctx.app, {
      name: "مشتری پرداخت دو",
      email: "customer2@payments.test",
      role: Role.CUSTOMER,
    });
    customer2 = c2.agent;
    customer2Id = c2.user.id;

    categoryId = (
      await createCategory(ctx.prisma, { slug: "cameras", name: "دوربین" })
    ).id;

    gear = await createGear(ctx.prisma, {
      providerId,
      categoryId,
      name: "دوربین پرداخت",
      pricePerDay: 1_000_000,
      stock: 5,
    });
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe("role protection", () => {
    it("restricts payment creation and callbacks to customers", async () => {
      expectError(
        await request(ctx.app.getHttpServer())
          .post(`${API}/payments/create`)
          .send({ rentalOrderId: "00000000-0000-4000-8000-000000000000" }),
        401,
      );
      expectError(
        await provider
          .post(`${API}/payments/create`)
          .send({ rentalOrderId: "00000000-0000-4000-8000-000000000000" }),
        403,
      );
      expectError(
        await provider.post(`${API}/payments/00000000-0000-4000-8000-000000000000/complete`),
        403,
      );
      expectError(
        await provider.post(`${API}/payments/00000000-0000-4000-8000-000000000000/cancel`),
        403,
      );
      expectError(
        await request(ctx.app.getHttpServer()).post(
          `${API}/payments/00000000-0000-4000-8000-000000000000/complete`,
        ),
        401,
      );
      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/payments`),
        401,
      );
    });

    it("lets any authenticated user list their payments (empty for non-customers)", async () => {
      const res = await provider.get(`${API}/payments`).expect(200);
      expect(res.body.data).toEqual([]);
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
      });
    });
  });

  describe("creating a simulated payment", () => {
    it("validates the order id", async () => {
      const missing = await createPayment(customer1, undefined as any);
      expect(expectError(missing, 400).errors.rentalOrderId).toBeDefined();

      const invalid = await createPayment(customer1, "not-a-uuid");
      expect(expectError(invalid, 400).errors.rentalOrderId).toBeDefined();
    });

    it("returns 404 for unknown orders and orders owned by someone else", async () => {
      const ghost = await createPayment(
        customer1,
        "00000000-0000-4000-8000-000000000000",
      );
      expectError(ghost, 404);
      expect(ghost.body.message).toBe("سفارش یافت نشد");

      const order = await createOrder(customer1);
      const foreign = await createPayment(customer2, order.id);
      expectError(foreign, 404);
      expect(foreign.body.message).toBe("سفارش یافت نشد");
    });

    it("creates a PENDING payment and returns the mock gateway URL", async () => {
      const order = await createOrder(customer1, { quantity: 2 });
      const res = await createPayment(customer1, order.id, {
        method: "ZARINPAL",
      }).expect(201);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe("پرداخت آزمایشی ایجاد شد");
      const { payment, redirectUrl } = res.body.data;
      expect(payment).toEqual(
        expect.objectContaining({
          rentalOrderId: order.id,
          userId: customer1Id,
          amount: order.totalAmount,
          method: "SIMULATED",
          status: PaymentStatus.PENDING,
          paidAt: null,
        }),
      );
      expect(payment.transactionId).toMatch(/^SIM-[0-9A-F]{8}$/);
      expect(payment.id).toEqual(expect.any(String));
      expect(typeof payment.createdAt).toBe("string");
      expect(redirectUrl).toBe(
        `http://localhost:8000/api/v1/payments/simulate/${payment.id}`,
      );
      expect(order.totalAmount).toBe(4_000_000);
    });

    it("reuses and resets the same payment row on retry", async () => {
      const order = await createOrder(customer1);
      const first = await createPayment(customer1, order.id).expect(201);
      const second = await createPayment(customer1, order.id).expect(201);
      expect(second.body.data.payment.id).toBe(first.body.data.payment.id);
      expect(second.body.data.payment.transactionId).not.toBe(
        first.body.data.payment.transactionId,
      );
      expect(second.body.data.payment.status).toBe(PaymentStatus.PENDING);
      const count = await ctx.prisma.payment.count({
        where: { rentalOrderId: order.id },
      });
      expect(count).toBe(1);
    });

    it("refuses cancelled, returned and already-paid orders", async () => {
      const cancelledOrder = await createOrder(customer1);
      await customer1
        .patch(`${API}/rentals/${cancelledOrder.id}/cancel`)
        .expect(200);
      const cancelledRes = await createPayment(customer1, cancelledOrder.id);
      expectError(cancelledRes, 409);
      expect(cancelledRes.body.message).toBe("این سفارش قابل پرداخت نیست");

      const returnedOrder = await createOrder(customer1);
      await ctx.prisma.rentalOrder.update({
        where: { id: returnedOrder.id },
        data: { status: RentalStatus.RETURNED },
      });
      const returnedRes = await createPayment(customer1, returnedOrder.id);
      expectError(returnedRes, 409);
      expect(returnedRes.body.message).toBe("این سفارش قابل پرداخت نیست");

      const paidOrder = await createOrder(customer1);
      await ctx.prisma.rentalOrder.update({
        where: { id: paidOrder.id },
        data: { status: RentalStatus.PAID },
      });
      const paidRes = await createPayment(customer1, paidOrder.id);
      expectError(paidRes, 409);
      expect(paidRes.body.message).toBe("این سفارش قبلاً پرداخت شده است");
    });

    it("refuses when a payment is already marked COMPLETED for an unpaid order", async () => {
      const order = await createOrder(customer1);
      const paymentRes = await createPayment(customer1, order.id).expect(201);
      await ctx.prisma.payment.update({
        where: { id: paymentRes.body.data.payment.id },
        data: { status: PaymentStatus.COMPLETED },
      });
      const res = await createPayment(customer1, order.id);
      expectError(res, 409);
      expect(res.body.message).toBe("پرداخت این سفارش قبلاً انجام شده است");
    });
  });

  describe("listing payments", () => {
    it("lists only the current user's payments with pagination", async () => {
      const mine = await customer1
        .get(`${API}/payments?page=1&limit=2`)
        .expect(200);
      expect(mine.body.meta.page).toBe(1);
      expect(mine.body.meta.limit).toBe(2);
      expect(mine.body.meta.total).toBeGreaterThanOrEqual(3);
      expect(mine.body.data).toHaveLength(2);
      expect(
        mine.body.data.every((p: any) => p.userId === customer1Id),
      ).toBe(true);

      const other = await customer2.get(`${API}/payments`).expect(200);
      expect(other.body.data).toEqual([]);
      expect(other.body.meta.total).toBe(0);

      expectError(await customer1.get(`${API}/payments?page=0`), 400);
      expectError(await customer1.get(`${API}/payments?limit=101`), 400);
    });
  });

  describe("simulated gateway page", () => {
    let order: any;
    let payment: any;

    beforeAll(async () => {
      order = await createOrder(customer1);
      const res = await createPayment(customer1, order.id).expect(201);
      payment = res.body.data.payment;
    });

    it("renders raw HTML with order details and form actions", async () => {
      const res = await request(ctx.app.getHttpServer())
        .get(`${API}/payments/simulate/${payment.id}`)
        .expect(200);
      expect(res.headers["content-type"]).toContain("text/html");
      expect(res.text).toContain("درگاه پرداخت آزمایشی");
      expect(res.text).toContain(order.id);
      expect(res.text).toContain(
        `action="/api/v1/payments/${payment.id}/complete"`,
      );
      expect(res.text).toContain(
        `action="/api/v1/payments/${payment.id}/cancel"`,
      );
      expect(res.text).toContain("در انتظار پرداخت");
      expect(res.body).toEqual({});
    });

    it("returns a 404 HTML page for unknown payments", async () => {
      const res = await request(ctx.app.getHttpServer())
        .get(`${API}/payments/simulate/00000000-0000-4000-8000-000000000000`)
        .expect(404);
      expect(res.headers["content-type"]).toContain("text/html");
      expect(res.text).toContain("پرداخت یافت نشد");
    });
  });

  describe("completing a payment", () => {
    it("returns 404 for unknown payments and someone else's payment", async () => {
      const ghost = await customer1.post(
        `${API}/payments/00000000-0000-4000-8000-000000000000/complete`,
      );
      expectError(ghost, 404);
      expect(ghost.body.message).toBe("پرداخت یافت نشد");

      const order = await createOrder(customer1);
      const created = await createPayment(customer1, order.id).expect(201);
      const foreign = await customer2.post(
        `${API}/payments/${created.body.data.payment.id}/complete`,
      );
      expectError(foreign, 404);
      expect(foreign.body.message).toBe("پرداخت یافت نشد");
    });

    it("marks the payment COMPLETED, the order PAID, reserves stock and redirects", async () => {
      const stockGear = await createGear(ctx.prisma, {
        providerId,
        categoryId,
        name: "کالای موجودی پرداخت",
        pricePerDay: 1_000_000,
        stock: 3,
      });
      const order = await createOrder(customer1, {
        gearItemId: stockGear.id,
        quantity: 2,
      });
      const created = await createPayment(customer1, order.id).expect(201);
      const paymentId = created.body.data.payment.id;

      const res = await customer1
        .post(`${API}/payments/${paymentId}/complete`)
        .expect(303);
      expect(res.headers.location).toBe(
        `http://localhost:3000/payment/success?order=${order.id}`,
      );

      const payment = await ctx.prisma.payment.findUniqueOrThrow({
        where: { id: paymentId },
      });
      expect(payment.status).toBe(PaymentStatus.COMPLETED);
      expect(payment.paidAt).toBeInstanceOf(Date);

      const updatedOrder = await customer1
        .get(`${API}/rentals/${order.id}`)
        .expect(200);
      expect(updatedOrder.body.data.status).toBe(RentalStatus.PAID);
      expect(updatedOrder.body.data.payment).toEqual(
        expect.objectContaining({
          id: paymentId,
          status: PaymentStatus.COMPLETED,
        }),
      );
      expect(typeof updatedOrder.body.data.payment.paidAt).toBe("string");

      const updatedGear = await ctx.prisma.gearItem.findUniqueOrThrow({
        where: { id: stockGear.id },
      });
      expect(updatedGear.availableStock).toBe(1);

      // The gateway page now shows the paid state without the pay button.
      const page = await request(ctx.app.getHttpServer())
        .get(`${API}/payments/simulate/${paymentId}`)
        .expect(200);
      expect(page.text).toContain("پرداخت‌شده");
      expect(page.text).not.toContain(`/payments/${paymentId}/complete"`);

      // Completing an already-completed payment is idempotent.
      const again = await customer1
        .post(`${API}/payments/${paymentId}/complete`)
        .expect(303);
      expect(again.headers.location).toBe(
        `http://localhost:3000/payment/success?order=${order.id}`,
      );
      const gearAfter = await ctx.prisma.gearItem.findUniqueOrThrow({
        where: { id: stockGear.id },
      });
      expect(gearAfter.availableStock).toBe(1);
    });

    it("refuses payments marked FAILED", async () => {
      const order = await createOrder(customer1);
      const created = await createPayment(customer1, order.id).expect(201);
      const paymentId = created.body.data.payment.id;
      await customer1.post(`${API}/payments/${paymentId}/cancel`).expect(303);

      const res = await customer1.post(`${API}/payments/${paymentId}/complete`);
      expectError(res, 409);
      expect(res.body.message).toBe("این پرداخت ناموفق بوده است");
    });

    it("refuses when the order is no longer payable", async () => {
      for (const status of [
        RentalStatus.CANCELLED,
        RentalStatus.RETURNED,
        RentalStatus.PICKED_UP,
        RentalStatus.PAID,
      ]) {
        const order = await createOrder(customer2);
        const created = await createPayment(customer2, order.id).expect(201);
        await ctx.prisma.rentalOrder.update({
          where: { id: order.id },
          data: { status },
        });
        const res = await customer2.post(
          `${API}/payments/${created.body.data.payment.id}/complete`,
        );
        expectError(res, 409);
        expect(res.body.message).toBe("این سفارش در وضعیت فعلی قابل پرداخت نیست");
        // Keep the database clean for subsequent cases.
        await ctx.prisma.rentalOrder.update({
          where: { id: order.id },
          data: { status: RentalStatus.CANCELLED },
        });
      }
    });
  });

  describe("cancelling a payment", () => {
    it("returns 404 for unknown or foreign payments", async () => {
      expectError(
        await customer1.post(
          `${API}/payments/00000000-0000-4000-8000-000000000000/cancel`,
        ),
        404,
      );
      const order = await createOrder(customer1);
      const created = await createPayment(customer1, order.id).expect(201);
      const foreign = await customer2.post(
        `${API}/payments/${created.body.data.payment.id}/cancel`,
      );
      expectError(foreign, 404);
    });

    it("marks PENDING as FAILED, keeps the order status and redirects to the cancel page", async () => {
      const order = await createOrder(customer1);
      const created = await createPayment(customer1, order.id).expect(201);
      const paymentId = created.body.data.payment.id;

      const res = await customer1
        .post(`${API}/payments/${paymentId}/cancel`)
        .expect(303);
      expect(res.headers.location).toBe(
        `http://localhost:3000/payment/cancel?order=${order.id}`,
      );

      const payment = await ctx.prisma.payment.findUniqueOrThrow({
        where: { id: paymentId },
      });
      expect(payment.status).toBe(PaymentStatus.FAILED);
      expect(payment.paidAt).toBeNull();

      const currentOrder = await ctx.prisma.rentalOrder.findUniqueOrThrow({
        where: { id: order.id },
      });
      expect(currentOrder.status).toBe(RentalStatus.PLACED);

      // Cancelling again is idempotent.
      const again = await customer1
        .post(`${API}/payments/${paymentId}/cancel`)
        .expect(303);
      expect(again.headers.location).toBe(
        `http://localhost:3000/payment/cancel?order=${order.id}`,
      );
      expect(
        (await ctx.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } }))
          .status,
      ).toBe(PaymentStatus.FAILED);
    });

    it("leaves a COMPLETED payment untouched when cancelled afterwards", async () => {
      const order = await createOrder(customer1);
      const created = await createPayment(customer1, order.id).expect(201);
      const paymentId = created.body.data.payment.id;
      await customer1
        .post(`${API}/payments/${paymentId}/complete`)
        .expect(303);

      const res = await customer1
        .post(`${API}/payments/${paymentId}/cancel`)
        .expect(303);
      expect(res.headers.location).toBe(
        `http://localhost:3000/payment/cancel?order=${order.id}`,
      );
      const payment = await ctx.prisma.payment.findUniqueOrThrow({
        where: { id: paymentId },
      });
      expect(payment.status).toBe(PaymentStatus.COMPLETED);
    });

    it("allows retrying a FAILED payment with a fresh transaction id", async () => {
      const order = await createOrder(customer1);
      const first = await createPayment(customer1, order.id).expect(201);
      const paymentId = first.body.data.payment.id;
      await customer1.post(`${API}/payments/${paymentId}/cancel`).expect(303);

      const retry = await createPayment(customer1, order.id).expect(201);
      expect(retry.body.data.payment.id).toBe(paymentId);
      expect(retry.body.data.payment.status).toBe(PaymentStatus.PENDING);
      expect(retry.body.data.payment.transactionId).not.toBe(
        first.body.data.payment.transactionId,
      );
      expect(retry.body.data.payment.paidAt).toBeNull();

      const completed = await customer1
        .post(`${API}/payments/${paymentId}/complete`)
        .expect(303);
      expect(completed.headers.location).toContain(`order=${order.id}`);
    });
  });

  describe("rounding in the simulated gateway", () => {
    it("converts Rial to Toman using rounded division", async () => {
      const oddGear = await createGear(ctx.prisma, {
        providerId,
        categoryId,
        name: "کالای مبلغ فرد",
        pricePerDay: 333_335,
        stock: 1,
      });
      const order = await createOrder(customer1, {
        gearItemId: oddGear.id,
        quantity: 1,
      });
      // 2 days * 333,335 = 666,670 Rial -> 66,667 Toman (exact).
      expect(order.totalAmount).toBe(666_670);
      const created = await createPayment(customer1, order.id).expect(201);
      const page = await request(ctx.app.getHttpServer())
        .get(`${API}/payments/simulate/${created.body.data.payment.id}`)
        .expect(200);
      const expected = Math.round(666_670 / 10).toLocaleString("fa-IR");
      expect(page.text).toContain(`${expected} تومان`);
    });
  });
});
