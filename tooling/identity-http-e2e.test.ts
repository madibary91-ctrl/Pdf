/**
 * identity-http × identity (سرویسِ واقعی + ذخیرهٔ درون‌حافظه‌ای؛ ADR-0096): سناریوی کاملِ مرورگر، چرخش، ابطال، مستأجر،
 * بی‌نشت، و قفلِ برابریِ قالبِ توکن/کدهای خطا با ماژولِ identity (ماژول‌ها یکدیگر را عمیق import نمی‌کنند؛ این‌جا مجازِ تست است).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createIdentityHttp, CSRF_HEADER } from "../src/modules/identity-http";
import { TOKEN_RE } from "../src/modules/identity-http/cookie";
import { STATUS_OF } from "../src/modules/identity-http/response";
import type { HttpRequestInput, HttpResponse } from "../src/modules/identity-http";
import { SESSION_TOKEN_RE } from "../src/modules/identity/session";
import { makeHarness, MIN, PHONE, OTHER_PHONE } from "../src/modules/identity/test-kit";

const ORIGIN = "https://app.example.test";
const CSRF_SECRET = "http-e2e-only-secret-0123456789abcdef-0123456789";
const HOUR = 3_600_000;

type Jar = { cookie: string | null };

function setup(over: Parameters<typeof makeHarness>[0] = {}) {
  const h = makeHarness(over);
  const made = createIdentityHttp({ config: { csrfSecret: CSRF_SECRET, allowedOrigins: [ORIGIN] }, identity: h.service, crypto: h.crypto, clock: h.clock });
  if (!made.ok) throw new Error(made.issues.join("|"));
  const log: HttpResponse[] = [];
  const req = (method: string, jar: Jar, o: { body?: unknown; csrf?: string | null; origin?: string | null } = {}): HttpRequestInput => {
    const m = new Map<string, string>();
    const origin = o.origin === undefined ? ORIGIN : o.origin;
    if (origin !== null) m.set("origin", origin);
    if (method === "POST") m.set("content-type", "application/json");
    if (jar.cookie !== null) m.set("cookie", jar.cookie);
    if (o.csrf) m.set(CSRF_HEADER, o.csrf);
    return { method, headers: { get: (n: string) => m.get(n.toLowerCase()) ?? null }, body: o.body };
  };
  /** مرورگرِ ساده: Set-Cookie را در jar اعمال می‌کند (نام=مقدار؛ Max-Age=0 ⇒ حذف). */
  const apply = (jar: Jar, res: HttpResponse): HttpResponse => {
    log.push(res);
    for (const sc of res.setCookie) {
      const [pair, ...attrs] = sc.split("; ") as [string, ...string[]];
      jar.cookie = attrs.includes("Max-Age=0") ? null : pair;
    }
    return res;
  };
  return { h, http: made.value, req, apply, log };
}

async function login(s: ReturnType<typeof setup>, jar: Jar, phone = PHONE): Promise<HttpResponse> {
  const a = s.apply(jar, await s.http.requestOtp(s.req("POST", jar, { body: { phone } })));
  if (a.status !== 200) throw new Error(`request ${a.status}`);
  s.h.clock.advance(MIN + 1);
  return s.apply(jar, await s.http.verifyOtp(s.req("POST", jar, { body: { phone, code: s.h.sms.lastCode } })));
}

describe("identity-http × identity · سناریوی کامل", () => {
  it("ورود ← نشست ← API امن ← خروج ← نشستِ ابطال‌شده", async () => {
    const s = setup();
    const jar: Jar = { cookie: null };
    expect((await s.http.session(s.req("GET", jar))).status).toBe(401);

    const v = await login(s, jar);
    expect(v.status).toBe(200);
    expect(v.setCookie).toHaveLength(1);
    expect(v.setCookie[0]).toMatch(/^__Host-sid=[A-Za-z0-9_-]{43}; Max-Age=1209600; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
    expect(jar.cookie).not.toBeNull();

    const me = await s.http.session(s.req("GET", jar));
    expect(me.status).toBe(200);
    expect(me.body["userId"]).toBe(v.body["userId"]);
    expect(me.body["csrfToken"]).toBe(v.body["csrfToken"]);
    const csrf = me.body["csrfToken"] as string;

    const get = await s.http.authenticateRequest(s.req("GET", jar));
    expect(get.ok).toBe(true);
    const postNoCsrf = await s.http.authenticateRequest(s.req("POST", jar));
    expect(postNoCsrf.ok).toBe(false);
    const post = await s.http.authenticateRequest(s.req("POST", jar, { csrf }));
    expect(post).toMatchObject({ ok: true, userId: v.body["userId"] });

    const bye = s.apply(jar, await s.http.logout(s.req("POST", jar, { csrf })));
    expect(bye.status).toBe(200);
    expect(jar.cookie).toBeNull();

    // کوکیِ قدیمی (مهاجم/نسخهٔ کپی‌شده) پس از خروج مرده است و کوکی پاک می‌شود.
    const stale: Jar = { cookie: (v.setCookie[0] as string).split("; ")[0] as string };
    const dead = s.apply(stale, await s.http.session(s.req("GET", stale)));
    expect(dead.status).toBe(401);
    expect(stale.cookie).toBeNull();
  });

  it("قالبِ توکنِ واقعیِ سرویس با TOKEN_RE یکی است و دو RegExp همسان‌اند", async () => {
    expect(TOKEN_RE.source).toBe(SESSION_TOKEN_RE.source);
    expect(TOKEN_RE.flags).toBe(SESSION_TOKEN_RE.flags);
    const s = setup();
    const jar: Jar = { cookie: null };
    await login(s, jar);
    expect(TOKEN_RE.test((jar.cookie as string).split("=")[1] as string)).toBe(true);
  });

  it("چرخشِ نشست: ورودِ دوم از همان مرورگر نشستِ اول را ابطال می‌کند", async () => {
    const s = setup();
    const jar: Jar = { cookie: null };
    await login(s, jar);
    const first: Jar = { cookie: jar.cookie };
    s.h.clock.advance(MIN + 1);
    await login(s, jar);
    expect(jar.cookie).not.toBe(first.cookie);
    expect((await s.http.session(s.req("GET", first))).status).toBe(401);
    expect((await s.http.session(s.req("GET", jar))).status).toBe(200);
  });

  it("نشانهٔ CSRFِ یک نشست روی نشستِ دیگر (حتی همان کاربر) کار نمی‌کند", async () => {
    const s = setup();
    const a: Jar = { cookie: null };
    const b: Jar = { cookie: null };
    const va = await login(s, a);
    s.h.clock.advance(MIN + 1);
    const vb = await login(s, b); // دو مرورگرِ مستقل برای همان شماره
    expect(va.body["csrfToken"]).not.toBe(vb.body["csrfToken"]);
    const cross = await s.http.authenticateRequest(s.req("POST", b, { csrf: va.body["csrfToken"] as string }));
    expect(cross.ok).toBe(false);
    expect(await s.http.authenticateRequest(s.req("POST", b, { csrf: vb.body["csrfToken"] as string }))).toMatchObject({ ok: true });
  });

  it("logoutEverywhere همهٔ نشست‌های کاربر را می‌کشد و فقط کاربرِ خودش را", async () => {
    const s = setup();
    const a: Jar = { cookie: null };
    const b: Jar = { cookie: null };
    const other: Jar = { cookie: null };
    await login(s, a);
    s.h.clock.advance(MIN + 1);
    await login(s, b);
    s.h.clock.advance(MIN + 1);
    await login(s, other, OTHER_PHONE);
    const csrf = (await s.http.session(s.req("GET", a))).body["csrfToken"] as string;
    const res = s.apply(a, await s.http.logoutEverywhere(s.req("POST", a, { csrf })));
    expect(res).toMatchObject({ status: 200 });
    expect((res.body["revoked"] as number) >= 2).toBe(true);
    expect((await s.http.session(s.req("GET", b))).status).toBe(401);
    expect((await s.http.session(s.req("GET", other))).status).toBe(200);
  });

  it("بی‌کاری: پس از سقفِ بی‌کاری نشست مرده و کوکی پاک می‌شود", async () => {
    const s = setup();
    const jar: Jar = { cookie: null };
    await login(s, jar);
    s.h.clock.advance(8 * HOUR + 1);
    const res = s.apply(jar, await s.http.session(s.req("GET", jar)));
    expect(res.status).toBe(401);
    expect(jar.cookie).toBeNull();
  });

  it("مستأجر: عضویتِ زنده در هر درخواست؛ لغوِ عضویت فوراً اثر می‌کند؛ مستأجرِ دیگر ۴۰۳ بی‌پاک‌کردنِ کوکی", async () => {
    const s = setup();
    const jar: Jar = { cookie: null };
    const v = await login(s, jar);
    const userId = v.body["userId"] as string;
    s.h.store.seedMembership({ userId, tenantId: "t_1", role: "owner", active: true });
    const ok = await s.http.authenticateRequest(s.req("GET", jar), { tenantId: "t_1" });
    expect(ok).toMatchObject({ ok: true, principal: { tenantId: "t_1", role: "owner", userId } });
    const other = await s.http.session(s.req("GET", jar), { tenantId: "t_2" });
    expect(other.status).toBe(403);
    expect(other.setCookie).toEqual([]);
    s.h.store.seedMembership({ userId, tenantId: "t_1", role: "owner", active: false });
    const revoked = await s.http.authenticateRequest(s.req("GET", jar), { tenantId: "t_1" });
    expect(revoked.ok).toBe(false);
    if (!revoked.ok) expect(revoked.response.status).toBe(403);
    // نشست خودش زنده است (فقط مستأجر رد شد)
    expect((await s.http.session(s.req("GET", jar))).status).toBe(200);
  });

  it("خطاهای واقعیِ سرویس: کدِ نادرست ⇒ ۴۰۱ با remainingAttempts؛ نرخ ⇒ ۴۲۹ با Retry-After؛ شمارهٔ بد ⇒ ۴۰۰", async () => {
    const s = setup();
    const jar: Jar = { cookie: null };
    expect((await s.http.requestOtp(s.req("POST", jar, { body: { phone: "123" } }))).status).toBe(400);
    expect((await s.http.requestOtp(s.req("POST", jar, { body: { phone: PHONE } }))).status).toBe(200);
    const again = await s.http.requestOtp(s.req("POST", jar, { body: { phone: PHONE } }));
    expect(again.status).toBe(429);
    expect(Number(again.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    const wrongCode = s.h.sms.lastCode === "000000" ? "111111" : "000000";
    const wrong = await s.http.verifyOtp(s.req("POST", jar, { body: { phone: PHONE, code: wrongCode } }));
    expect(wrong.status).toBe(401);
    expect(wrong.setCookie).toEqual([]);
    expect(wrong.body["error"]).toMatchObject({ code: "INVALID_CODE", remainingAttempts: 4 });
  });

  it("پیامکِ ناموفق ⇒ ۵۰۳؛ هیچ کوکی‌ای نمی‌نشیند", async () => {
    const s = setup();
    s.h.sms.mode = "fail";
    const jar: Jar = { cookie: null };
    const res = await s.http.requestOtp(s.req("POST", jar, { body: { phone: PHONE } }));
    expect(res.status).toBe(503);
    expect(res.setCookie).toEqual([]);
  });

  it("بی‌نشت: هیچ پاسخی شماره، کدِ پیامکی، توکنِ نشست یا رازِ CSRF را بازتاب نمی‌دهد", async () => {
    const s = setup();
    const jar: Jar = { cookie: null };
    await login(s, jar);
    const token = (jar.cookie as string).split("=")[1] as string;
    const csrf = (await s.http.session(s.req("GET", jar))).body["csrfToken"] as string;
    await s.http.logout(s.req("POST", jar, { csrf }));
    await s.http.verifyOtp(s.req("POST", jar, { body: { phone: PHONE, code: "000000" } }));
    const blob = JSON.stringify(s.log.map((r) => ({ ...r, setCookie: [] }))); // بدنه+سرایند؛ Set-Cookie جدا بررسی می‌شود
    for (const secret of [PHONE, PHONE.slice(1), s.h.sms.lastCode, token, CSRF_SECRET]) expect(blob, secret).not.toContain(secret);
    const cookies = s.log.flatMap((r) => r.setCookie).join("\n");
    expect(cookies).not.toContain(PHONE);
    expect(cookies).not.toContain(csrf);
  });
});

describe("identity-http × identity · قفلِ همسویی با کدهای خطای identity", () => {
  it("هر کدِ IdentityErrorCode در STATUS_OF نگاشت دارد (به‌علاوهٔ کدهای خودیِ HTTP)", () => {
    const src = readFileSync(join(__dirname, "..", "src", "modules", "identity", "types.ts"), "utf8");
    const union = /export type IdentityErrorCode =([\s\S]*?);/.exec(src)?.[1] ?? "";
    const codes = [...union.matchAll(/"([A-Z_]+)"/g)].map((m) => m[1] as string);
    expect(codes.length).toBeGreaterThanOrEqual(11);
    for (const c of codes) expect(Object.keys(STATUS_OF), c).toContain(c);
    expect(Object.keys(STATUS_OF).sort()).toEqual([...codes, "INVALID_REQUEST", "METHOD_NOT_ALLOWED", "UNSUPPORTED_MEDIA_TYPE", "ORIGIN_REJECTED", "CSRF_REJECTED"].sort());
  });

  it("پیکربندیِ واقعیِ نشست: سقفِ مطلقِ بیش از ۳۱ روز ⇒ Max-Age به ۳۱ روز می‌رسد (کوکی زودتر از نشست می‌میرد، نه دیرتر)", async () => {
    const s = setup({ config: { sessionAbsoluteTtlMs: 100 * 86_400_000 } });
    const jar: Jar = { cookie: null };
    const v = await login(s, jar);
    expect(v.setCookie[0]).toContain(`Max-Age=${31 * 86400};`);
  });
});
