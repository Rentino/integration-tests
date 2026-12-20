import {
  PaymentStatus,
  RentalStatus,
  Role,
} from "@prisma/client";
import request from "supertest";
import {
  API,
  createAdmin,
  createCategory,
  createGear,
  expectError,
  initSuite,
  isoDay,
  loginViaApi,
  registerViaApi,
  type Agent,
  type SuiteContext,
} from "./helpers";

describe("Provider & admin dashboards (API integration)", () => {
  let ctx: SuiteContext;
  let admin: Agent;
  let provider1: Agent;
  let provider2: Agent;
  let freshProvider: Agent;
  let customer1: Agent;
  let customer2: Agent;

  let provider1Id: string;
  let provider2Id: string;
  let customer1Id: string;
  let customer2Id: string;
  let gearA: any;
  let gearB: any;
  let gearC: any;
  let otherGear: any;
  let orders: Record<string, any> = {};
  let oldOrder: any;

  beforeAll(async () => {
    ctx = await initSuite();
    await createAdmin(ctx.prisma);
    admin = (await loginViaApi(ctx.app, "admin-integration@rentino.test")).agent;

    const p1 = await registerViaApi(ctx.app, {
      name: "تأمین‌کننده اول",
      email: "provider1@dash.test",
      role: Role.PROVIDER,
    });
    provider1 = p1.agent;
    provider1Id = p1.user.id;

    const p2 = await registerViaApi(ctx.app, {
      name: "تأمین‌کننده دوم",
      email: "provider2@dash.test",
      role: Role.PROVIDER,
    });
    provider2 = p2.agent;
    provider2Id = p2.user.id;

    const fresh = await registerViaApi(ctx.app, {
      name: "تأمین‌کننده تازه",
      email: "fresh@dash.test",
      role: Role.PROVIDER,
    });
    freshProvider = fresh.agent;

    const c1 = await registerViaApi(ctx.app, {
      name: "مشتری اول داشبورد",
      email: "customer1@dash.test",
      role: Role.CUSTOMER,
    });
    customer1 = c1.agent;
    customer1Id = c1.user.id;

    const c2 = await registerViaApi(ctx.app, {
      name: "مشتری دوم داشبورد",
      email: "customer2@dash.test",
      role: Role.CUSTOMER,
    });
    customer2 = c2.agent;
    customer2Id = c2.user.id;

    const category = await createCategory(ctx.prisma, {
      slug: "cameras",
      name: "دوربین",
    });

    gearA = await createGear(ctx.prisma, {
      providerId: provider1Id,
      categoryId: category.id,
      name: "دوربین داشبورد",
      pricePerDay: 1_000_000,
      stock: 5,
    });
    gearB = await createGear(ctx.prisma, {
      providerId: provider1Id,
      categoryId: category.id,
      name: "سه‌پایه داشبورد",
      pricePerDay: 2_000_000,
      stock: 5,
    });
    gearC = await createGear(ctx.prisma, {
      providerId: provider1Id,
      categoryId: category.id,
      name: "کالای بایگانی",
      pricePerDay: 1_000_000,
      stock: 1,
      isActive: false,
    });
    otherGear = await createGear(ctx.prisma, {
      providerId: provider2Id,
      categoryId: category.id,
      name: "کالای تأمین‌کننده دوم",
      pricePerDay: 9_000_000,
      stock: 2,
    });

    await ctx.prisma.gearItem.update({
      where: { id: gearA.id },
      data: { avgRating: 4.5, reviewCount: 2 },
    });
    await ctx.prisma.gearItem.update({
      where: { id: gearB.id },
      data: { avgRating: 3.25, reviewCount: 0 },
    });
    await ctx.prisma.gearItem.update({
      where: { id: gearC.id },
      data: { avgRating: 5, reviewCount: 5 },
    });

    const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    // Deterministic createdAt timestamps for reporting order.
    const rows: Array<{
      key: string;
      customerId: string;
      gearItemId: string;
      quantity: number;
      pricePerDay: number;
      days: number;
      status: RentalStatus;
      createdAt: string;
    }> = [
      {
        key: "placed",
        customerId: customer1Id,
        gearItemId: gearA.id,
        quantity: 1,
        pricePerDay: 1_000_000,
        days: 2,
        status: RentalStatus.PLACED,
        createdAt: daysAgo(9),
      },
      {
        key: "confirmed",
        customerId: customer1Id,
        gearItemId: gearA.id,
        quantity: 2,
        pricePerDay: 1_000_000,
        days: 3,
        status: RentalStatus.CONFIRMED,
        createdAt: daysAgo(8),
      },
      {
        key: "paid",
        customerId: customer2Id,
        gearItemId: gearB.id,
        quantity: 1,
        pricePerDay: 2_000_000,
        days: 4,
        status: RentalStatus.PAID,
        createdAt: daysAgo(7),
      },
      {
        key: "pickedUp",
        customerId: customer1Id,
        gearItemId: gearA.id,
        quantity: 1,
        pricePerDay: 1_000_000,
        days: 5,
        status: RentalStatus.PICKED_UP,
        createdAt: daysAgo(6),
      },
      {
        key: "returned",
        customerId: customer2Id,
        gearItemId: gearB.id,
        quantity: 1,
        pricePerDay: 2_000_000,
        days: 1,
        status: RentalStatus.RETURNED,
        createdAt: daysAgo(5),
      },
      {
        key: "cancelled",
        customerId: customer1Id,
        gearItemId: gearA.id,
        quantity: 1,
        pricePerDay: 1_000_000,
        days: 1,
        status: RentalStatus.CANCELLED,
        createdAt: daysAgo(4),
      },
      {
        key: "other",
        customerId: customer1Id,
        gearItemId: otherGear.id,
        quantity: 1,
        pricePerDay: 9_000_000,
        days: 1,
        status: RentalStatus.PAID,
        createdAt: daysAgo(3),
      },
    ];

    let dayIndex = 20;
    for (const row of rows) {
      dayIndex += 2;
      const subtotal = row.days * row.pricePerDay * row.quantity;
      const order = await ctx.prisma.rentalOrder.create({
        data: {
          customerId: row.customerId,
          status: row.status,
          startDate: new Date(`${isoDay(dayIndex)}T00:00:00.000Z`),
          endDate: new Date(`${isoDay(dayIndex + row.days)}T00:00:00.000Z`),
          totalAmount: subtotal,
          createdAt: row.createdAt,
          items: {
            create: [
              {
                gearItemId: row.gearItemId,
                quantity: row.quantity,
                pricePerDay: row.pricePerDay,
                subtotal,
              },
            ],
          },
        },
      });
      orders[row.key] = order;
    }

    // Payment rows for admin revenue: only COMPLETED counts.
    await ctx.prisma.payment.createMany({
      data: [
        {
          rentalOrderId: orders.paid.id,
          userId: customer2Id,
          transactionId: "SIM-PAID0001",
          amount: orders.paid.totalAmount,
          method: "SIMULATED",
          status: PaymentStatus.COMPLETED,
          paidAt: new Date("2026-12-03T12:00:00.000Z"),
        },
        {
          rentalOrderId: orders.pickedUp.id,
          userId: customer1Id,
          transactionId: "SIM-PICK0001",
          amount: orders.pickedUp.totalAmount,
          method: "SIMULATED",
          status: PaymentStatus.COMPLETED,
          paidAt: new Date("2026-12-04T12:00:00.000Z"),
        },
        {
          rentalOrderId: orders.placed.id,
          userId: customer1Id,
          transactionId: "SIM-PEND0001",
          amount: 999_000_000,
          method: "SIMULATED",
          status: PaymentStatus.PENDING,
        },
        {
          rentalOrderId: orders.cancelled.id,
          userId: customer1Id,
          transactionId: "SIM-FAIL0001",
          amount: 888_000_000,
          method: "SIMULATED",
          status: PaymentStatus.FAILED,
        },
      ],
    });

    // An older earned order for provider2 (outside the 30-day window, inside
    // the 6-month chart window).
    const oldDate = daysAgo(45);
    oldOrder = await ctx.prisma.rentalOrder.create({
      data: {
        customerId: customer1Id,
        status: RentalStatus.RETURNED,
        startDate: oldDate,
        endDate: new Date(oldDate.getTime() + 86_400_000),
        totalAmount: 4_000_000,
        createdAt: oldDate,
        items: {
          create: [
            {
              gearItemId: otherGear.id,
              quantity: 1,
              pricePerDay: 1_000_000,
              subtotal: 4_000_000,
            },
          ],
        },
      },
    });
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe("access control", () => {
    it("protects the provider dashboard", async () => {
      expectError(
        await request(ctx.app.getHttpServer()).get(
          `${API}/provider/dashboard`,
        ),
        401,
      );
      expectError(
        await customer1.get(`${API}/provider/dashboard`),
        403,
      );
    });

    it("protects the admin dashboard", async () => {
      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/admin/dashboard`),
        401,
      );
      expectError(await provider1.get(`${API}/admin/dashboard`), 403);
      expectError(await customer1.get(`${API}/admin/dashboard`), 403);
    });

    it("allows admins to open the provider dashboard for their own account", async () => {
      const res = await admin.get(`${API}/provider/dashboard`).expect(200);
      expect(res.body.data).toEqual(
        expect.objectContaining({
          totalGear: 0,
          gearListed: 0,
          activeRentals: 0,
          pendingOrders: 0,
          totalRevenue: 0,
          revenue30d: 0,
          averageRating: 0,
          avgRating: 0,
          recentOrders: [],
          orders: [],
        }),
      );
      expect(res.body.data.revenueByMonth).toHaveLength(6);
    });
  });

  describe("GET /provider/dashboard", () => {
    it("computes totals, revenue, active rentals and rating for a provider", async () => {
      const res = await provider1
        .get(`${API}/provider/dashboard`)
        .expect(200);
      expect(res.body.success).toBe(true);
      const data = res.body.data;

      expect(data.totalGear).toBe(3);
      expect(data.gearListed).toBe(2);
      expect(data.pendingOrders).toBe(1);
      expect(data.activeRentals).toBe(4);
      // PAID 8m + PICKED_UP 5m + RETURNED 2m
      expect(data.totalRevenue).toBe(15_000_000);
      expect(data.revenue30d).toBe(15_000_000);
      // Average over listings with reviewCount > 0: (4.5 + 5) / 2
      expect(data.averageRating).toBe(4.75);
      expect(data.avgRating).toBe(4.75);

      expect(data.revenueByMonth).toHaveLength(6);
      expect(data.monthlyRevenue).toEqual(data.revenueByMonth);
      for (const point of data.revenueByMonth) {
        expect(typeof point.month).toBe("string");
        expect(point.month.length).toBeGreaterThan(0);
        expect(typeof point.revenue).toBe("number");
      }
      expect(
        data.revenueByMonth.reduce(
          (sum: number, p: { revenue: number }) => sum + p.revenue,
          0,
        ),
      ).toBe(15_000_000);
      expect(data.revenueByMonth[5].revenue).toBe(15_000_000);
      expect(data.revenueByMonth[0].revenue).toBe(0);

      // The newest five provider orders, including cancelled ones.
      expect(data.recentOrders.map((o: any) => o.id)).toEqual([
        orders.cancelled.id,
        orders.returned.id,
        orders.pickedUp.id,
        orders.paid.id,
        orders.confirmed.id,
      ]);
      expect(data.recentOrders[0]).toEqual({
        id: orders.cancelled.id,
        gearTitle: "دوربین داشبورد",
        customerName: "مشتری اول داشبورد",
        startDate: orders.cancelled.startDate.toISOString().slice(0, 10),
        endDate: orders.cancelled.endDate.toISOString().slice(0, 10),
        status: RentalStatus.CANCELLED,
        totalAmount: 1_000_000,
      });
      expect(data.orders).toEqual([]);
    });

    it("isolates each provider's stats", async () => {
      const res = await provider2
        .get(`${API}/provider/dashboard`)
        .expect(200);
      const data = res.body.data;
      expect(data.totalGear).toBe(1);
      expect(data.gearListed).toBe(1);
      expect(data.pendingOrders).toBe(0);
      expect(data.activeRentals).toBe(1);
      // 9m from this month + 4m earned 45 days ago.
      expect(data.totalRevenue).toBe(13_000_000);
      expect(data.revenue30d).toBe(9_000_000);
      expect(data.averageRating).toBe(0);
      expect(data.recentOrders.map((o: any) => o.id)).toEqual([
        orders.other.id,
        oldOrder.id,
      ]);
      expect(data.recentOrders[0].gearTitle).toBe("کالای تأمین‌کننده دوم");
      expect(data.recentOrders[0].customerName).toBe("مشتری اول داشبورد");
      const monthlySum = data.revenueByMonth.reduce(
        (sum: number, p: { revenue: number }) => sum + p.revenue,
        0,
      );
      expect(monthlySum).toBe(13_000_000);
    });

    it("returns zeroed stats for a provider without data", async () => {
      const res = await freshProvider
        .get(`${API}/provider/dashboard`)
        .expect(200);
      const data = res.body.data;
      expect(data).toEqual(
        expect.objectContaining({
          totalGear: 0,
          gearListed: 0,
          pendingOrders: 0,
          activeRentals: 0,
          totalRevenue: 0,
          revenue30d: 0,
          averageRating: 0,
          avgRating: 0,
          recentOrders: [],
          orders: [],
        }),
      );
      expect(data.revenueByMonth).toHaveLength(6);
      expect(data.revenueByMonth.every((p: any) => p.revenue === 0)).toBe(true);
    });

  });

  describe("GET /admin/dashboard", () => {
    it("aggregates users, gear, orders and completed payment revenue", async () => {
      const res = await admin.get(`${API}/admin/dashboard`).expect(200);
      expect(res.body.success).toBe(true);
      const data = res.body.data;

      expect(data.totalUsers).toBe(6);
      expect(data.totalCustomers).toBe(2);
      expect(data.totalProviders).toBe(3);
      expect(data.totalGear).toBe(4);
      expect(data.totalOrders).toBe(8);
      // PLACED 1 + CONFIRMED 1 + PAID 2 + PICKED_UP 1 + other PAID 1
      expect(data.activeOrders).toBe(5);
      // Completed payments only: 8m + 5m
      expect(data.totalRevenue).toBe(13_000_000);

      const counts = Object.fromEntries(
        data.ordersByStatus.map((row: any) => [row.status, row.count]),
      );
      expect(counts).toEqual({
        PLACED: 1,
        CONFIRMED: 1,
        PAID: 2,
        PICKED_UP: 1,
        RETURNED: 2,
        CANCELLED: 1,
      });
    });
  });
});
