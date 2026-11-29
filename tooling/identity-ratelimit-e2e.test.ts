/**
 * identity-ratelimit × آداپتورِ وبِ هویت × هستهٔ HTTP × سرویسِ واقعیِ identity (ADR-0098): نگهبان پیش از دستگیره و بدنه می‌ایستد؛
 * پیامکِ ردشده هرگز فرستاده نمی‌شود. `Request/Response`ِ واقعیِ Node. ماژول‌ها یکدیگر را عمیق import نمی‌کنند؛ این‌جا مجازِ تست است.
 */
import { describe, expect, it } from "vitest";
import { createIdentityHttp } from "../src/modules/identity-http";
import { createIdentityWeb } from "../src/modules/identity-web";
import { createClientIpResolver, createMemoryRateStore, createRateLimitGuard, createRateLimiter, subjectsFromClientIp } from "../src/modules/identity-ratelimit";
import type { RateEvent, RateStore } from "../src/modules/identity-ratelimit";
import { makeHarness, MIN, OTHER_PHONE, PHONE } from "../src/modules/identity/test-kit";

const ORIGIN = "https://app.example.test";
const BASE = ORIGIN;
const CSRF_SECRET = "ratelimit-e2e-only-secret-0123456789abcdef-0123456789";
const THIRD_PHONE = "09371234567";

function setup(opts: { burst?: number; store?: (clock: { now: () => number }) => RateStore } = {}) {
  const h = makeHarness();
  const core = createIdentityHttp({ config: { csrfSecret: CSRF_SECRET, allowedOrigins: [ORIGIN] }, identity: h.service, crypto: h.crypto, clock: h.clock });
  if (!core.ok) throw new Error(core.issues.join("|"));
  const web = createIdentityWeb({ http: core.value });
  if (!web.ok) throw new Error(web.issues.join("|"));
  const mem = createMemoryRateStore({ clock: h.clock });
  if (!mem.ok) throw new Error("store");
  const events: RateEvent[] = [];
  const limiter = createRateLimiter({ store: opts.store?.(h.clock) ?? mem.value, clock: h.clock, rules: { "otp-ip": { burst: opts.burst ?? 2, refillMs: MIN } }, onEvent: (e) => events.push(e) });
  const ip = createClientIpResolver({ kind: "forwarded-for", trustedProxies: 1 });
  if (!limiter.ok || !ip.ok) throw new Error("limiter");
  const guard = createRateLimitGuard({ limiter: limiter.value, subjectsOf: subjectsFromClientIp(ip.value, ["otp-ip"]), onEvent: (e) => events.push(e) });
  if (!guard.ok) throw new Error("guard");
  const otp = guard.value(web.value.requestOtp);
  const verify = guard.value(web.value.verifyOtp);
  const post = (path: string, body: unknown, from: string | null, o: { origin?: string; spoof?: string } = {}): Request => {
    const headers: Record<string, string> = { origin: o.origin ?? ORIGIN, "content-type": "application/json" };
    if (from !== null) headers["x-forwarded-for"] = `${o.spoof ?? "6.6.6.6"}, ${from}`;
    return new Request(`${BASE}${path}`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
  };
  return { h, otp, verify, events, post, web: web.value };
}

describe("identity-ratelimit × identity · نگهبان پیش از پیامک و بدنه", () => {
  it("burst=2: دو درخواستِ نخست پیامک می‌فرستند، سومی ۴۲۹ و پیامکی نمی‌رود", async () => {
    const s = setup();
    expect((await s.otp(s.post("/api/auth/otp", { phone: PHONE }, "1.1.1.1"))).status).toBe(200);
    expect((await s.otp(s.post("/api/auth/otp", { phone: OTHER_PHONE }, "1.1.1.1"))).status).toBe(200);
    expect(s.h.sms.sent).toHaveLength(2);
    const req = s.post("/api/auth/otp", { phone: THIRD_PHONE }, "1.1.1.1");
    const res = await s.otp(req);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("RATE_LIMITED");
    expect(s.h.sms.sent).toHaveLength(2);
    expect(req.bodyUsed).toBe(false); // بدنه حتی یک بایت خوانده نشد
  });

  it("IPِ دیگر آزاد است و چپ‌ترین `x-forwarded-for`ِ جعلی سقف را دور نمی‌زند", async () => {
    const s = setup({ burst: 1 });
    expect((await s.otp(s.post("/api/auth/otp", { phone: PHONE }, "1.1.1.1", { spoof: "7.7.7.7" }))).status).toBe(200);
    expect((await s.otp(s.post("/api/auth/otp", { phone: OTHER_PHONE }, "1.1.1.1", { spoof: "8.8.8.8" }))).status).toBe(429);
    expect((await s.otp(s.post("/api/auth/otp", { phone: OTHER_PHONE }, "2.2.2.2"))).status).toBe(200);
    expect(s.h.sms.sent).toHaveLength(2);
  });

  it("با گذشتِ زمان دوباره باز می‌شود", async () => {
    const s = setup({ burst: 1 });
    expect((await s.otp(s.post("/api/auth/otp", { phone: PHONE }, "1.1.1.1"))).status).toBe(200);
    expect((await s.otp(s.post("/api/auth/otp", { phone: OTHER_PHONE }, "1.1.1.1"))).status).toBe(429);
    s.h.clock.advance(MIN);
    expect((await s.otp(s.post("/api/auth/otp", { phone: OTHER_PHONE }, "1.1.1.1"))).status).toBe(200);
  });

  it("کلاینتِ نامعلوم (بی‌سرایندِ پروکسی) ⇒ ۵۰۳ و پیامکی نمی‌رود (شکست‌بسته)", async () => {
    const s = setup();
    const res = await s.otp(s.post("/api/auth/otp", { phone: PHONE }, null));
    expect(res.status).toBe(503);
    expect(s.h.sms.sent).toHaveLength(0);
    expect(s.events).toContainEqual({ type: "ratelimit.subject-unresolved" });
  });

  it("خرابیِ ذخیره ⇒ ۵۰۳ و پیامکی نمی‌رود؛ متنِ خطا نشت نمی‌کند", async () => {
    const s = setup({ store: () => ({ read: async () => { throw new Error("pg://u:secret@db"); }, swap: async () => true }) });
    const res = await s.otp(s.post("/api/auth/otp", { phone: PHONE }, "1.1.1.1"));
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("secret");
    expect(JSON.stringify(s.events)).not.toContain("secret");
    expect(s.h.sms.sent).toHaveLength(0);
  });

  it("نگهبان پیش از Origin اجرا می‌شود: IPِ ردشده با Origin جعلی ۴۲۹ می‌گیرد نه ۴۰۳؛ در بودجه ۴۰۳ِ هسته دست‌نخورده است", async () => {
    const s = setup({ burst: 2 });
    const evil = (from: string) => s.post("/api/auth/otp", { phone: PHONE }, from, { origin: "https://evil.test" });
    expect((await s.otp(evil("3.3.3.3"))).status).toBe(403);
    expect((await s.otp(evil("3.3.3.3"))).status).toBe(403);
    expect((await s.otp(evil("3.3.3.3"))).status).toBe(429);
    expect(s.h.sms.sent).toHaveLength(0);
  });

  it("بدنهٔ بسیار بزرگ از IPِ ردشده خوانده نمی‌شود", async () => {
    const s = setup({ burst: 1 });
    await s.otp(s.post("/api/auth/otp", { phone: PHONE }, "1.1.1.1"));
    const big = s.post("/api/auth/otp", "x".repeat(5_000_000), "1.1.1.1");
    expect((await s.otp(big)).status).toBe(429);
    expect(big.bodyUsed).toBe(false);
  });

  it("ورودِ کامل از میانِ نگهبان سالم است: کوکیِ نشست و پاسخِ هسته بی‌تغییر می‌رسد", async () => {
    const s = setup({ burst: 5 });
    const jar: { cookie: string | null } = { cookie: null };
    expect((await s.otp(s.post("/api/auth/otp", { phone: PHONE }, "1.1.1.1"))).status).toBe(200);
    s.h.clock.advance(MIN + 1);
    const v = await s.verify(s.post("/api/auth/verify", { phone: PHONE, code: s.h.sms.lastCode }, "1.1.1.1"));
    expect(v.status).toBe(200);
    const sc = v.headers.getSetCookie();
    expect(sc).toHaveLength(1);
    expect(sc[0]).toMatch(/^__Host-sid=[A-Za-z0-9_-]{43}; Max-Age=\d+; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
    jar.cookie = (sc[0] as string).split(";")[0] as string;
    const me = await s.web.session(new Request(`${BASE}/api/auth/session`, { headers: { origin: ORIGIN, cookie: jar.cookie } }));
    expect(me.status).toBe(200);
  });

  it("حدس‌زدنِ کد هم از همان IP سقف می‌خورد: verify پس از سقف ۴۲۹ می‌گیرد", async () => {
    const s = setup({ burst: 3 });
    await s.otp(s.post("/api/auth/otp", { phone: PHONE }, "1.1.1.1")); // ۱ از ۳
    s.h.clock.advance(1000);
    const bad = () => s.verify(s.post("/api/auth/verify", { phone: PHONE, code: "000000" }, "1.1.1.1"));
    expect((await bad()).status).toBeGreaterThanOrEqual(400);
    expect((await bad()).status).toBeLessThan(429); // ۳ از ۳ (هنوز در بودجه، ردّ توسط هسته)
    const limited = await bad();
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).not.toBeNull();
  });
});
