import { describe, expect, it, vi } from "vitest";
import { createIdentityHttp } from "./http";
import { deriveCsrfToken } from "./csrf";
import { STATUS_OF } from "./response";
import { CSRF_SECRET, DAY, err, mkReq, nodeCrypto, NOW, ok, ORIGIN, cookieOf, rig, stubIdentity, TOKEN, TOKEN_2 } from "./test-kit";

const csrfOf = (t = TOKEN): string => deriveCsrfToken(nodeCrypto, CSRF_SECRET, t) as string;
const COOKIE = cookieOf(TOKEN);
const CLEAR = "__Host-sid=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; HttpOnly; Secure; SameSite=Lax";
const errCode = (r: { body: Readonly<Record<string, unknown>> }): unknown => (r.body["error"] as { code: unknown }).code;
const phoneBody = { phone: "09121234567" };
const verifyBody = { phone: "09121234567", code: "123456" };

describe("identity-http · ساخت", () => {
  const base = { config: { csrfSecret: CSRF_SECRET, allowedOrigins: [ORIGIN] }, identity: stubIdentity(), crypto: nodeCrypto, clock: { now: () => NOW } };
  it("گزینهٔ درست ⇒ ok و شیءِ یخ‌زده با نامِ کوکی", () => {
    const r = createIdentityHttp(base);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(Object.isFrozen(r.value)).toBe(true);
      expect(r.value.cookieName).toBe("__Host-sid");
    }
  });
  it("کلیدِ ناشناخته، شیءِ ناقص و پیکربندیِ بد ⇒ issues بی‌نشتِ راز", () => {
    for (const bad of [
      { ...base, extra: 1 },
      { ...base, identity: {} },
      { ...base, crypto: { randomBytes: () => new Uint8Array() } },
      { ...base, clock: {} },
      { ...base, onEvent: 3 },
      { ...base, config: { csrfSecret: "tiny-S3CR3T", allowedOrigins: [ORIGIN] } },
      null,
    ]) {
      const r = createIdentityHttp(bad as never);
      expect(r.ok).toBe(false);
      expect(JSON.stringify(r)).not.toContain("tiny-S3CR3T");
    }
  });
  it("secure=false ⇒ نامِ کوکیِ ساده", () => {
    const r = rig({ config: { secure: false, allowedOrigins: ["http://localhost:3000"] } });
    expect(r.http.cookieName).toBe("sid");
  });
});

describe("identity-http · دروازهٔ مشترکِ متدِ ناامن (Origin، Content-Type، بدنه)", () => {
  it("متدِ نادرست ⇒ ۴۰۵ با Allow و بی‌تماس با سرویس", async () => {
    const r = rig();
    for (const method of ["GET", "PUT", "post", "DELETE", "HEAD"]) {
      const res = await r.http.requestOtp(mkReq({ method, body: phoneBody }));
      expect(res.status, method).toBe(405);
      expect(res.headers["allow"]).toBe("POST");
      expect(errCode(res)).toBe("METHOD_NOT_ALLOWED");
    }
    expect(r.identity.requestOtp).not.toHaveBeenCalled();
  });

  it.each([
    ["بی‌Origin", { origin: null }],
    ["Originِ بیگانه", { origin: "https://evil.test" }],
    ["Origin=null", { origin: "null" }],
    ["http به‌جای https", { origin: "http://app.example.test" }],
    ["cross-site fetch", { fetchSite: "cross-site" }],
    ["same-site fetch", { fetchSite: "same-site" }],
    ["none fetch", { fetchSite: "none" }],
  ])("درخواستِ %s ⇒ ۴۰۳ ORIGIN_REJECTED پیش از هر تماس", async (_l, o) => {
    const r = rig();
    for (const fn of ["requestOtp", "verifyOtp", "logout", "logoutEverywhere"] as const) {
      const res = await r.http[fn](mkReq({ ...o, body: verifyBody, cookie: COOKIE, csrf: csrfOf() }));
      expect(res.status, fn).toBe(403);
      expect(errCode(res), fn).toBe("ORIGIN_REJECTED");
      expect(res.setCookie).toEqual([]);
    }
    for (const f of Object.values(r.identity)) expect(f).not.toHaveBeenCalled();
    expect(r.events.every((e) => e.type === "http.origin-rejected")).toBe(true);
  });

  it("Sec-Fetch-Site=same-origin با Origin مجاز پذیرفته می‌شود", async () => {
    const r = rig();
    expect((await r.http.requestOtp(mkReq({ body: phoneBody, fetchSite: "same-origin" }))).status).toBe(200);
  });

  it.each([null, "text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=a", "application/json-patch+json"])("Content-Type %j ⇒ ۴۱۵ و بی‌تماس با سرویس", async (ct) => {
    const r = rig();
    for (const fn of ["requestOtp", "verifyOtp"] as const) {
      const res = await r.http[fn](mkReq({ contentType: ct, body: verifyBody }));
      expect(res.status).toBe(415);
      expect(errCode(res)).toBe("UNSUPPORTED_MEDIA_TYPE");
    }
    expect(r.identity.requestOtp).not.toHaveBeenCalled();
    expect(r.identity.verifyOtp).not.toHaveBeenCalled();
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["رشته", "09121234567"],
    ["آرایه", [phoneBody]],
    ["شیءِ تهی", {}],
    ["phone عددی", { phone: 9121234567 }],
    ["phone تهی", { phone: "" }],
    ["phone طولانی", { phone: "9".repeat(65) }],
    ["کلیدِ اضافه", { phone: "09121234567", admin: true }],
    ["کلیدِ phone ارثی", Object.create({ phone: "09121234567" })],
    ["نمونهٔ کلاس", new (class { phone = "09121234567"; })()],
    ["phone آرایه", { phone: ["09121234567"] }],
    ["phone شیء", { phone: { toString: () => "09121234567" } }],
  ])("بدنهٔ نامعتبرِ requestOtp (%s) ⇒ ۴۰۰ INVALID_REQUEST", async (_l, body) => {
    const r = rig();
    const res = await r.http.requestOtp(mkReq({ body }));
    expect(res.status).toBe(400);
    expect(errCode(res)).toBe("INVALID_REQUEST");
    expect(r.identity.requestOtp).not.toHaveBeenCalled();
    expect(r.events).toEqual([{ type: "http.bad-request", reason: "body" }]);
  });

  it.each([
    ["بی‌code", { phone: "0912" }],
    ["بی‌phone", { code: "123456" }],
    ["code عددی", { phone: "0912", code: 123456 }],
    ["code طولانی", { phone: "0912", code: "1".repeat(17) }],
    ["code تهی", { phone: "0912", code: "" }],
    ["کلیدِ اضافه", { phone: "0912", code: "1", x: 1 }],
  ])("بدنهٔ نامعتبرِ verifyOtp (%s) ⇒ ۴۰۰", async (_l, body) => {
    const r = rig();
    expect((await r.http.verifyOtp(mkReq({ body }))).status).toBe(400);
    expect(r.identity.verifyOtp).not.toHaveBeenCalled();
  });

  it("ورودیِ بدشکلِ درخواست (بی‌headers یا get غیرتابع) ⇒ ۴۰۰ بی‌پرتاب", async () => {
    const r = rig();
    for (const bad of [null, undefined, {}, { method: "POST" }, { method: "POST", headers: {} }, { method: "POST", headers: { get: 1 } }, "x"]) {
      for (const fn of ["requestOtp", "verifyOtp", "session", "logout", "logoutEverywhere"] as const) {
        const res = await r.http[fn](bad as never);
        expect(res.status, fn).toBe(400);
      }
      const a = await r.http.authenticateRequest(bad as never);
      expect(a.ok).toBe(false);
    }
  });

  it("headers.get که می‌پرتابد ⇒ «سرایند نیست» ⇒ رد (نه استثنا)", async () => {
    const r = rig();
    const res = await r.http.requestOtp({ method: "POST", headers: { get: () => { throw new Error("SECRET-HEADER-LEAK"); } }, body: phoneBody });
    expect(res.status).toBe(403);
    expect(JSON.stringify(res)).not.toContain("SECRET-HEADER-LEAK");
  });

  it("سرایندِ غیررشته‌ای از get ⇒ «نیست»", async () => {
    const r = rig();
    const res = await r.http.requestOtp({ method: "POST", headers: { get: () => 5 as unknown as string }, body: phoneBody });
    expect(res.status).toBe(403);
  });
});

describe("identity-http · requestOtp", () => {
  it("موفق: ۲۰۰، بدونِ کوکی، شمارهٔ ورودی بازتاب نمی‌شود و سرایندهای امن", async () => {
    const r = rig();
    const res = await r.http.requestOtp(mkReq({ body: phoneBody }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, expiresAt: NOW + 120_000, resendAfterMs: 60_000 });
    expect(res.setCookie).toEqual([]);
    expect(res.headers).toMatchObject({ "cache-control": "no-store", "x-content-type-options": "nosniff", "content-type": "application/json; charset=utf-8" });
    expect(res.headers["vary"]).toContain("Cookie");
    expect(JSON.stringify(res)).not.toContain("0912");
    expect(r.identity.requestOtp).toHaveBeenCalledWith("09121234567");
  });

  it("پاسخ یخ‌زده است (بدنه، سرایند و فهرست کوکی)", async () => {
    const res = await rig().http.requestOtp(mkReq({ body: phoneBody }));
    expect(Object.isFrozen(res)).toBe(true);
    expect(Object.isFrozen(res.body)).toBe(true);
    expect(Object.isFrozen(res.headers)).toBe(true);
    expect(Object.isFrozen(res.setCookie)).toBe(true);
  });

  it("نگاشتِ کامل: هر کدِ identity ⇒ وضعیتِ جدول، با پیامِ ثابتِ سرویس", async () => {
    const codes = ["INVALID_PHONE", "INVALID_CODE", "CODE_EXPIRED", "TOO_MANY_ATTEMPTS", "RATE_LIMITED", "SMS_UNAVAILABLE", "UNAUTHENTICATED", "FORBIDDEN", "CONFLICT", "INTERNAL_ERROR"] as const;
    for (const code of codes) {
      const id = stubIdentity();
      id.requestOtp.mockResolvedValueOnce(err(code));
      const res = await rig({ identity: id }).http.requestOtp(mkReq({ body: phoneBody }));
      expect(res.status, code).toBe(STATUS_OF[code]);
      expect(res.body["ok"]).toBe(false);
      expect(res.body["error"]).toMatchObject({ code, message: `پیامِ ثابتِ ${code}`, retryable: false });
      expect(res.setCookie).toEqual([]);
    }
  });

  it("جدولِ وضعیت: ۴۰۰/۴۰۱/۴۰۳/۴۰۵/۴۰۹/۴۱۵/۴۲۹/۵۰۰/۵۰۳ مطابقِ تصمیمِ ثبت‌شده", () => {
    expect(STATUS_OF).toEqual({
      INVALID_CONFIG: 500, INVALID_PHONE: 400, INVALID_CODE: 401, CODE_EXPIRED: 401, TOO_MANY_ATTEMPTS: 429, RATE_LIMITED: 429, SMS_UNAVAILABLE: 503,
      UNAUTHENTICATED: 401, FORBIDDEN: 403, CONFLICT: 409, INTERNAL_ERROR: 500, INVALID_REQUEST: 400, METHOD_NOT_ALLOWED: 405,
      UNSUPPORTED_MEDIA_TYPE: 415, ORIGIN_REJECTED: 403, CSRF_REJECTED: 403,
    });
  });

  it("Retry-After: به ثانیه (رو به بالا)، حداقل ۱ و حداکثر ۸۶۴۰۰؛ remainingAttempts عبور می‌کند", async () => {
    const cases: [number, string][] = [[61_500, "62"], [1, "1"], [1000, "1"], [1001, "2"], [10 * DAY, "86400"]];
    for (const [ms, want] of cases) {
      const id = stubIdentity();
      id.requestOtp.mockResolvedValueOnce(err("RATE_LIMITED", { retryAfterMs: ms, retryable: true }));
      const res = await rig({ identity: id }).http.requestOtp(mkReq({ body: phoneBody }));
      expect(res.status).toBe(429);
      expect(res.headers["retry-after"], String(ms)).toBe(want);
      expect(res.body["error"]).toMatchObject({ retryAfterMs: ms, retryable: true });
    }
    const id = stubIdentity();
    id.verifyOtp.mockResolvedValueOnce(err("INVALID_CODE", { remainingAttempts: 2 }));
    const v = await rig({ identity: id }).http.verifyOtp(mkReq({ body: verifyBody }));
    expect(v.body["error"]).toMatchObject({ code: "INVALID_CODE", remainingAttempts: 2 });
    expect(v.headers["retry-after"]).toBeUndefined();
  });

  it.each([0, -5, 1.5, Number.NaN, "5", null])("retryAfterMs نامعتبر (%j) ⇒ سرایندِ Retry-After نیست", async (ms) => {
    const id = stubIdentity();
    id.requestOtp.mockResolvedValueOnce(err("RATE_LIMITED", { retryAfterMs: ms }));
    const res = await rig({ identity: id }).http.requestOtp(mkReq({ body: phoneBody }));
    expect(res.headers["retry-after"]).toBeUndefined();
    expect(res.body["error"]).not.toHaveProperty("retryAfterMs");
  });

  it("فیلدهای اضافهٔ خطای سرویس (issues و ...) بازتاب نمی‌شوند", async () => {
    const id = stubIdentity();
    id.requestOtp.mockResolvedValueOnce(err("INVALID_PHONE", { issues: ["SECRET-ISSUE"], stack: "SECRET-STACK", extra: 1 }));
    const res = await rig({ identity: id }).http.requestOtp(mkReq({ body: phoneBody }));
    expect(JSON.stringify(res)).not.toContain("SECRET");
    expect(Object.keys(res.body["error"] as object).sort()).toEqual(["code", "message", "retryable"]);
  });

  it.each([
    ["کدِ ناشناخته", { code: "WEIRD", message: "m", retryable: false }],
    ["INVALID_CONFIG", { code: "INVALID_CONFIG", message: "m", retryable: false }],
    ["بی‌پیام", { code: "INVALID_PHONE", retryable: false }],
    ["بی‌retryable", { code: "INVALID_PHONE", message: "m" }],
    ["null", null],
    ["رشته", "boom"],
    ["کدِ ارثی", Object.create({ code: "INVALID_PHONE", message: "m", retryable: false })],
    ["کدِ prototype", { code: "toString", message: "m", retryable: false }],
  ])("خطای بدشکلِ سرویس (%s) ⇒ ۵۰۰ ثابت", async (_l, error) => {
    const id = stubIdentity();
    id.requestOtp.mockResolvedValueOnce({ ok: false, error } as never);
    const res = await rig({ identity: id }).http.requestOtp(mkReq({ body: phoneBody }));
    expect(res.status).toBe(500);
    expect(errCode(res)).toBe("INTERNAL_ERROR");
  });

  it("پرتاب یا رد‌شدنِ سرویس ⇒ ۵۰۰ ثابت بی‌نشتِ متنِ استثنا", async () => {
    for (const bad of [() => { throw new Error("DB-PASSWORD-LEAK"); }, () => Promise.reject(new Error("DB-PASSWORD-LEAK"))]) {
      const id = stubIdentity();
      id.requestOtp.mockImplementation(bad as never);
      const res = await rig({ identity: id }).http.requestOtp(mkReq({ body: phoneBody }));
      expect(res.status).toBe(500);
      expect(JSON.stringify(res)).not.toContain("LEAK");
    }
  });
});

describe("identity-http · verifyOtp", () => {
  it("موفق: کوکیِ سخت‌شده، Max-Age از انقضای مطلق و نشانهٔ CSRF در بدنه (نه توکنِ نشست)", async () => {
    const r = rig();
    const res = await r.http.verifyOtp(mkReq({ body: verifyBody }));
    expect(res.status).toBe(200);
    expect(res.setCookie).toEqual([`__Host-sid=${TOKEN}; Max-Age=${14 * 86400}; Path=/; HttpOnly; Secure; SameSite=Lax`]);
    expect(res.body).toEqual({ ok: true, userId: "u_1", isNewUser: false, expiresAt: NOW + 14 * DAY, csrfToken: csrfOf() });
    expect(JSON.stringify(res.body)).not.toContain(TOKEN);
    expect(Object.values(res.headers).join("|")).not.toContain(TOKEN);
    expect(r.identity.verifyOtp).toHaveBeenCalledWith("09121234567", "123456");
  });

  it("Max-Age با ساعتِ تزریقی محاسبه و به پایین گرد می‌شود", async () => {
    const id = stubIdentity();
    id.verifyOtp.mockResolvedValue(ok({ token: TOKEN, userId: "u_1", isNewUser: true, expiresAt: NOW + 90_999 }));
    const res = await rig({ identity: id }).http.verifyOtp(mkReq({ body: verifyBody }));
    expect(res.setCookie[0]).toContain("Max-Age=90;");
    expect(res.body["isNewUser"]).toBe(true);
  });

  it("Max-Age به سقفِ ۳۱ روز کاهش می‌یابد", async () => {
    const id = stubIdentity();
    id.verifyOtp.mockResolvedValue(ok({ token: TOKEN, userId: "u_1", isNewUser: false, expiresAt: NOW + 400 * DAY }));
    const res = await rig({ identity: id }).http.verifyOtp(mkReq({ body: verifyBody }));
    expect(res.setCookie[0]).toContain(`Max-Age=${31 * 86400};`);
  });

  it.each([
    ["انقضا در گذشته", { expiresAt: NOW - 1 }],
    ["انقضا همین‌الان", { expiresAt: NOW }],
    ["کمتر از ۱ ثانیه", { expiresAt: NOW + 999 }],
    ["انقضای NaN", { expiresAt: Number.NaN }],
    ["توکنِ بدشکل", { token: "bad token;" }],
    ["توکنِ غیررشته", { token: 5 }],
  ])("%s ⇒ ۵۰۰ و هیچ کوکی‌ای نمی‌نشیند", async (_l, patch) => {
    const id = stubIdentity();
    id.verifyOtp.mockResolvedValue(ok({ token: TOKEN, userId: "u_1", isNewUser: false, expiresAt: NOW + DAY, ...patch }) as never);
    const res = await rig({ identity: id }).http.verifyOtp(mkReq({ body: verifyBody }));
    expect(res.status).toBe(500);
    expect(res.setCookie).toEqual([]);
    expect(JSON.stringify(res)).not.toContain("bad token");
  });

  it("ساعتِ خراب (پرتاب) ⇒ ۵۰۰ بی‌کوکی", async () => {
    const id = stubIdentity();
    const made = createIdentityHttp({ config: { csrfSecret: CSRF_SECRET, allowedOrigins: [ORIGIN] }, identity: id, crypto: nodeCrypto, clock: { now: () => { throw new Error("clock"); } } });
    if (!made.ok) throw new Error("rig");
    const res = await made.value.verifyOtp(mkReq({ body: verifyBody }));
    expect(res.status).toBe(500);
    expect(res.setCookie).toEqual([]);
  });

  it("رمزنگاریِ CSRF خراب ⇒ ۵۰۰ بی‌کوکی", async () => {
    const made = createIdentityHttp({
      config: { csrfSecret: CSRF_SECRET, allowedOrigins: [ORIGIN] },
      identity: stubIdentity(),
      crypto: { ...nodeCrypto, hmacSha256Hex: () => { throw new Error("x"); } },
      clock: { now: () => NOW },
    });
    if (!made.ok) throw new Error("rig");
    const res = await made.value.verifyOtp(mkReq({ body: verifyBody }));
    expect(res.status).toBe(500);
    expect(res.setCookie).toEqual([]);
  });

  it("شکستِ ورود ⇒ هیچ Set-Cookie ای (نه ساخت و نه پاک‌کردنِ کوکیِ موجود)", async () => {
    for (const code of ["INVALID_CODE", "CODE_EXPIRED", "TOO_MANY_ATTEMPTS", "CONFLICT", "INVALID_PHONE"]) {
      const id = stubIdentity();
      id.verifyOtp.mockResolvedValueOnce(err(code));
      const res = await rig({ identity: id }).http.verifyOtp(mkReq({ body: verifyBody, cookie: COOKIE }));
      expect(res.status).toBe(STATUS_OF[code as keyof typeof STATUS_OF]);
      expect(res.setCookie, code).toEqual([]);
    }
  });

  it("چرخشِ نشست: نشستِ پیشینِ همین مرورگر پس از ورودِ موفق ابطال می‌شود", async () => {
    const id = stubIdentity();
    const r = rig({ identity: id });
    const res = await r.http.verifyOtp(mkReq({ body: verifyBody, cookie: cookieOf(TOKEN_2) }));
    expect(res.status).toBe(200);
    expect(id.logout).toHaveBeenCalledTimes(1);
    expect(id.logout).toHaveBeenCalledWith(TOKEN_2);
    expect(r.events).toEqual([{ type: "http.login-rotated" }]);
  });

  it.each([
    ["همان توکن", cookieOf(TOKEN)],
    ["کوکیِ بدشکل", "__Host-sid=garbage"],
    ["کوکیِ تکراری", `${cookieOf(TOKEN_2)}; ${cookieOf(TOKEN)}`],
    ["بی‌کوکی", null],
  ])("بدونِ چرخش (%s): logout صدا زده نمی‌شود", async (_l, cookie) => {
    const id = stubIdentity();
    await rig({ identity: id }).http.verifyOtp(mkReq({ body: verifyBody, cookie }));
    expect(id.logout).not.toHaveBeenCalled();
  });

  it("ناکامیِ ابطالِ نشستِ قدیمی ورودِ تازه را نمی‌شکند و چیزی نشت نمی‌کند", async () => {
    const id = stubIdentity();
    id.logout.mockRejectedValue(new Error("LEAK-OLD"));
    const res = await rig({ identity: id }).http.verifyOtp(mkReq({ body: verifyBody, cookie: cookieOf(TOKEN_2) }));
    expect(res.status).toBe(200);
    expect(res.setCookie).toHaveLength(1);
    expect(JSON.stringify(res)).not.toContain("LEAK");
  });

  it("حالتِ توسعه (secure=false, Strict): sid بی‌Secure", async () => {
    const r = rig({ config: { secure: false, sameSite: "Strict", allowedOrigins: ["http://localhost:3000"] } });
    const res = await r.http.verifyOtp(mkReq({ origin: "http://localhost:3000", body: verifyBody }));
    expect(res.setCookie[0]).toBe(`sid=${TOKEN}; Max-Age=${14 * 86400}; Path=/; HttpOnly; SameSite=Strict`);
  });
});

describe("identity-http · session", () => {
  it("بی‌کوکی ⇒ ۴۰۱ و بدونِ تماس با سرویس و بدونِ Set-Cookie", async () => {
    const r = rig();
    const res = await r.http.session(mkReq({ method: "GET", origin: null, contentType: null }));
    expect(res.status).toBe(401);
    expect(errCode(res)).toBe("UNAUTHENTICATED");
    expect(res.setCookie).toEqual([]);
    expect(r.identity.authenticate).not.toHaveBeenCalled();
  });

  it.each([
    ["بدشکل", "__Host-sid=nope", "malformed"],
    ["تکراری", `${cookieOf(TOKEN)}; ${cookieOf(TOKEN_2)}`, "duplicate"],
    ["خیلی بلند", `${cookieOf(TOKEN)}; x=${"y".repeat(9000)}`, "too-long"],
  ])("کوکیِ %s ⇒ ۴۰۱ + پاک‌کردنِ کوکی + رویدادِ بسته و بی‌تماس با ذخیره", async (_l, cookie, reason) => {
    const r = rig();
    const res = await r.http.session(mkReq({ method: "GET", cookie }));
    expect(res.status).toBe(401);
    expect(res.setCookie).toEqual([CLEAR]);
    expect(r.identity.authenticate).not.toHaveBeenCalled();
    expect(r.events).toEqual([{ type: "http.cookie-invalid", reason }]);
  });

  it("نشستِ معتبر ⇒ ۲۰۰ با userId، principal و نشانهٔ CSRFِ همان نشست", async () => {
    const id = stubIdentity();
    id.authenticate.mockResolvedValue(ok({ userId: "u_9", principal: { userId: "u_9", tenantId: "t_1", role: "owner" } }) as never);
    const r = rig({ identity: id });
    const res = await r.http.session(mkReq({ method: "GET", cookie: COOKIE }), { tenantId: "t_1" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, userId: "u_9", principal: { userId: "u_9", tenantId: "t_1", role: "owner" }, csrfToken: csrfOf() });
    expect(id.authenticate).toHaveBeenCalledWith(TOKEN, { tenantId: "t_1" });
    expect(JSON.stringify(res)).not.toContain(TOKEN);
    expect(res.setCookie).toEqual([]);
  });

  it("بی‌tenantId ⇒ authenticate بی‌گزینه صدا می‌شود", async () => {
    const r = rig();
    await r.http.session(mkReq({ method: "GET", cookie: COOKIE }));
    expect(r.identity.authenticate).toHaveBeenCalledWith(TOKEN, undefined);
  });

  it("نشانهٔ CSRF برای دو نشستِ مختلف فرق دارد", async () => {
    const a = await rig().http.session(mkReq({ method: "GET", cookie: cookieOf(TOKEN) }));
    const b = await rig().http.session(mkReq({ method: "GET", cookie: cookieOf(TOKEN_2) }));
    expect(a.body["csrfToken"]).not.toBe(b.body["csrfToken"]);
  });

  it("UNAUTHENTICATED ⇒ ۴۰۱ + پاک‌کردن؛ FORBIDDEN ⇒ ۴۰۳ بی‌پاک‌کردن؛ INTERNAL_ERROR ⇒ ۵۰۰ بی‌پاک‌کردن", async () => {
    const cases: [string, number, readonly string[]][] = [["UNAUTHENTICATED", 401, [CLEAR]], ["FORBIDDEN", 403, []], ["INTERNAL_ERROR", 500, []]];
    for (const [code, status, cookies] of cases) {
      const id = stubIdentity();
      id.authenticate.mockResolvedValue(err(code));
      const res = await rig({ identity: id }).http.session(mkReq({ method: "GET", cookie: COOKIE }));
      expect(res.status, code).toBe(status);
      expect(res.setCookie, code).toEqual(cookies);
    }
  });

  it("session برای GET است: POST ⇒ ۴۰۵؛ GET بی‌Origin مجاز؛ GET با Originِ بیگانه هم مجاز (امن) اما بی‌اثر", async () => {
    const r = rig();
    expect((await r.http.session(mkReq({ method: "POST", cookie: COOKIE }))).status).toBe(405);
    expect((await r.http.session(mkReq({ method: "GET", origin: null, cookie: COOKIE }))).status).toBe(200);
    expect((await r.http.session(mkReq({ method: "GET", origin: "https://evil.test", cookie: COOKIE }))).status).toBe(200);
  });

  it("پرتاب/ردِ authenticate ⇒ ۵۰۰ بی‌نشت و کوکی دست‌نخورده", async () => {
    const id = stubIdentity();
    id.authenticate.mockRejectedValue(new Error("LEAK"));
    const res = await rig({ identity: id }).http.session(mkReq({ method: "GET", cookie: COOKIE }));
    expect(res.status).toBe(500);
    expect(res.setCookie).toEqual([]);
    expect(JSON.stringify(res)).not.toContain("LEAK");
  });
});

describe("identity-http · logout", () => {
  it("بی‌کوکی ⇒ ۲۰۰ ایدمپوتنت + پاک‌کردن، بی‌تماس با سرویس (Origin همچنان لازم)", async () => {
    const r = rig();
    const res = await r.http.logout(mkReq({ contentType: null }));
    expect(res.status).toBe(200);
    expect(res.setCookie).toEqual([CLEAR]);
    expect(r.identity.logout).not.toHaveBeenCalled();
    expect((await r.http.logout(mkReq({ origin: null }))).status).toBe(403);
  });

  it("کوکیِ بدشکل/تکراری ⇒ ۲۰۰ و پاک‌کردن", async () => {
    const r = rig();
    for (const cookie of ["__Host-sid=bad", `${cookieOf(TOKEN)}; ${cookieOf(TOKEN)}`]) {
      const res = await r.http.logout(mkReq({ cookie }));
      expect(res.status).toBe(200);
      expect(res.setCookie).toEqual([CLEAR]);
    }
    expect(r.identity.logout).not.toHaveBeenCalled();
  });

  it.each([
    ["بی‌نشانه", null],
    ["نشانهٔ نشستِ دیگر", csrfOf(TOKEN_2)],
    ["نشانهٔ بدشکل", "abc"],
    ["نشانهٔ خالی", ""],
  ])("کوکیِ معتبر + CSRFِ %s ⇒ ۴۰۳ و ابطال انجام نمی‌شود", async (_l, csrf) => {
    const r = rig();
    const res = await r.http.logout(mkReq({ cookie: COOKIE, csrf }));
    expect(res.status).toBe(403);
    expect(errCode(res)).toBe("CSRF_REJECTED");
    expect(res.setCookie).toEqual([]);
    expect(r.identity.logout).not.toHaveBeenCalled();
    expect(r.events).toEqual([{ type: "http.csrf-rejected" }]);
  });

  it("CSRF درست ⇒ ابطال با توکنِ کوکی و پاک‌کردنِ کوکی", async () => {
    const r = rig();
    const res = await r.http.logout(mkReq({ cookie: COOKIE, csrf: csrfOf() }));
    expect(res).toMatchObject({ status: 200, body: { ok: true }, setCookie: [CLEAR] });
    expect(r.identity.logout).toHaveBeenCalledWith(TOKEN);
  });

  it("نشستِ ازپیش‌مرده (UNAUTHENTICATED) ⇒ ۲۰۰ و پاک‌کردن؛ خطای داخلی ⇒ ۵۰۰ و کوکی می‌ماند", async () => {
    const dead = stubIdentity();
    dead.logout.mockResolvedValue(err("UNAUTHENTICATED"));
    const a = await rig({ identity: dead }).http.logout(mkReq({ cookie: COOKIE, csrf: csrfOf() }));
    expect(a).toMatchObject({ status: 200, setCookie: [CLEAR] });

    const broken = stubIdentity();
    broken.logout.mockResolvedValue(err("INTERNAL_ERROR", { retryable: true }));
    const b = await rig({ identity: broken }).http.logout(mkReq({ cookie: COOKIE, csrf: csrfOf() }));
    expect(b.status).toBe(500);
    expect(b.setCookie).toEqual([]);
    expect(b.body["error"]).toMatchObject({ retryable: true });
  });

  it("GET ⇒ ۴۰۵ (خروج با لینک ممکن نیست)", async () => {
    const r = rig();
    expect((await r.http.logout(mkReq({ method: "GET", cookie: COOKIE, csrf: csrfOf() }))).status).toBe(405);
    expect(r.identity.logout).not.toHaveBeenCalled();
  });
});

describe("identity-http · logoutEverywhere", () => {
  it("CSRF و نشستِ معتبر ⇒ شمارِ ابطال‌شده و پاک‌کردنِ کوکی؛ شناسه از authenticate می‌آید نه از بدنه", async () => {
    const id = stubIdentity();
    id.authenticate.mockResolvedValue(ok({ userId: "u_7", principal: null }) as never);
    id.logoutEverywhere.mockResolvedValue(ok(4));
    const res = await rig({ identity: id }).http.logoutEverywhere(mkReq({ cookie: COOKIE, csrf: csrfOf(), body: { userId: "u_attacker" } }));
    expect(res).toMatchObject({ status: 200, body: { ok: true, revoked: 4 }, setCookie: [CLEAR] });
    expect(id.logoutEverywhere).toHaveBeenCalledWith("u_7");
  });

  it("بی‌CSRF ⇒ ۴۰۳ بی‌هیچ تماسی؛ بی‌کوکی ⇒ ۴۰۱؛ نشستِ مرده ⇒ ۴۰۱ + پاک‌کردن", async () => {
    const r = rig();
    expect((await r.http.logoutEverywhere(mkReq({ cookie: COOKIE }))).status).toBe(403);
    expect(r.identity.authenticate).not.toHaveBeenCalled();
    expect((await r.http.logoutEverywhere(mkReq())).status).toBe(401);
    const id = stubIdentity();
    id.authenticate.mockResolvedValue(err("UNAUTHENTICATED"));
    const dead = await rig({ identity: id }).http.logoutEverywhere(mkReq({ cookie: COOKIE, csrf: csrfOf() }));
    expect(dead).toMatchObject({ status: 401, setCookie: [CLEAR] });
    expect(id.logoutEverywhere).not.toHaveBeenCalled();
  });

  it("خطای سرویسِ ابطال ⇒ نگاشت و کوکی می‌ماند", async () => {
    const id = stubIdentity();
    id.logoutEverywhere.mockResolvedValue(err("INTERNAL_ERROR", { retryable: true }));
    const res = await rig({ identity: id }).http.logoutEverywhere(mkReq({ cookie: COOKIE, csrf: csrfOf() }));
    expect(res.status).toBe(500);
    expect(res.setCookie).toEqual([]);
  });
});

describe("identity-http · authenticateRequest (برای بقیهٔ API)", () => {
  it("GET: فقط کوکی لازم است", async () => {
    const r = rig();
    const a = await r.http.authenticateRequest(mkReq({ method: "GET", origin: null, contentType: null, cookie: COOKIE }));
    expect(a).toEqual({ ok: true, userId: "u_1", principal: null });
  });

  it("HEAD هم امن است", async () => {
    const a = await rig().http.authenticateRequest(mkReq({ method: "HEAD", origin: null, cookie: COOKIE }));
    expect(a.ok).toBe(true);
  });

  it.each(["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "get", "PROPFIND"])("%s: بی‌Origin ⇒ ORIGIN_REJECTED؛ با Origin و بی‌CSRF ⇒ CSRF_REJECTED؛ با هر دو ⇒ ok", async (method) => {
    const r = rig();
    const noOrigin = await r.http.authenticateRequest(mkReq({ method, origin: null, cookie: COOKIE, csrf: csrfOf() }));
    expect(noOrigin.ok).toBe(false);
    if (!noOrigin.ok) expect(errCode(noOrigin.response)).toBe("ORIGIN_REJECTED");
    const noCsrf = await r.http.authenticateRequest(mkReq({ method, cookie: COOKIE }));
    expect(noCsrf.ok).toBe(false);
    if (!noCsrf.ok) expect(errCode(noCsrf.response)).toBe("CSRF_REJECTED");
    expect(r.identity.authenticate).not.toHaveBeenCalled();
    const good = await r.http.authenticateRequest(mkReq({ method, cookie: COOKIE, csrf: csrfOf() }));
    expect(good).toMatchObject({ ok: true, userId: "u_1" });
  });

  it("بی‌کوکی ⇒ UNAUTHENTICATED؛ نشستِ مرده ⇒ پاسخِ حاویِ پاک‌کردنِ کوکی", async () => {
    const r = rig();
    const none = await r.http.authenticateRequest(mkReq({ method: "GET" }));
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.response.status).toBe(401);
    const id = stubIdentity();
    id.authenticate.mockResolvedValue(err("UNAUTHENTICATED"));
    const dead = await rig({ identity: id }).http.authenticateRequest(mkReq({ method: "GET", cookie: COOKIE }));
    expect(dead.ok).toBe(false);
    if (!dead.ok) expect(dead.response.setCookie).toEqual([CLEAR]);
  });

  it("tenantId به سرویس می‌رسد و FORBIDDEN منتقل می‌شود", async () => {
    const id = stubIdentity();
    id.authenticate.mockResolvedValue(err("FORBIDDEN"));
    const a = await rig({ identity: id }).http.authenticateRequest(mkReq({ method: "GET", cookie: COOKIE }), { tenantId: "t_other" });
    expect(id.authenticate).toHaveBeenCalledWith(TOKEN, { tenantId: "t_other" });
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.response.status).toBe(403);
  });

  it("principal از سرویس بدونِ تغییر برمی‌گردد", async () => {
    const id = stubIdentity();
    const principal = { userId: "u_1", tenantId: "t_1", role: "member" };
    id.authenticate.mockResolvedValue(ok({ userId: "u_1", principal }) as never);
    const a = await rig({ identity: id }).http.authenticateRequest(mkReq({ method: "GET", cookie: COOKIE }), { tenantId: "t_1" });
    expect(a).toEqual({ ok: true, userId: "u_1", principal });
  });

  it("پرتابِ سرویس ⇒ ok:false با ۵۰۰ (نه استثنا)", async () => {
    const id = stubIdentity();
    id.authenticate.mockImplementation(() => { throw new Error("LEAK"); });
    const a = await rig({ identity: id }).http.authenticateRequest(mkReq({ method: "GET", cookie: COOKIE }));
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.response.status).toBe(500);
  });
});

describe("identity-http · رویدادها", () => {
  it("رویدادها بسته‌اند و توکن/مبدأ/کوکی/شماره نمی‌برند", async () => {
    const r = rig();
    await r.http.requestOtp(mkReq({ origin: "https://evil.test", body: phoneBody }));
    await r.http.requestOtp(mkReq({ body: { phone: "09121234567", x: 1 } }));
    await r.http.logout(mkReq({ cookie: COOKIE }));
    await r.http.session(mkReq({ method: "GET", cookie: `${COOKIE}; ${COOKIE}` }));
    expect(r.events.map((e) => e.type)).toEqual(["http.origin-rejected", "http.bad-request", "http.csrf-rejected", "http.cookie-invalid"]);
    const blob = JSON.stringify(r.events);
    for (const s of [TOKEN, "evil.test", "09121234567", "__Host-sid"]) expect(blob).not.toContain(s);
  });

  it("ناظرِ پرتاب‌کننده پاسخ را نمی‌شکند", async () => {
    const made = createIdentityHttp({
      config: { csrfSecret: CSRF_SECRET, allowedOrigins: [ORIGIN] },
      identity: stubIdentity(),
      crypto: nodeCrypto,
      clock: { now: () => NOW },
      onEvent: vi.fn(() => { throw new Error("observer"); }),
    });
    if (!made.ok) throw new Error("rig");
    const res = await made.value.requestOtp(mkReq({ origin: null, body: phoneBody }));
    expect(res.status).toBe(403);
  });
});
