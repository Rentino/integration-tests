import { Role } from "@prisma/client";
import request from "supertest";
import {
  API,
  createAdmin,
  expectEnvelope,
  expectError,
  initSuite,
  loginViaApi,
  registerViaApi,
  type Agent,
  type SuiteContext,
} from "./helpers";

const validPost = (overrides: Record<string, unknown> = {}) => ({
  title: "راهنمای اجاره دوربین",
  excerpt: "نکاتی مهم برای اجاره ایمن دوربین عکاسی.",
  content: "این یک متن کامل و کافی برای مقاله تست یکپارچه درباره اجاره دوربین است.",
  category: "راهنما",
  coverImage: "https://cdn.example.com/cover.jpg",
  ...overrides,
});

describe("Blog public & admin CRUD (API integration)", () => {
  let ctx: SuiteContext;
  let admin: Agent;
  let customer: Agent;
  let adminId: string;
  let provider: Agent;

  beforeAll(async () => {
    ctx = await initSuite();
    const createdAdmin = await createAdmin(ctx.prisma, undefined, "نویسنده مدیر");
    adminId = createdAdmin.id;
    admin = (await loginViaApi(ctx.app, "admin-integration@rentino.test")).agent;

    const c = await registerViaApi(ctx.app, {
      name: "مشتری وبلاگ",
      email: "customer@blog.test",
      role: Role.CUSTOMER,
    });
    customer = c.agent;
    const p = await registerViaApi(ctx.app, {
      name: "تأمین‌کننده وبلاگ",
      email: "provider@blog.test",
      role: Role.PROVIDER,
    });
    provider = p.agent;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe("public blog endpoints", () => {
    it("starts empty and validates pagination", async () => {
      const res = await request(ctx.app.getHttpServer())
        .get(`${API}/blog`)
        .expect(200);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe("OK");
      expect(res.body.data).toEqual([]);
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 20,
        total: 0,
        totalPages: 0,
      });

      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/blog?page=0`),
        400,
      );
      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/blog?limit=101`),
        400,
      );
    });

    it("returns 404 for unknown slugs", async () => {
      const res = await request(ctx.app.getHttpServer())
        .get(`${API}/blog/does-not-exist`)
        .expect(404);
      expect(res.body.message).toBe("مقاله یافت نشد");
    });
  });

  describe("admin blog authorization and validation", () => {
    it("requires an admin for every admin blog endpoint", async () => {
      const id = "00000000-0000-4000-8000-000000000000";
      const calls: Array<[string, (agent: Agent) => request.Test]> = [
        ["get-list", (a) => a.get(`${API}/admin/blog`)],
        ["get-one", (a) => a.get(`${API}/admin/blog/${id}`)],
        ["post", (a) => a.post(`${API}/admin/blog`).send(validPost())],
        ["put", (a) => a.put(`${API}/admin/blog/${id}`).send({ title: "x" })],
        ["publish", (a) => a.patch(`${API}/admin/blog/${id}/publish`)],
        ["unpublish", (a) => a.patch(`${API}/admin/blog/${id}/unpublish`)],
        ["delete", (a) => a.delete(`${API}/admin/blog/${id}`)],
      ];
      for (const [, call] of calls) {
        expectError(await call(customer), 403);
        expectError(await call(provider), 403);
      }
      const server = ctx.app.getHttpServer();
      expectError(await request(server).get(`${API}/admin/blog`), 401);
      expectError(await request(server).post(`${API}/admin/blog`).send(validPost()), 401);
      expectError(
        await request(server).delete(`${API}/admin/blog/${id}`),
        401,
      );
    });

    it("validates create payloads", async () => {
      const empty = await admin.post(`${API}/admin/blog`).send({});
      const body = expectError(empty, 400);
      expect(Object.keys(body.errors)).toEqual(
        expect.arrayContaining(["title", "excerpt", "content"]),
      );

      const tooShort = await admin.post(`${API}/admin/blog`).send({
        title: "ab",
        excerpt: "123456789",
        content: "1234567890123456789",
      });
      const shortBody = expectError(tooShort, 400);
      expect(shortBody.errors.title).toBeDefined();
      expect(shortBody.errors.excerpt).toBeDefined();
      expect(shortBody.errors.content).toBeDefined();

      const tooLong = await admin.post(`${API}/admin/blog`).send(
        validPost({
          title: "x".repeat(161),
          excerpt: "x".repeat(501),
          content: "x".repeat(50001),
          coverImage: "x".repeat(2001),
          category: "x".repeat(81),
        }),
      );
      const longBody = expectError(tooLong, 400);
      expect(Object.keys(longBody.errors)).toEqual(
        expect.arrayContaining([
          "title",
          "excerpt",
          "content",
          "coverImage",
          "category",
        ]),
      );

      const badTypes = await admin.post(`${API}/admin/blog`).send({
        title: 123,
        excerpt: 456,
        content: 789,
        coverImage: 1,
        category: 2,
      });
      expectError(badTypes, 400);
    });
  });

  describe("admin blog lifecycle", () => {
    let post1: any;
    let post2: any;

    it("creates a draft with trimmed fields, auto slug and author info", async () => {
      const res = await admin
        .post(`${API}/admin/blog`)
        .send(
          validPost({
            title: "  راهنمای اجاره دوربین  ",
            excerpt: "  نکاتی مهم برای اجاره ایمن دوربین عکاسی.  ",
          }),
        )
        .expect(201);
      expect(res.body.message).toBe("مقاله ایجاد شد");
      post1 = res.body.data;
      expect(post1).toEqual(
        expect.objectContaining({
          authorId: adminId,
          title: "راهنمای اجاره دوربین",
          slug: "راهنمای-اجاره-دوربین",
          excerpt: "نکاتی مهم برای اجاره ایمن دوربین عکاسی.",
          content: validPost().content,
          coverImage: "https://cdn.example.com/cover.jpg",
          category: "راهنما",
          isPublished: false,
          publishedAt: null,
          date: post1.createdAt,
        }),
      );
      expect(post1.createdAt).toEqual(expect.any(String));
      expect(post1.updatedAt).toEqual(expect.any(String));
      expect(post1.author).toEqual({
        id: adminId,
        name: "نویسنده مدیر",
        avatar: null,
      });
    });

    it("defaults optional fields and suffixes duplicate titles/slugs", async () => {
      const res = await admin
        .post(`${API}/admin/blog`)
        .send(
          validPost({
            title: "راهنمای اجاره دوربین",
            coverImage: "",
            category: undefined,
            content: "  متن با فاصله‌های ابتدا و انتها حفظ می‌شود.  ",
          }),
        )
        .expect(201);
      expect(res.body.data.slug).toBe("راهنمای-اجاره-دوربین-2");
      expect(res.body.data.coverImage).toBeNull();
      expect(res.body.data.category).toBe("");
      expect(res.body.data.content).toBe(
        "  متن با فاصله‌های ابتدا و انتها حفظ می‌شود.  ",
      );

      const third = await admin
        .post(`${API}/admin/blog`)
        .send(validPost({ title: "راهنمای اجاره دوربین" }))
        .expect(201);
      expect(third.body.data.slug).toBe("راهنمای-اجاره-دوربین-3");

      const symbols = await admin
        .post(`${API}/admin/blog`)
        .send(validPost({ title: "!!!" }))
        .expect(201);
      expect(symbols.body.data.slug).toBe("item");
      const symbols2 = await admin
        .post(`${API}/admin/blog`)
        .send(validPost({ title: "***" }))
        .expect(201);
      expect(symbols2.body.data.slug).toBe("item-2");

      // Clean up helper posts, keep post1.
      for (const id of [
        res.body.data.id,
        third.body.data.id,
        symbols.body.data.id,
        symbols2.body.data.id,
      ]) {
        await admin.delete(`${API}/admin/blog/${id}`).expect(200);
      }
    });

    it("hides drafts from public endpoints but lists them for admins", async () => {
      post2 = (
        await admin
          .post(`${API}/admin/blog`)
          .send(
            validPost({
              title: "مقاله پیش‌نویس دوم",
              excerpt: "خلاصه کافی برای مقاله پیش‌نویس دوم.",
            }),
          )
          .expect(201)
      ).body.data;

      const publicList = await request(ctx.app.getHttpServer())
        .get(`${API}/blog`)
        .expect(200);
      expect(publicList.body.data).toEqual([]);
      expect(publicList.body.meta.total).toBe(0);

      const publicSlug = await request(ctx.app.getHttpServer())
        .get(`${API}/blog/${post1.slug}`)
        .expect(404);
      expect(publicSlug.body.message).toBe("مقاله یافت نشد");

      const adminList = await admin.get(`${API}/admin/blog`).expect(200);
      expect(adminList.body.meta.total).toBe(2);
      expect(adminList.body.data.map((p: any) => p.id)).toEqual(
        expect.arrayContaining([post1.id, post2.id]),
      );

      const draftFilter = await admin
        .get(`${API}/admin/blog?status=draft`)
        .expect(200);
      expect(draftFilter.body.meta.total).toBe(2);
      const publishedFilter = await admin
        .get(`${API}/admin/blog?status=PUBLISHED`)
        .expect(200);
      expect(publishedFilter.body.data).toEqual([]);
      const bogusFilter = await admin
        .get(`${API}/admin/blog?status=WHATEVER`)
        .expect(200);
      expect(bogusFilter.body.meta.total).toBe(2);

      const byId = await admin.get(`${API}/admin/blog/${post1.id}`).expect(200);
      expect(byId.body.data.id).toBe(post1.id);
      expect(byId.body.data.isPublished).toBe(false);

      const missing = await admin.get(
        `${API}/admin/blog/00000000-0000-4000-8000-000000000000`,
      );
      expectError(missing, 404);
      expect(missing.body.message).toBe("مقاله یافت نشد");
    });

    it("publishes a post and makes it visible publicly", async () => {
      const res = await admin
        .patch(`${API}/admin/blog/${post1.id}/publish`)
        .expect(200);
      expect(res.body.message).toBe("مقاله منتشر شد");
      expect(res.body.data.isPublished).toBe(true);
      expect(res.body.data.publishedAt).toEqual(expect.any(String));
      expect(res.body.data.date).toBe(res.body.data.publishedAt);
      post1 = res.body.data;

      const publicList = await request(ctx.app.getHttpServer())
        .get(`${API}/blog`)
        .expect(200);
      expect(publicList.body.meta.total).toBe(1);
      expect(publicList.body.data[0].id).toBe(post1.id);
      expect(publicList.body.data[0].author).toEqual({
        id: adminId,
        name: "نویسنده مدیر",
        avatar: null,
      });

      const publicPost = await request(ctx.app.getHttpServer())
        .get(`${API}/blog/${post1.slug}`)
        .expect(200);
      expect(publicPost.body.data.id).toBe(post1.id);
      expect(publicPost.body.data.content).toBe(validPost().content);

      // Publishing again keeps the original publishedAt.
      const again = await admin
        .patch(`${API}/admin/blog/${post1.id}/publish`)
        .expect(200);
      expect(again.body.data.publishedAt).toBe(post1.publishedAt);

      // Admin filter now shows it as published.
      const publishedFilter = await admin
        .get(`${API}/admin/blog?status=PUBLISHED`)
        .expect(200);
      expect(publishedFilter.body.meta.total).toBe(1);
      expect(publishedFilter.body.data[0].id).toBe(post1.id);

      expectError(
        await admin.patch(
          `${API}/admin/blog/00000000-0000-4000-8000-000000000000/publish`,
        ),
        404,
      );
    });

    it("orders published posts by publishedAt descending and paginates", async () => {
      const third = (
        await admin
          .post(`${API}/admin/blog`)
          .send(
            validPost({
              title: "مقاله سوم منتشر شده",
              excerpt: "خلاصه کافی برای مقاله سوم منتشر شده.",
            }),
          )
          .expect(201)
      ).body.data;
      await admin.patch(`${API}/admin/blog/${post2.id}/publish`).expect(200);
      await admin.patch(`${API}/admin/blog/${third.id}/publish`).expect(200);

      // Force deterministic timestamps.
      await ctx.prisma.blogPost.update({
        where: { id: post1.id },
        data: {
          publishedAt: new Date("2026-10-01T00:00:00.000Z"),
          createdAt: new Date("2026-09-01T00:00:00.000Z"),
        },
      });
      await ctx.prisma.blogPost.update({
        where: { id: post2.id },
        data: {
          publishedAt: new Date("2026-10-03T00:00:00.000Z"),
          createdAt: new Date("2026-09-02T00:00:00.000Z"),
        },
      });
      await ctx.prisma.blogPost.update({
        where: { id: third.id },
        data: {
          publishedAt: new Date("2026-10-02T00:00:00.000Z"),
          createdAt: new Date("2026-09-03T00:00:00.000Z"),
        },
      });

      const page1 = await request(ctx.app.getHttpServer())
        .get(`${API}/blog?page=1&limit=2`)
        .expect(200);
      expect(page1.body.meta).toEqual({
        page: 1,
        limit: 2,
        total: 3,
        totalPages: 2,
      });
      expect(page1.body.data.map((p: any) => p.id)).toEqual([
        post2.id,
        third.id,
      ]);

      const page2 = await request(ctx.app.getHttpServer())
        .get(`${API}/blog?page=2&limit=2`)
        .expect(200);
      expect(page2.body.data.map((p: any) => p.id)).toEqual([post1.id]);

      // Admin list is ordered by createdAt descending.
      const adminList = await admin
        .get(`${API}/admin/blog?limit=100`)
        .expect(200);
      expect(adminList.body.meta.total).toBe(3);
      expect(adminList.body.data[0].id).toBe(third.id);

      // restore post2's publishedAt through API-only state isn't required
      post1 = await ctx.prisma.blogPost.findUniqueOrThrow({
        where: { id: post1.id },
      });
    });

    it("updates fields without changing the slug and validates input", async () => {
      const res = await admin
        .put(`${API}/admin/blog/${post1.id}`)
        .send({
          title: "  عنوان به‌روزرسانی‌شده  ",
          excerpt: "  خلاصه تازه برای این مقاله.  ",
          content: "محتوای کامل تازه برای مقاله بعد از به‌روزرسانی.",
          coverImage: "",
          category: "اخبار",
        })
        .expect(200);
      expect(res.body.message).toBe("مقاله به‌روزرسانی شد");
      expect(res.body.data).toEqual(
        expect.objectContaining({
          title: "عنوان به‌روزرسانی‌شده",
          excerpt: "خلاصه تازه برای این مقاله.",
          content: "محتوای کامل تازه برای مقاله بعد از به‌روزرسانی.",
          coverImage: null,
          category: "اخبار",
          slug: post1.slug,
        }),
      );

      const partial = await admin
        .put(`${API}/admin/blog/${post1.id}`)
        .send({ category: "جدید" })
        .expect(200);
      expect(partial.body.data.category).toBe("جدید");
      expect(partial.body.data.title).toBe("عنوان به‌روزرسانی‌شده");

      const noop = await admin
        .put(`${API}/admin/blog/${post1.id}`)
        .send({})
        .expect(200);
      expect(noop.body.data.category).toBe("جدید");

      const invalid = await admin
        .put(`${API}/admin/blog/${post1.id}`)
        .send({ title: "ab" });
      expect(expectError(invalid, 400).errors.title).toBeDefined();

      const missing = await admin
        .put(`${API}/admin/blog/00000000-0000-4000-8000-000000000000`)
        .send({ title: "عنوان معتبر" });
      expectError(missing, 404);
      expect(missing.body.message).toBe("مقاله یافت نشد");
    });

    it("unpublishes and republishes posts", async () => {
      const unpublished = await admin
        .patch(`${API}/admin/blog/${post1.id}/unpublish`)
        .expect(200);
      expect(unpublished.body.message).toBe("انتشار مقاله لغو شد");
      expect(unpublished.body.data.isPublished).toBe(false);
      expect(unpublished.body.data.publishedAt).toBeNull();
      expect(unpublished.body.data.date).toBe(unpublished.body.data.createdAt);

      const publicList = await request(ctx.app.getHttpServer())
        .get(`${API}/blog`)
        .expect(200);
      expect(publicList.body.data.map((p: any) => p.id)).not.toContain(post1.id);
      expect(publicList.body.meta.total).toBe(2);

      expectError(
        await request(ctx.app.getHttpServer()).get(`${API}/blog/${post1.slug}`),
        404,
      );

      // Unpublishing again is idempotent.
      const again = await admin
        .patch(`${API}/admin/blog/${post1.id}/unpublish`)
        .expect(200);
      expect(again.body.data.isPublished).toBe(false);
      expect(again.body.data.publishedAt).toBeNull();

      expectError(
        await admin.patch(
          `${API}/admin/blog/00000000-0000-4000-8000-000000000000/unpublish`,
        ),
        404,
      );

      const republished = await admin
        .patch(`${API}/admin/blog/${post1.id}/publish`)
        .expect(200);
      expect(republished.body.data.isPublished).toBe(true);
      expect(republished.body.data.publishedAt).toEqual(expect.any(String));
    });

    it("deletes posts and reports missing ones", async () => {
      const removed = await admin
        .delete(`${API}/admin/blog/${post2.id}`)
        .expect(200);
      expect(removed.body.success).toBe(true);
      expect(removed.body.message).toBe("مقاله حذف شد");
      expect(removed.body.data).toBeNull();
      expect(
        await ctx.prisma.blogPost.findUnique({ where: { id: post2.id } }),
      ).toBeNull();

      const again = await admin.delete(`${API}/admin/blog/${post2.id}`);
      expectError(again, 404);
      expect(again.body.message).toBe("مقاله یافت نشد");

      const publicList = await request(ctx.app.getHttpServer())
        .get(`${API}/blog`)
        .expect(200);
      expect(publicList.body.data.map((p: any) => p.id)).not.toContain(post2.id);
    });
  });
});
