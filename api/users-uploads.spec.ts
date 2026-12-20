import { Role, UserStatus } from "@prisma/client";
import * as fs from "node:fs";
import * as path from "node:path";
import request from "supertest";
import {
  API,
  TEST_PASSWORD,
  createAdmin,
  expectEnvelope,
  expectError,
  initSuite,
  loginViaApi,
  registerViaApi,
  type Agent,
  type SuiteContext,
} from "./helpers";

describe("Users, profiles, admin users & uploads (API integration)", () => {
  let ctx: SuiteContext;
  let admin: Agent;
  let customer: Agent;
  let provider: Agent;
  let customerUser: any;
  let providerUser: any;
  const uploadedFiles: string[] = [];

  beforeAll(async () => {
    ctx = await initSuite();
    await createAdmin(ctx.prisma);

    admin = (await loginViaApi(ctx.app, "admin-integration@rentino.test")).agent;

    const c = await registerViaApi(ctx.app, {
      name: "مشتری پروفایل",
      email: "customer@users.test",
      role: Role.CUSTOMER,
    });
    customer = c.agent;
    customerUser = c.user;

    const p = await registerViaApi(ctx.app, {
      name: "تأمین‌کننده پروفایل",
      email: "provider@users.test",
      role: Role.PROVIDER,
    });
    provider = p.agent;
    providerUser = p.user;
  });

  afterAll(async () => {
    for (const file of uploadedFiles) {
      try {
        fs.unlinkSync(file);
      } catch {
        // ignore
      }
    }
    await ctx.app.close();
  });

  describe("PUT /users/me", () => {
    it("requires authentication", async () => {
      expectError(
        await request(ctx.app.getHttpServer())
          .put(`${API}/users/me`)
          .send({ name: "Nobody" }),
        401,
      );
    });

    it("updates the name (trimmed) and avatarUrl and returns the public contract", async () => {
      const res = await customer
        .put(`${API}/users/me`)
        .send({
          name: "  نام تازه مشتری  ",
          avatarUrl: "https://cdn.example.com/avatar.png",
        })
        .expect(200);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe("پروفایل با موفقیت به‌روزرسانی شد");
      expect(res.body.data).toEqual(
        expect.objectContaining({
          id: customerUser.id,
          name: "نام تازه مشتری",
          email: "customer@users.test",
          role: Role.CUSTOMER,
          status: UserStatus.ACTIVE,
          avatarUrl: "https://cdn.example.com/avatar.png",
          avatar: "https://cdn.example.com/avatar.png",
        }),
      );
      expect(res.body.data.createdAt).toEqual(expect.any(String));
      expect(res.body.data.passwordHash).toBeUndefined();

      const me = await customer.get(`${API}/auth/me`).expect(200);
      expect(me.body.data.avatar).toBe("https://cdn.example.com/avatar.png");
    });

    it("supports partial updates and leaves other fields unchanged", async () => {
      const res = await customer
        .put(`${API}/users/me`)
        .send({ name: "فقط نام" })
        .expect(200);
      expect(res.body.data.name).toBe("فقط نام");
      expect(res.body.data.avatarUrl).toBe(
        "https://cdn.example.com/avatar.png",
      );

      const empty = await customer.put(`${API}/users/me`).send({}).expect(200);
      expect(empty.body.data.name).toBe("فقط نام");
    });

    it("clears the avatar when an empty string is sent", async () => {
      const res = await customer
        .put(`${API}/users/me`)
        .send({ avatarUrl: "" })
        .expect(200);
      expect(res.body.data.avatarUrl).toBeNull();
      expect(res.body.data.avatar).toBeNull();
    });

    it("validates name length and avatar URL format", async () => {
      const shortName = await customer
        .put(`${API}/users/me`)
        .send({ name: "a" });
      expect(expectError(shortName, 400).errors.name).toBeDefined();

      const badNameType = await customer
        .put(`${API}/users/me`)
        .send({ name: 42 });
      expect(expectError(badNameType, 400).errors.name).toBeDefined();

      const badUrl = await customer
        .put(`${API}/users/me`)
        .send({ avatarUrl: "not-a-url" });
      expect(expectError(badUrl, 400).errors.avatarUrl).toBeDefined();
    });

    it("stores avatars relative path when it's a full valid URL only", async () => {
      const res = await provider
        .put(`${API}/users/me`)
        .send({ avatarUrl: "http://example.com/a.jpg" })
        .expect(200);
      expect(res.body.data.avatar).toBe("http://example.com/a.jpg");
    });
  });

  describe("GET /admin/users", () => {
    it("requires an admin", async () => {
      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/admin/users`),
        401,
      );
      expectError(await customer.get(`${API}/admin/users`), 403);
      expectError(await provider.get(`${API}/admin/users`), 403);
    });

    it("lists users newest-first with pagination and without secrets", async () => {
      const first = await admin
        .get(`${API}/admin/users?page=1&limit=2`)
        .expect(200);
      expect(first.body.meta).toEqual({
        page: 1,
        limit: 2,
        total: 3,
        totalPages: 2,
      });
      expect(first.body.data).toHaveLength(2);
      const serialized = JSON.stringify(first.body);
      expect(serialized).not.toContain("passwordHash");
      expect(Object.keys(first.body.data[0])).toEqual(
        expect.arrayContaining([
          "id",
          "name",
          "email",
          "role",
          "status",
          "avatarUrl",
          "avatar",
          "createdAt",
        ]),
      );

      const second = await admin
        .get(`${API}/admin/users?page=2&limit=2`)
        .expect(200);
      expect(second.body.data).toHaveLength(1);
      expect(second.body.meta.totalPages).toBe(2);

      const beyond = await admin
        .get(`${API}/admin/users?page=10&limit=2`)
        .expect(200);
      expect(beyond.body.data).toEqual([]);
    });

    it("orders users by createdAt descending", async () => {
      await ctx.prisma.user.update({
        where: { id: customerUser.id },
        data: { createdAt: new Date("2020-01-01T00:00:00.000Z") },
      });
      const res = await admin.get(`${API}/admin/users?limit=100`).expect(200);
      const ids = res.body.data.map((u: any) => u.id);
      expect(ids[ids.length - 1]).toBe(customerUser.id);
    });

    it("validates pagination", async () => {
      expectError(await admin.get(`${API}/admin/users?page=0`), 400);
      expectError(await admin.get(`${API}/admin/users?limit=101`), 400);
      expectError(await admin.get(`${API}/admin/users?limit=abc`), 400);
    });
  });

  describe("PATCH /admin/users/:id", () => {
    it("enforces the admin role", async () => {
      expectError(
        await customer
          .patch(`${API}/admin/users/${customerUser.id}`)
          .send({ role: Role.ADMIN }),
        403,
      );
      expectError(
        await request(ctx.app.getHttpServer())
          .patch(`${API}/admin/users/${customerUser.id}`)
          .send({ role: Role.ADMIN }),
        401,
      );
    });

    it("updates role, status and trimmed name", async () => {
      const promoted = await admin
        .patch(`${API}/admin/users/${providerUser.id}`)
        .send({ role: Role.CUSTOMER, status: UserStatus.SUSPENDED, name: "  تغییر یافته  " })
        .expect(200);
      expect(promoted.body.message).toBe("OK");
      expect(promoted.body.data).toEqual(
        expect.objectContaining({
          id: providerUser.id,
          role: Role.CUSTOMER,
          status: UserStatus.SUSPENDED,
          name: "تغییر یافته",
        }),
      );

      // Suspension blocks login with the new status.
      const blocked = await request(ctx.app.getHttpServer())
        .post(`${API}/auth/login`)
        .send({ email: "provider@users.test", password: TEST_PASSWORD });
      expectError(blocked, 403);

      // Restore role/status and verify a fresh login receives the new role.
      const restored = await admin
        .patch(`${API}/admin/users/${providerUser.id}`)
        .send({ role: Role.PROVIDER, status: UserStatus.ACTIVE })
        .expect(200);
      expect(restored.body.data.role).toBe(Role.PROVIDER);
      expect(restored.body.data.status).toBe(UserStatus.ACTIVE);

      const relogin = await loginViaApi(ctx.app, "provider@users.test");
      expectEnvelope(relogin.response, 200);
      expect(relogin.response.body.data.user.role).toBe(Role.PROVIDER);
    });

    it("treats an empty payload as a no-op", async () => {
      const res = await admin
        .patch(`${API}/admin/users/${customerUser.id}`)
        .send({})
        .expect(200);
      expect(res.body.data.name).toBe("فقط نام");
      expect(res.body.data.role).toBe(Role.CUSTOMER);
    });

    it("validates role/status/name and reports unknown users", async () => {
      const badRole = await admin
        .patch(`${API}/admin/users/${customerUser.id}`)
        .send({ role: "SUPERADMIN" });
      expect(expectError(badRole, 400).errors.role).toBeDefined();

      const badStatus = await admin
        .patch(`${API}/admin/users/${customerUser.id}`)
        .send({ status: "DELETED" });
      expect(expectError(badStatus, 400).errors.status).toBeDefined();

      const badName = await admin
        .patch(`${API}/admin/users/${customerUser.id}`)
        .send({ name: "x" });
      expect(expectError(badName, 400).errors.name).toBeDefined();

      const missing = await admin
        .patch(`${API}/admin/users/00000000-0000-4000-8000-000000000000`)
        .send({ role: Role.CUSTOMER });
      expectError(missing, 404);
      expect(missing.body.message).toBe("کاربر یافت نشد");
    });
  });

  describe("POST /uploads/images", () => {
    const uploadUrl = `${API}/uploads/images`;

    it("requires an authenticated provider or admin", async () => {
      expectError(
        await request(ctx.app.getHttpServer())
          .post(uploadUrl)
          .attach("file", Buffer.from("img"), {
            filename: "photo.png",
            contentType: "image/png",
          }),
        401,
      );
      expectError(
        await customer
          .post(uploadUrl)
          .attach("file", Buffer.from("img"), {
            filename: "photo.png",
            contentType: "image/png",
          }),
        403,
      );
    });

    it("stores an image for a provider and returns a static URL", async () => {
      const res = await provider
        .post(uploadUrl)
        .attach("file", Buffer.from("fake-png-bytes"), {
          filename: "My.Photo.PNG",
          contentType: "image/png",
        })
        .expect(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.url).toMatch(/^\/uploads\/[0-9a-f-]{36}\.png$/);
      expect(res.body.data.url).not.toContain("My.Photo");
      const filename = res.body.data.url.split("/").pop();
      uploadedFiles.push(path.join(process.cwd(), "uploads", filename));

      const onDisk = fs.existsSync(path.join(process.cwd(), "uploads", filename));
      expect(onDisk).toBe(true);

      const download = await request(ctx.app.getHttpServer())
        .get(res.body.data.url)
        .expect(200);
      expect(download.headers["content-type"]).toContain("image/png");
    });

    it("lets an admin upload too and accepts a file at the size limit", async () => {
      const res = await admin
        .post(uploadUrl)
        .attach("file", Buffer.alloc(2 * 1024 * 1024, 1), {
          filename: "limit.jpg",
          contentType: "image/jpeg",
        })
        .expect(201);
      const filename = res.body.data.url.split("/").pop();
      uploadedFiles.push(path.join(process.cwd(), "uploads", filename));
      expect(res.body.data.url).toMatch(/\.jpg$/);
    });

    it("rejects files larger than 2 MB", async () => {
      const res = await provider
        .post(uploadUrl)
        .attach("file", Buffer.alloc(2 * 1024 * 1024 + 1, 1), {
          filename: "too-big.png",
          contentType: "image/png",
        });
      expect(res.status).toBe(413);
    });

    it("rejects non-image mime types", async () => {
      const res = await provider
        .post(uploadUrl)
        .attach("file", Buffer.from("hello"), {
          filename: "notes.txt",
          contentType: "text/plain",
        });
      expectError(res, 400);
      expect(res.body.message).toContain("فقط فایل تصویر");
    });

    it("rejects requests without a file", async () => {
      const res = await provider.post(uploadUrl);
      expectError(res, 400);
      expect(res.body.message).toBe("فایلی ارسال نشد");
    });

    it("supports gif/webp and preserves lowercased extension", async () => {
      const res = await provider
        .post(uploadUrl)
        .attach("file", Buffer.from("GIF89a"), {
          filename: "anim.GIF",
          contentType: "image/gif",
        })
        .expect(201);
      expect(res.body.data.url).toMatch(/\.gif$/);
      const filename = res.body.data.url.split("/").pop();
      uploadedFiles.push(path.join(process.cwd(), "uploads", filename));
    });
  });
});
