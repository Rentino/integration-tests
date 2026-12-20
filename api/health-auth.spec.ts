import request from "supertest";
import { Role, UserStatus } from "@prisma/client";
import {
  ADMIN_EMAIL,
  API,
  TEST_PASSWORD,
  agentFor,
  cookieFrom,
  createAdmin,
  expectEnvelope,
  expectError,
  initSuite,
  rawSetCookie,
  registerViaApi,
  type Agent,
  type SuiteContext,
} from "./helpers";

describe("Health & authentication (API integration)", () => {
  let ctx: SuiteContext;
  let provider: Agent;
  let customer: Agent;
  let providerUser: any;
  let customerUser: any;

  beforeAll(async () => {
    ctx = await initSuite();

    await createAdmin(ctx.prisma, ADMIN_EMAIL);

    const registeredProvider = await registerViaApi(ctx.app, {
      name: "  تأمین‌کننده تست  ",
      email: "Provider-Integration@Rentino.Test",
      role: Role.PROVIDER,
    });
    provider = registeredProvider.agent;
    providerUser = registeredProvider.user;

    const registeredCustomer = await registerViaApi(ctx.app, {
      name: "مشتری تست",
      email: "customer-integration@rentino.test",
      role: Role.CUSTOMER,
    });
    customer = registeredCustomer.agent;
    customerUser = registeredCustomer.user;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe("health", () => {
    it("reports database connectivity without the API prefix or envelope", async () => {
      const res = await request(ctx.app.getHttpServer()).get("/health").expect(200);
      expect(res.body.status).toBe("ok");
      expect(res.body.database).toBe("up");
      expect(typeof res.body.timestamp).toBe("string");
      expect(res.body.success).toBeUndefined();
    });

    it("is not exposed under /api/v1/health", async () => {
      await request(ctx.app.getHttpServer()).get(`${API}/health`).expect(404);
    });
  });

  describe("registration", () => {
    it("creates a provider, normalizes the email, trims the name and sets auth cookies", async () => {
      expect(providerUser.email).toBe("provider-integration@rentino.test");
      expect(providerUser.name).toBe("تأمین‌کننده تست");
      expect(providerUser.role).toBe("PROVIDER");
      expect(providerUser.passwordHash).toBeUndefined();

      const again = await registerViaApi(ctx.app, {
        name: "تأمین‌کننده دوم",
        email: "provider-2@rentino.test",
        role: Role.PROVIDER,
      });
      expectEnvelope(again.response, 201);
      expect(again.response.body.message).toBe("ثبت‌نام با موفقیت انجام شد");
      expect(cookieFrom(again.response, "accessToken")).toMatch(/^accessToken=/);
      const refreshCookie = rawSetCookie(again.response, "refreshToken");
      expect(refreshCookie).toContain("HttpOnly");
      expect(refreshCookie).toContain("SameSite=Lax");
      const stored = await ctx.prisma.refreshToken.count({
        where: { userId: again.user.id },
      });
      expect(stored).toBe(1);
    });

    it("refuses public ADMIN and unknown role registration", async () => {
      for (const role of [Role.ADMIN, "SUPERADMIN", undefined]) {
        const res = await request(ctx.app.getHttpServer())
          .post(`${API}/auth/register`)
          .send({
            name: "نفوذی",
            email: `sneaky-${String(role)}@rentino.test`,
            password: TEST_PASSWORD,
            role,
          });
        const body = expectError(res, 400);
        expect(body.errors?.role ?? body.errors?.role).toBeTruthy();
      }
    });

    it("returns field-level errors for a weak password and invalid fields", async () => {
      const res = await request(ctx.app.getHttpServer())
        .post(`${API}/auth/register`)
        .send({
          name: "a",
          email: "not-an-email",
          password: "abc",
          role: Role.CUSTOMER,
        });
      const body = expectError(res, 400);
      expect(body.errors).toBeDefined();
      expect(Object.keys(body.errors)).toEqual(
        expect.arrayContaining(["name", "email", "password"]),
      );
      expect(body.errors.password.join(" ")).toContain("۸");
    });

    it("refuses a duplicate email case-insensitively", async () => {
      const res = await request(ctx.app.getHttpServer())
        .post(`${API}/auth/register`)
        .send({
          name: "تکراری",
          email: "PROVIDER-INTEGRATION@rentino.test",
          password: TEST_PASSWORD,
          role: Role.CUSTOMER,
        });
      expectError(res, 409).message;
      expect(res.body.message).toContain("قبلاً ثبت شده");
    });
  });

  describe("login", () => {
    it("logs in with a case-insensitive email and sets cookies", async () => {
      const res = await request(ctx.app.getHttpServer())
        .post(`${API}/auth/login`)
        .send({ email: "CUSTOMER-INTEGRATION@RENTINO.TEST", password: TEST_PASSWORD })
        .expect(200);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe("ورود با موفقیت انجام شد");
      expect(res.body.data.user.id).toBe(customerUser.id);
      expect(cookieFrom(res, "accessToken")).toBeTruthy();
      expect(cookieFrom(res, "refreshToken")).toBeTruthy();
    });

    it("rejects a wrong password and an unknown email with the same 401 message", async () => {
      const wrongPassword = await request(ctx.app.getHttpServer())
        .post(`${API}/auth/login`)
        .send({ email: "customer-integration@rentino.test", password: "WrongPass1" });
      const unknown = await request(ctx.app.getHttpServer())
        .post(`${API}/auth/login`)
        .send({ email: "nobody@rentino.test", password: TEST_PASSWORD });
      expectError(wrongPassword, 401);
      expectError(unknown, 401);
      expect(wrongPassword.body.message).toBe(unknown.body.message);
    });

    it("validates the login payload", async () => {
      const res = await request(ctx.app.getHttpServer())
        .post(`${API}/auth/login`)
        .send({ email: "bad", password: "" });
      const body = expectError(res, 400);
      expect(Object.keys(body.errors)).toEqual(
        expect.arrayContaining(["email", "password"]),
      );
    });

    it("blocks a suspended account from logging in", async () => {
      const victim = await registerViaApi(ctx.app, {
        name: "کاربر مسدود",
        email: "suspended-login@rentino.test",
      });
      await ctx.prisma.user.update({
        where: { id: victim.user.id },
        data: { status: UserStatus.SUSPENDED },
      });
      const res = await request(ctx.app.getHttpServer())
        .post(`${API}/auth/login`)
        .send({ email: "suspended-login@rentino.test", password: TEST_PASSWORD });
      expectError(res, 403);
      expect(res.body.message).toContain("مسدود");
    });

    it("answers 501 for the unimplemented Google login", async () => {
      const res = await request(ctx.app.getHttpServer())
        .post(`${API}/auth/google`)
        .send({ idToken: "anything" });
      expectError(res, 501);
      expect(res.body.message).toContain("گوگل");
    });
  });

  describe("current user (/auth/me)", () => {
    it("requires authentication", async () => {
      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/auth/me`),
        401,
      );
    });

    it("returns the profile for a cookie-authenticated caller", async () => {
      const res = await customer.get(`${API}/auth/me`).expect(200);
      expect(res.body.data.email).toBe("customer-integration@rentino.test");
      expect(res.body.data.role).toBe(Role.CUSTOMER);
      expect(res.body.data.avatarUrl).toBeNull();
      expect(res.body.data.passwordHash).toBeUndefined();
    });

    it("also accepts an Authorization: Bearer access token", async () => {
      const login = await request(ctx.app.getHttpServer())
        .post(`${API}/auth/login`)
        .send({ email: "customer-integration@rentino.test", password: TEST_PASSWORD })
        .expect(200);
      const token = cookieFrom(login, "accessToken")!.slice("accessToken=".length);
      const res = await request(ctx.app.getHttpServer())
        .get(`${API}/auth/me`)
        .set("Authorization", `Bearer ${token}`)
        .expect(200);
      expect(res.body.data.id).toBe(customerUser.id);
    });

    it("rejects malformed and invalid tokens", async () => {
      const garbage = await request(ctx.app.getHttpServer())
        .get(`${API}/auth/me`)
        .set("Cookie", "accessToken=not-a-jwt");
      expectError(garbage, 401);
      expect(garbage.body.message).toContain("منقضی");

      const wrongBearerScheme = await request(ctx.app.getHttpServer())
        .get(`${API}/auth/me`)
        .set("Authorization", "Token abc");
      expectError(wrongBearerScheme, 401);
    });

    it("rejects a valid token once the user is suspended", async () => {
      const session = await registerViaApi(ctx.app, {
        name: "کاربر تعلیق",
        email: "suspend-me@rentino.test",
      });
      await ctx.prisma.user.update({
        where: { id: session.user.id },
        data: { status: UserStatus.SUSPENDED },
      });
      const res = await session.agent.get(`${API}/auth/me`);
      expectError(res, 403);
    });

    it("rejects a valid token after the user row is deleted", async () => {
      const session = await registerViaApi(ctx.app, {
        name: "کاربر حذف‌شده",
        email: "delete-me@rentino.test",
      });
      await ctx.prisma.user.delete({ where: { id: session.user.id } });
      const res = await session.agent.get(`${API}/auth/me`);
      expectError(res, 401);
      expect(res.body.message).toContain("کاربر یافت نشد");
    });
  });

  describe("refresh tokens", () => {
    it("requires a refresh cookie", async () => {
      expectError(
        await request(ctx.app.getHttpServer()).post(`${API}/auth/refresh`),
        401,
      );
    });

    it("rotates the refresh token and invalidates the previous one", async () => {
      const login = await request(ctx.app.getHttpServer())
        .post(`${API}/auth/login`)
        .send({ email: "customer-integration@rentino.test", password: TEST_PASSWORD })
        .expect(200);
      const original = cookieFrom(login, "refreshToken")!;

      const rotated = await request(ctx.app.getHttpServer())
        .post(`${API}/auth/refresh`)
        .set("Cookie", original)
        .expect(200);
      expect(rotated.body.message).toBe("نشست تازه‌سازی شد");
      expect(rotated.body.data.user.email).toBe("customer-integration@rentino.test");
      const replacement = cookieFrom(rotated, "refreshToken")!;
      expect(replacement).not.toBe(original);

      // Replaying the consumed token fails.
      expectError(
        await request(ctx.app.getHttpServer())
          .post(`${API}/auth/refresh`)
          .set("Cookie", original),
        401,
      );

      // The replacement token still works.
      await request(ctx.app.getHttpServer())
        .post(`${API}/auth/refresh`)
        .set("Cookie", replacement)
        .expect(200);
    });

    it("rejects garbage tokens and tokens whose stored expiry has passed", async () => {
      expectError(
        await request(ctx.app.getHttpServer())
          .post(`${API}/auth/refresh`)
          .set("Cookie", "refreshToken=not-a-jwt"),
        401,
      );

      const login = await request(ctx.app.getHttpServer())
        .post(`${API}/auth/login`)
        .send({ email: "customer-integration@rentino.test", password: TEST_PASSWORD })
        .expect(200);
      const raw = cookieFrom(login, "refreshToken")!;
      const token = decodeURIComponent(raw.slice("refreshToken=".length));
      const stored = await ctx.prisma.refreshToken.findFirst({
        where: { userId: customerUser.id, revokedAt: null },
        orderBy: { createdAt: "desc" },
      });
      expect(stored).toBeTruthy();
      await ctx.prisma.refreshToken.update({
        where: { id: stored!.id },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });
      expectError(
        await request(ctx.app.getHttpServer())
          .post(`${API}/auth/refresh`)
          .set("Cookie", raw),
        401,
      );
      expect(token).toBeTruthy();
    });

    it("rejects refresh for a suspended user", async () => {
      const session = await registerViaApi(ctx.app, {
        name: "تعلیق رفرش",
        email: "refresh-suspended@rentino.test",
      });
      const login = await request(ctx.app.getHttpServer())
        .post(`${API}/auth/login`)
        .send({ email: "refresh-suspended@rentino.test", password: TEST_PASSWORD })
        .expect(200);
      const raw = cookieFrom(login, "refreshToken")!;
      await ctx.prisma.user.update({
        where: { id: session.user.id },
        data: { status: UserStatus.SUSPENDED },
      });
      expectError(
        await request(ctx.app.getHttpServer())
          .post(`${API}/auth/refresh`)
          .set("Cookie", raw),
        403,
      );
    });

    it("rejects a refresh token when the user row is gone", async () => {
      const session = await registerViaApi(ctx.app, {
        name: "حذف رفرش",
        email: "refresh-deleted@rentino.test",
      });
      const login = await request(ctx.app.getHttpServer())
        .post(`${API}/auth/login`)
        .send({ email: "refresh-deleted@rentino.test", password: TEST_PASSWORD })
        .expect(200);
      const raw = cookieFrom(login, "refreshToken")!;
      // Token rows cascade with the user.
      await ctx.prisma.user.delete({ where: { id: session.user.id } });
      expectError(
        await request(ctx.app.getHttpServer())
          .post(`${API}/auth/refresh`)
          .set("Cookie", raw),
        401,
      );
    });
  });

  describe("logout", () => {
    it("succeeds without a refresh cookie and clears auth cookies", async () => {
      const res = await request(ctx.app.getHttpServer())
        .post(`${API}/auth/logout`)
        .expect(200);
      expect(res.body.message).toBe("با موفقیت خارج شدید");
      expect(res.body.data).toBeNull();
      const cleared = (res.headers["set-cookie"] as unknown as string[]).join(";");
      expect(cleared).toContain("accessToken=;");
      expect(cleared).toContain("refreshToken=;");
    });

    it("revokes the presented refresh token", async () => {
      const login = await request(ctx.app.getHttpServer())
        .post(`${API}/auth/login`)
        .send({ email: "customer-integration@rentino.test", password: TEST_PASSWORD })
        .expect(200);
      const raw = cookieFrom(login, "refreshToken")!;
      await request(ctx.app.getHttpServer())
        .post(`${API}/auth/logout`)
        .set("Cookie", raw)
        .expect(200);
      expectError(
        await request(ctx.app.getHttpServer())
          .post(`${API}/auth/refresh`)
          .set("Cookie", raw),
        401,
      );
    });

    it("can be called by an authenticated agent", async () => {
      const temp = agentFor(ctx.app);
      await temp
        .post(`${API}/auth/login`)
        .send({ email: "provider-integration@rentino.test", password: TEST_PASSWORD })
        .expect(200);
      await temp.post(`${API}/auth/logout`).expect(200);
      expectError(await temp.get(`${API}/auth/me`), 401);
    });
  });

  it("never leaks provider or user credentials in responses", async () => {
    const profile = await provider.get(`${API}/auth/me`).expect(200);
    expect(JSON.stringify(profile.body)).not.toContain("passwordHash");
  });
});
