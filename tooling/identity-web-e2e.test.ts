/**
 * identity-web × identity-http × identity (سرویسِ واقعی + ذخیرهٔ درون‌حافظه‌ای؛ ADR-0097): مرورگرِ شبیه‌سازی‌شده با
 * `Request`/`Response`ِ واقعیِ Node (undici). ماژول‌ها یکدیگر را عمیق import نمی‌کنند؛ این‌جا مجازِ تست است.
 */
import { describe, expect, expectTypeOf, it } from "vitest";
import { createIdentityHttp, CSRF_HEADER } from "../src/modules/identity-http";
import { ownError } from "../src/modules/identity-http/response";
import { createIdentityWeb } from "../src/modules/identity-web";
import { countingStream, enc } from "../src/modules/identity-web/test-kit";
import type { WebEvent } from "../src/modules/identity-web";
import { makeHarness, MIN, PHONE } from "../src/modules/identity/test-kit";

const ORIGIN = "https://app.example.test";
const BASE = "https://app.example.test";
const CSRF_SECRET = "web-e2e-only-secret-0123456789abcdef-0123456789";

type Jar = { cookie: string | null };

function setup(over: { maxBodyBytes?: number } = {}) {
  const h = makeHarness();
  const core = createIdentityHttp({ config: { csrfSecret: CSRF_SECRET, allowedOrigins: [ORIGIN] }, identity: h.service, crypto: h.crypto, clock: h.clock });
  if (!core.ok) throw new Error(core.issues.join("|"));
  const events: WebEvent[] = [];
  const web = createIdentityWeb({ http: core.value, tenantOf: (r) => new URL(r.url).searchParams.get("tenant") ?? undefined, onEvent: (e) => events.push(e), ...over });
  if (!web.ok) throw new Error(web.issues.join("|"));

  const headers = (jar: Jar, o: { origin?: string | null; csrf?: string | null; json?: boolean } = {}): Record<string, string> => {
    const m: Record<string, string> = {};
    const origin = o.origin === undefined ? ORIGIN : o.origin;
    if (origin !== null) m["origin"] = origin;
    if (o.json !== false) m["content-type"] = "application/json";
    if (jar.cookie !== null) m["cookie"] = jar.cookie;
    if (o.csrf) m[CSRF_HEADER] = o.csrf;
    return m;
  };
  const post = (path: string, jar: Jar, body: unknown, o: Parameters<typeof headers>[1] = {}): Request =>
    new Request(`${BASE}${path}`, { method: "POST", headers: headers(jar, o), body: typeof body === "string" ? body : JSON.stringify(body) });
  const getReq = (path: string, jar: Jar): Request => new Request(`${BASE}${path}`, { method: "GET", headers: headers(jar, { json: false }) });
  /** مرورگرِ ساده: هر Set-Cookie جدا خوانده می‌شود؛ Max-Age=0 ⇒ حذف. */
  const apply = (jar: Jar, res: Response): Response => {
    for (const sc of res.headers.getSetCookie()) {
      const [pair, ...attrs] = sc.split("; ") as [string, ...string[]];
      jar.cookie = attrs.includes("Max-Age=0") ? null : pair;
    }
    return res;
  };
  return { h, web: web.value, events, post, getReq, apply };
}

async function login(s: ReturnType<typeof setup>, jar: Jar, phone = PHONE): Promise<Response> {
  const a = s.apply(jar, await s.web.requestOtp(s.post("/api/auth/otp", jar, { phone })));
  if (a.status !== 200) throw new Error(`request ${a.status}`);
  s.h.clock.advance(MIN + 1);
  return s.apply(jar, await s.web.verifyOtp(s.post("/api/auth/verify", jar, { phone, code: s.h.sms.lastCode })));
}

describe("identity-web × identity · سناریوی کامل با Request/Response واقعی", () => {
  it("ورود ← نشست ← API امن ← خروج ← نشستِ ابطال‌شده", async () => {
    const s = setup();
    const jar: Jar = { cookie: null };
    expect((await s.web.session(s.getReq("/api/auth/session", jar))).status).toBe(401);

    const v = await login(s, jar);
    expect(v.status).toBe(200);
    const sc = v.headers.getSetCookie();
    expect(sc).toHaveLength(1);
    expect(sc[0]).toMatch(/^__Host-sid=[A-Za-z0-9_-]{43}; Max-Age=\d+; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
    const vb = (await v.json()) as { csrfToken: string; userId: string };
    expect(JSON.stringify(vb)).not.toContain(sc[0]?.split("=")[1]?.split(";")[0] ?? "NO");

    const me = await s.web.session(s.getReq("/api/auth/session", jar));
    expect(me.status).toBe(200);
    const mb = (await me.json()) as { userId: string; csrfToken: string };
    expect(mb.userId).toBe(vb.userId);
    expect(mb.csrfToken).toBe(vb.csrfToken);

    expect((await s.web.authenticate(s.getReq("/api/x", jar))).ok).toBe(true);
    const noCsrf = await s.web.authenticate(s.post("/api/x", jar, {}));
    expect(noCsrf.ok).toBe(false);
    if (!noCsrf.ok) expect(noCsrf.response.status).toBe(403);
    expect(await s.web.authenticate(s.post("/api/x", jar, {}, { csrf: mb.csrfToken }))).toMatchObject({ ok: true, userId: vb.userId });

    const bye = s.apply(jar, await s.web.logout(s.post("/api/auth/logout", jar, {}, { csrf: mb.csrfToken })));
    expect(bye.status).toBe(200);
    expect(jar.cookie).toBeNull();
    // کوکیِ قدیمی را مهاجم نگه داشته؛ نشستِ سمتِ سرور ابطال شده است.
    const stolen: Jar = { cookie: sc[0]?.split("; ")[0] ?? null };
    const dead = await s.web.session(s.getReq("/api/auth/session", stolen));
    expect(dead.status).toBe(401);
    expect(dead.headers.getSetCookie()[0]).toMatch(/Max-Age=0/);
  });

  it("logoutEverywhere همهٔ نشست‌ها را می‌بندد و کوکی را پاک می‌کند", async () => {
    const s = setup();
    const a: Jar = { cookie: null };
    const b: Jar = { cookie: null };
    const va = await login(s, a);
    await login(s, b, PHONE); // ورودِ دومِ همان کاربر (نشستِ دوم)
    const csrf = ((await va.json()) as { csrfToken: string }).csrfToken;
    const r = s.apply(a, await s.web.logoutEverywhere(s.post("/api/auth/logout-all", a, {}, { csrf })));
    expect(r.status).toBe(200);
    expect(a.cookie).toBeNull();
    expect((await s.web.session(s.getReq("/api/auth/session", b))).status).toBe(401);
  });

  it("چرخشِ نشست: ورودِ دوباره با کوکیِ قدیمی نشستِ قبلی را ابطال می‌کند", async () => {
    const s = setup();
    const jar: Jar = { cookie: null };
    await login(s, jar);
    const old = jar.cookie;
    s.h.clock.advance(MIN + 1);
    await login(s, jar);
    expect(jar.cookie).not.toBe(old);
    expect((await s.web.session(s.getReq("/api/auth/session", { cookie: old }))).status).toBe(401);
  });

  it("مستأجر از tenantOf: عضو ⇒ ۲۰۰ و غیرعضو ⇒ ۴۰۳", async () => {
    const s = setup();
    const jar: Jar = { cookie: null };
    const v = (await (await login(s, jar)).json()) as { userId: string };
    s.h.store.seedMembership({ userId: v.userId, tenantId: "t_1", role: "owner", active: true });
    expect((await s.web.session(s.getReq("/api/auth/session?tenant=t_1", jar))).status).toBe(200);
    expect((await s.web.session(s.getReq("/api/auth/session?tenant=t_2", jar))).status).toBe(403);
    const a = await s.web.authenticate(s.getReq("/api/x?tenant=t_2", jar));
    expect(a.ok).toBe(false);
    expect(jar.cookie).not.toBeNull(); // ۴۰۳ کوکی را نگه می‌دارد
  });

  it("کوکیِ دوتایی/بدشکل ⇒ ۴۰۱ و پاک‌کردنِ کوکی", async () => {
    const s = setup();
    for (const cookie of [`__Host-sid=${"A".repeat(43)}; __Host-sid=${"B".repeat(43)}`, "__Host-sid=short"]) {
      const res = await s.web.session(s.getReq("/api/auth/session", { cookie }));
      expect(res.status).toBe(401);
      expect(res.headers.getSetCookie()[0]).toMatch(/^__Host-sid=; Max-Age=0/);
    }
  });
});

describe("identity-web × identity · ردهای پیش از هزینه", () => {
  it("بدنهٔ بزرگ ⇒ ۴۱۳ و هیچ پیامکی نمی‌رود", async () => {
    const s = setup({ maxBodyBytes: 256 });
    const jar: Jar = { cookie: null };
    const res = await s.web.requestOtp(s.post("/api/auth/otp", jar, JSON.stringify({ phone: PHONE, pad: "x".repeat(5000) })));
    expect(res.status).toBe(413);
    expect(s.h.sms.sent).toHaveLength(0);
    expect(s.events).toEqual([{ type: "web.body-too-large" }]);
  });

  it("Origin بیگانه ⇒ ۴۰۳ بی‌پیامک؛ بی‌Origin ⇒ ۴۰۳ و جریانِ بدنه لمس نمی‌شود", async () => {
    const s = setup();
    const jar: Jar = { cookie: null };
    expect((await s.web.requestOtp(s.post("/api/auth/otp", jar, { phone: PHONE }, { origin: "https://evil.example.test" }))).status).toBe(403);
    const cs = countingStream([enc(JSON.stringify({ phone: PHONE }))]);
    const req = new Request(`${BASE}/api/auth/otp`, { method: "POST", headers: headers0(), body: cs.stream, duplex: "half" } as RequestInit);
    expect((await s.web.requestOtp(req)).status).toBe(403);
    expect(cs.reads()).toBe(0);
    expect(s.h.sms.sent).toHaveLength(0);
  });

  it("Content-Type غیر JSON ⇒ ۴۱۵؛ بدنهٔ بدشکل/اضافه‌کلید ⇒ ۴۰۰ (همه بی‌پیامک)", async () => {
    const s = setup();
    const jar: Jar = { cookie: null };
    const form = new Request(`${BASE}/api/auth/otp`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" }, body: `phone=${PHONE}` });
    expect((await s.web.requestOtp(form)).status).toBe(415);
    for (const body of ["{", "", "[]", "null", JSON.stringify({ phone: PHONE, extra: 1 }), JSON.stringify({ phone: 5 }), '{"__proto__":{"phone":"1"},"phone":"1"}']) {
      const r = await s.web.requestOtp(s.post("/api/auth/otp", jar, body));
      expect(r.status, body).toBe(400);
    }
    expect(s.h.sms.sent).toHaveLength(0);
  });

  it("متدِ نادرست ⇒ ۴۰۵ با allow؛ HEAD/PUT/DELETE هم", async () => {
    const s = setup();
    for (const [name, method] of [["requestOtp", "PUT"], ["verifyOtp", "DELETE"], ["session", "POST"], ["session", "HEAD"], ["logout", "GET"]] as const) {
      const req = new Request(`${BASE}/x`, { method, headers: { origin: ORIGIN, "content-type": "application/json" } });
      const res = await s.web[name](req);
      expect(res.status, `${name} ${method}`).toBe(405);
      expect(res.headers.get("allow")).toMatch(/^(GET|POST)$/);
    }
  });

  it("تبِ محدودیتِ نرخ: Retry-After از هسته می‌رسد", async () => {
    const s = setup();
    const jar: Jar = { cookie: null };
    expect((await s.web.requestOtp(s.post("/api/auth/otp", jar, { phone: PHONE }))).status).toBe(200);
    const again = await s.web.requestOtp(s.post("/api/auth/otp", jar, { phone: PHONE }));
    expect(again.status).toBe(429);
    expect(Number(again.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
  });

  it("کدِ اشتباه ⇒ ۴۰۱ بی‌کوکی و بی‌نشتِ شماره/کد", async () => {
    const s = setup();
    const jar: Jar = { cookie: null };
    await s.web.requestOtp(s.post("/api/auth/otp", jar, { phone: PHONE }));
    s.h.clock.advance(MIN + 1);
    const bad = await s.web.verifyOtp(s.post("/api/auth/verify", jar, { phone: PHONE, code: "000000" }));
    expect(bad.status).toBe(401);
    expect(bad.headers.getSetCookie()).toEqual([]);
    const text = await bad.text();
    expect(text).not.toContain(PHONE);
    expect(text).not.toContain(s.h.sms.lastCode);
  });
});

describe("identity-web × identity-http · قفلِ هم‌خوانی", () => {
  it("پورتِ ساختاری با هستهٔ واقعی سازگار است و نوعِ principal حفظ می‌شود (قفلِ زمانِ کامپایل با tsc)", async () => {
    const h = makeHarness();
    const core = createIdentityHttp({ config: { csrfSecret: CSRF_SECRET, allowedOrigins: [ORIGIN] }, identity: h.service, crypto: h.crypto, clock: h.clock });
    if (!core.ok) throw new Error("core");
    const web = createIdentityWeb({ http: core.value });
    if (!web.ok) throw new Error("web");
    const a = await web.value.authenticate(new Request(`${BASE}/x`));
    if (a.ok) {
      expectTypeOf(a.principal).toEqualTypeOf<Awaited<ReturnType<typeof core.value.authenticateRequest>> extends infer R ? (R extends { ok: true; principal: infer Q } ? Q : never) : never>();
      expectTypeOf(a.userId).toBeString();
    }
    expect(a.ok).toBe(false); // کوکی نیست
    expect(core.value.cookieName).toBe("__Host-sid");
  });

  it("سرایندهای پاسخ‌های خطای آداپتور با پاسخ‌های خطای هسته یکی است (کش/نوع/نشتِ نوع)", async () => {
    const { webError } = await import("../src/modules/identity-web/response");
    const core = ownError("INVALID_REQUEST").headers;
    for (const kind of ["INTERNAL_ERROR", "INVALID_REQUEST", "PAYLOAD_TOO_LARGE"] as const) {
      const got = Object.fromEntries([...webError(kind).headers.entries()].filter(([k]) => k !== "content-length"));
      expect(got).toEqual(core);
    }
  });

  it("پیام‌های ثابتِ آداپتور (۴۰۰/۵۰۰) با پیام‌های هسته برابرند", async () => {
    const { webError } = await import("../src/modules/identity-web/response");
    for (const kind of ["INTERNAL_ERROR", "INVALID_REQUEST"] as const) {
      const web = (await webError(kind).json()) as { error: { message: string; retryable: boolean } };
      const core = ownError(kind).body as { error: { message: string; retryable: boolean } };
      expect(web.error.message).toBe(core.error.message);
      expect(web.error.retryable).toBe(core.error.retryable);
    }
  });
});

function headers0(): Record<string, string> {
  return { "content-type": "application/json" };
}
