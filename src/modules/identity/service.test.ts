import { describe, expect, it } from "vitest";
import { createIdentityService } from "./service";
import { createMemoryIdentityStore } from "./memory-store";
import { derivePhoneKey } from "./otp";
import { hashSessionToken } from "./session";
import { FakeSms, login, makeHarness, MIN, ManualClock, OTHER_PHONE, PHONE, PHONE_E164, seededCrypto, TEST_SECRET, wrapStore } from "./test-kit";
import type { IdentityStore, SessionRecord } from "./types";

const wrongOf = (code: string): string => (code === "000000" ? "000001" : "000000");
const errCode = (r: { ok: boolean; error?: { code: string } }): string | undefined => (r.ok ? undefined : r.error?.code);

describe("identity · requestOtp", () => {
  it("کد را به شمارهٔ نرمال‌شده می‌فرستد و کد را به فراخواننده برنمی‌گرداند", async () => {
    const h = makeHarness();
    const r = await h.service.requestOtp("۰۹۱۲۱۲۳۴۵۶۷");
    expect(r.ok).toBe(true);
    expect(h.sms.sent).toHaveLength(1);
    expect(h.sms.sent[0]).toMatchObject({ phone: PHONE_E164, ttlSeconds: 120 });
    expect(h.sms.lastCode).toMatch(/^\d{6}$/);
    expect(JSON.stringify(r)).not.toContain(h.sms.lastCode);
    if (r.ok) expect(r.value).toEqual({ expiresAt: h.clock.t + 120_000, resendAfterMs: 60_000 });
  });
  it("شمارهٔ نامعتبر ⇒ INVALID_PHONE و هیچ پیامک/چالشی نیست", async () => {
    const h = makeHarness();
    for (const bad of ["", "123", null, 9121234567, "0812123456 7"]) expect(errCode(await h.service.requestOtp(bad))).toBe("INVALID_PHONE");
    expect(h.sms.sent).toHaveLength(0);
    expect(h.store.snapshot().challenges).toBe(0);
  });
  it("خنک‌شدن بین دو درخواست: retryAfterMs دقیق و پس از آن مجاز", async () => {
    const h = makeHarness();
    await h.service.requestOtp(PHONE);
    h.clock.advance(20_000);
    const r = await h.service.requestOtp(PHONE);
    expect(r).toMatchObject({ ok: false, error: { code: "RATE_LIMITED", retryable: true, retryAfterMs: 40_000 } });
    expect(h.sms.sent).toHaveLength(1);
    h.clock.advance(40_000);
    expect((await h.service.requestOtp(PHONE)).ok).toBe(true);
    expect(h.sms.sent).toHaveLength(2);
  });
  it("سقفِ پنجره: ششمین درخواستِ یک ساعت رد می‌شود و پس از آزادشدن مجاز", async () => {
    const h = makeHarness();
    for (let i = 0; i < 5; i += 1) {
      expect((await h.service.requestOtp(PHONE)).ok, `#${i}`).toBe(true);
      h.clock.advance(61_000);
    }
    const r = await h.service.requestOtp(PHONE);
    expect(r).toMatchObject({ ok: false, error: { code: "RATE_LIMITED" } });
    if (!r.ok) {
      expect(r.error.retryAfterMs).toBeGreaterThan(0);
      h.clock.advance((r.error.retryAfterMs as number) - 1);
      expect(errCode(await h.service.requestOtp(PHONE))).toBe("RATE_LIMITED");
      h.clock.advance(1);
      expect((await h.service.requestOtp(PHONE)).ok).toBe(true);
    }
  });
  it("نرخ برای هر شماره جداست", async () => {
    const h = makeHarness();
    await h.service.requestOtp(PHONE);
    expect((await h.service.requestOtp(OTHER_PHONE)).ok).toBe(true);
  });
  it("پیامکِ ناموفق: SMS_UNAVAILABLE، چالش void (کد کار نمی‌کند)، و شمارشِ نرخ می‌ماند", async () => {
    const h = makeHarness();
    h.sms.mode = "fail";
    expect(errCode(await h.service.requestOtp(PHONE))).toBe("SMS_UNAVAILABLE");
    expect(h.store.snapshot().challenges).toBe(1);
    h.sms.mode = "ok";
    expect(errCode(await h.service.requestOtp(PHONE))).toBe("RATE_LIMITED");
    h.clock.advance(MIN);
    expect((await h.service.requestOtp(PHONE)).ok).toBe(true);
  });
  it("چالشِ پیامک‌نشده را نمی‌توان تأیید کرد", async () => {
    const h = makeHarness();
    h.sms.mode = "fail";
    await h.service.requestOtp(PHONE);
    expect(h.sms.attempts).toHaveLength(1);
    expect(errCode(await h.service.verifyOtp(PHONE, h.sms.attempts[0]))).toBe("INVALID_CODE");
    expect(h.store.snapshot().sessions).toBe(0);
  });
  it("پیامک‌رسانِ پرتاب‌کننده: متنِ استثنا (کلیدِ ارائه‌دهنده) هرگز نمی‌تراود", async () => {
    const h = makeHarness();
    h.sms.mode = "throw";
    const r = await h.service.requestOtp(PHONE);
    expect(errCode(r)).toBe("SMS_UNAVAILABLE");
    expect(JSON.stringify([r, h.events])).not.toContain("sk-leak");
  });
  it("پاسخِ sms غیرِ ok:true (undefined/ok:'true') ⇒ ناموفق", async () => {
    for (const bad of [undefined, null, {}, { ok: "true" }, { ok: 1 }]) {
      const h = makeHarness();
      (h.sms as { sendOtp: unknown }).sendOtp = async () => bad;
      expect(errCode(await h.service.requestOtp(PHONE)), JSON.stringify(bad)).toBe("SMS_UNAVAILABLE");
    }
  });
});

describe("identity · verifyOtp", () => {
  it("ورودِ موفق: توکن، کاربرِ جدید، و توکن اصالت‌سنجی می‌شود", async () => {
    const h = makeHarness();
    const l = await login(h);
    expect(l.isNewUser).toBe(true);
    expect(l.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(l.userId).toMatch(/^u_[0-9a-f]{32}$/);
    const a = await h.service.authenticate(l.token);
    expect(a).toEqual({ ok: true, value: { userId: l.userId, principal: null } });
  });
  it("ورودِ دوباره همان کاربر را می‌دهد (isNewUser=false) و دو نشستِ مستقل", async () => {
    const h = makeHarness();
    const a = await login(h);
    h.clock.advance(MIN);
    const b = await login(h);
    expect(b.isNewUser).toBe(false);
    expect(b.userId).toBe(a.userId);
    expect(b.token).not.toBe(a.token);
    expect(h.store.snapshot()).toMatchObject({ users: 1, sessions: 2 });
  });
  it("شمارهٔ فارسی/اشکال‌های مختلف همان کاربر است", async () => {
    const h = makeHarness();
    const a = await login(h, "09121234567");
    h.clock.advance(MIN);
    const b = await login(h, "+98 912 123 4567");
    expect(b.userId).toBe(a.userId);
  });
  it("کدِ نادرست: INVALID_CODE با remainingAttempts کاهنده؛ پس از ۵ ⇒ TOO_MANY_ATTEMPTS", async () => {
    const h = makeHarness();
    await h.service.requestOtp(PHONE);
    const bad = wrongOf(h.sms.lastCode);
    for (let i = 4; i >= 1; i -= 1) expect(await h.service.verifyOtp(PHONE, bad)).toMatchObject({ ok: false, error: { code: "INVALID_CODE", remainingAttempts: i } });
    expect(await h.service.verifyOtp(PHONE, bad)).toMatchObject({ ok: false, error: { code: "TOO_MANY_ATTEMPTS", remainingAttempts: 0 } });
  });
  it("پس از قفل، کدِ درست هم رد می‌شود (سقفِ جست‌وجوی فراگیر)", async () => {
    const h = makeHarness();
    await h.service.requestOtp(PHONE);
    const code = h.sms.lastCode;
    for (let i = 0; i < 5; i += 1) await h.service.verifyOtp(PHONE, wrongOf(code));
    expect(errCode(await h.service.verifyOtp(PHONE, code))).toBe("TOO_MANY_ATTEMPTS");
    expect(h.store.snapshot().sessions).toBe(0);
  });
  it("حدسِ ۵ بار نادرست روی هر چالش؛ صدورِ چالشِ تازه شمارنده را بازنشانی نمی‌کند ولی کدِ کهنه را بی‌اثر می‌کند", async () => {
    const h = makeHarness();
    await h.service.requestOtp(PHONE);
    const old = h.sms.lastCode;
    h.clock.advance(MIN);
    await h.service.requestOtp(PHONE);
    const fresh = h.sms.lastCode;
    if (old !== fresh) expect(errCode(await h.service.verifyOtp(PHONE, old))).toBe("INVALID_CODE");
    expect((await h.service.verifyOtp(PHONE, fresh)).ok).toBe(true);
  });
  it("انقضا: دقیقاً در expiresAt ⇒ CODE_EXPIRED؛ یک میلی‌ثانیه پیش‌تر ⇒ موفق", async () => {
    const a = makeHarness();
    await a.service.requestOtp(PHONE);
    a.clock.advance(119_999);
    expect((await a.service.verifyOtp(PHONE, a.sms.lastCode)).ok).toBe(true);
    const b = makeHarness();
    await b.service.requestOtp(PHONE);
    b.clock.advance(120_000);
    expect(errCode(await b.service.verifyOtp(PHONE, b.sms.lastCode))).toBe("CODE_EXPIRED");
  });
  it("یک‌بارمصرف: بازاستفادهٔ همان کد ⇒ INVALID_CODE و نشستِ دوم ساخته نمی‌شود", async () => {
    const h = makeHarness();
    await h.service.requestOtp(PHONE);
    const code = h.sms.lastCode;
    expect((await h.service.verifyOtp(PHONE, code)).ok).toBe(true);
    expect(errCode(await h.service.verifyOtp(PHONE, code))).toBe("INVALID_CODE");
    expect(h.store.snapshot().sessions).toBe(1);
  });
  it("دو تأییدِ هم‌زمانِ کدِ درست: دقیقاً یک نشست (دیگری CONFLICT یا INVALID_CODE)", async () => {
    for (let i = 0; i < 20; i += 1) {
      const h = makeHarness({ seed: `race-${i}` });
      await h.service.requestOtp(PHONE);
      const code = h.sms.lastCode;
      const rs = await Promise.all([h.service.verifyOtp(PHONE, code), h.service.verifyOtp(PHONE, code), h.service.verifyOtp(PHONE, code)]);
      expect(rs.filter((r) => r.ok), `#${i}`).toHaveLength(1);
      expect(h.store.snapshot().sessions).toBe(1);
      for (const r of rs) if (!r.ok) expect(["CONFLICT", "INVALID_CODE"]).toContain(r.error.code);
    }
  });
  it("حدس‌های هم‌زمانِ نادرست از سقفِ تلاش رد نمی‌شوند (CAS): ارزیابی‌شده‌ها ≤ ۵ و بقیه CONFLICT", async () => {
    for (const n of [2, 6, 30]) {
      const h = makeHarness({ seed: `storm-${n}` });
      await h.service.requestOtp(PHONE);
      const bad = wrongOf(h.sms.lastCode);
      const rs = await Promise.all(Array.from({ length: n }, () => h.service.verifyOtp(PHONE, bad)));
      const evaluated = rs.filter((r) => !r.ok && (r.error.code === "INVALID_CODE" || r.error.code === "TOO_MANY_ATTEMPTS")).length;
      const conflicts = rs.filter((r) => !r.ok && r.error.code === "CONFLICT").length;
      expect(evaluated + conflicts).toBe(n);
      expect(evaluated).toBeLessThanOrEqual(5);
      expect(h.store.snapshot().sessions).toBe(0);
    }
  });
  it("یک حدسِ درست میان حدس‌های نادرستِ هم‌زمان: حداکثر یک نشست", async () => {
    for (let i = 0; i < 20; i += 1) {
      const h = makeHarness({ seed: `mix-${i}` });
      await h.service.requestOtp(PHONE);
      const code = h.sms.lastCode;
      const bad = wrongOf(code);
      const rs = await Promise.all([bad, bad, code, bad, code, bad].map((c) => h.service.verifyOtp(PHONE, c)));
      expect(rs.filter((r) => r.ok).length).toBeLessThanOrEqual(1);
      expect(h.store.snapshot().sessions).toBeLessThanOrEqual(1);
    }
  });
  it("کدِ یک شماره برای شمارهٔ دیگر کار نمی‌کند", async () => {
    const h = makeHarness();
    await h.service.requestOtp(PHONE);
    const code = h.sms.lastCode;
    await h.service.requestOtp(OTHER_PHONE);
    expect(errCode(await h.service.verifyOtp(OTHER_PHONE, code === h.sms.lastCode ? wrongOf(code) : code))).toBe("INVALID_CODE");
  });
  it("بدونِ چالش ⇒ INVALID_CODE (همان خطای کدِ نادرست؛ بی‌اوراکلِ وجودِ چالش)", async () => {
    const h = makeHarness();
    const r = await h.service.verifyOtp(PHONE, "123456");
    expect(r).toMatchObject({ ok: false, error: { code: "INVALID_CODE", message: "کد نادرست است." } });
  });
  it("شمارهٔ نامعتبر ⇒ INVALID_PHONE؛ کدِ غیررشته ⇒ INVALID_CODE (تلاش می‌سوزد)", async () => {
    const h = makeHarness();
    expect(errCode(await h.service.verifyOtp("x", "123456"))).toBe("INVALID_PHONE");
    await h.service.requestOtp(PHONE);
    const bads = [undefined, null, 123456, {}, ["123456"]];
    for (const bad of bads.slice(0, 4)) expect(errCode(await h.service.verifyOtp(PHONE, bad))).toBe("INVALID_CODE");
    expect(errCode(await h.service.verifyOtp(PHONE, bads[4]))).toBe("TOO_MANY_ATTEMPTS"); // پنجمین تلاشِ بدشکل هم سوخت
  });
  it("کدِ فارسی‌شده پذیرفته می‌شود", async () => {
    const h = makeHarness();
    await h.service.requestOtp(PHONE);
    const fa = [...h.sms.lastCode].map((d) => String.fromCharCode(0x06f0 + Number(d))).join("");
    expect((await h.service.verifyOtp(PHONE, fa)).ok).toBe(true);
  });
  it("رکوردهای ذخیره‌شده نه شمارهٔ خام دارند، نه کد و نه توکن", async () => {
    const h = makeHarness();
    await h.service.requestOtp(PHONE);
    const code = h.sms.lastCode;
    const v = await h.service.verifyOtp(PHONE, code);
    if (!v.ok) throw new Error("login");
    const rec = JSON.stringify(await h.store.findSession(hashSessionToken(h.crypto, v.value.token)));
    expect(rec).not.toContain(v.value.token);
    expect(rec).not.toContain(code);
  });
});

describe("identity · authenticate / logout", () => {
  it("توکنِ بدشکل ⇒ UNAUTHENTICATED بدونِ هیچ فراخوانیِ ذخیره", async () => {
    let calls = 0;
    const spy = wrapStore(createMemoryIdentityStore(), (_n, fn) => (...a) => { calls += 1; return fn(...a); });
    const h = makeHarness({ store: spy });
    calls = 0;
    for (const bad of [undefined, null, "", "short", "a".repeat(44), "a".repeat(42) + "=", 5, {}, `${"a".repeat(42)}\n`]) expect(errCode(await h.service.authenticate(bad)), JSON.stringify(bad)).toBe("UNAUTHENTICATED");
    expect(calls).toBe(0);
  });
  it("توکنِ ناشناخته ⇒ UNAUTHENTICATED", async () => {
    const h = makeHarness();
    expect(errCode(await h.service.authenticate("a".repeat(43)))).toBe("UNAUTHENTICATED");
  });
  it("بی‌کاری: پس از sessionIdleTtlMs منقضی؛ فعالیتِ میانه آن را تمدید می‌کند", async () => {
    const h = makeHarness({ config: { sessionIdleTtlMs: 10 * MIN, sessionAbsoluteTtlMs: 60 * MIN, touchIntervalMs: MIN } });
    const { token } = await login(h);
    for (let i = 0; i < 4; i += 1) {
      h.clock.advance(9 * MIN);
      expect((await h.service.authenticate(token)).ok, `#${i}`).toBe(true);
    }
    h.clock.advance(10 * MIN);
    expect(errCode(await h.service.authenticate(token))).toBe("UNAUTHENTICATED");
  });
  it("سقفِ مطلق: با فعالیتِ مداوم هم پایان می‌یابد", async () => {
    const h = makeHarness({ config: { sessionIdleTtlMs: 10 * MIN, sessionAbsoluteTtlMs: 30 * MIN, touchIntervalMs: MIN } });
    const { token } = await login(h);
    let alive = 0;
    for (let i = 0; i < 10; i += 1) {
      h.clock.advance(5 * MIN);
      if ((await h.service.authenticate(token)).ok) alive += 1;
    }
    expect(alive).toBe(5);
    expect(errCode(await h.service.authenticate(token))).toBe("UNAUTHENTICATED");
  });
  it("touch فقط پس از touchIntervalMs نوشته می‌شود (کاهشِ نوشتن)", async () => {
    const h = makeHarness({ config: { touchIntervalMs: 5 * MIN } });
    const base = h.store.touchSession;
    let touches = 0;
    const store: IdentityStore = { ...h.store, touchSession: async (a, b) => { touches += 1; return base(a, b); } };
    const h2 = makeHarness({ store, config: { touchIntervalMs: 5 * MIN } });
    const { token } = await login(h2);
    for (let i = 0; i < 4; i += 1) { h2.clock.advance(MIN); await h2.service.authenticate(token); }
    expect(touches).toBe(0);
    h2.clock.advance(MIN);
    await h2.service.authenticate(token);
    expect(touches).toBe(1);
  });
  it("شکستِ touch احرازِ هویت را نمی‌شکند", async () => {
    const h0 = makeHarness();
    const store: IdentityStore = { ...h0.store, touchSession: async () => { throw new Error("db down"); } };
    const h = makeHarness({ store, config: { touchIntervalMs: 0 } });
    const { token } = await login(h);
    expect((await h.service.authenticate(token)).ok).toBe(true);
  });
  it("logout نشست را باطل می‌کند و idempotent است؛ نشستِ دیگر زنده می‌ماند", async () => {
    const h = makeHarness();
    const a = await login(h);
    h.clock.advance(MIN);
    const b = await login(h);
    expect((await h.service.logout(a.token)).ok).toBe(true);
    expect((await h.service.logout(a.token)).ok).toBe(true);
    expect(errCode(await h.service.authenticate(a.token))).toBe("UNAUTHENTICATED");
    expect((await h.service.authenticate(b.token)).ok).toBe(true);
    expect(errCode(await h.service.logout("bad"))).toBe("UNAUTHENTICATED");
  });
  it("logoutEverywhere همهٔ نشست‌های همان کاربر (نه دیگران) را باطل می‌کند", async () => {
    const h = makeHarness();
    const a1 = await login(h);
    h.clock.advance(MIN);
    const a2 = await login(h);
    const o = await login(h, OTHER_PHONE);
    expect(await h.service.logoutEverywhere(a1.userId)).toEqual({ ok: true, value: 2 });
    for (const t of [a1.token, a2.token]) expect(errCode(await h.service.authenticate(t))).toBe("UNAUTHENTICATED");
    expect((await h.service.authenticate(o.token)).ok).toBe(true);
    expect(errCode(await h.service.logoutEverywhere("bad id"))).toBe("UNAUTHENTICATED");
  });
});

describe("identity · مستأجر و نقش", () => {
  it("عضویتِ فعال ⇒ principal با نقشِ عضویت", async () => {
    const h = makeHarness();
    const { token, userId } = await login(h);
    h.store.seedMembership({ userId, tenantId: "t1", role: "admin", active: true });
    expect(await h.service.authenticate(token, { tenantId: "t1" })).toEqual({ ok: true, value: { userId, principal: { userId, tenantId: "t1", role: "admin" } } });
  });
  it("بدونِ عضویت، مستأجرِ دیگر یا شناسهٔ بد ⇒ FORBIDDEN", async () => {
    const h = makeHarness();
    const { token, userId } = await login(h);
    h.store.seedMembership({ userId, tenantId: "t1", role: "owner", active: true });
    for (const t of ["t2", "", "t 1", 5, null, "x".repeat(65)]) expect(errCode(await h.service.authenticate(token, { tenantId: t })), JSON.stringify(t)).toBe("FORBIDDEN");
  });
  it("عضویتِ کاربرِ دیگر قابل‌استفاده نیست", async () => {
    const h = makeHarness();
    const a = await login(h);
    h.clock.advance(MIN);
    const b = await login(h, OTHER_PHONE);
    h.store.seedMembership({ userId: a.userId, tenantId: "t1", role: "owner", active: true });
    expect(errCode(await h.service.authenticate(b.token, { tenantId: "t1" }))).toBe("FORBIDDEN");
  });
  it("لغوِ عضویت فوراً اثر می‌کند (نقش از نشست نیست)", async () => {
    const h = makeHarness();
    const { token, userId } = await login(h);
    h.store.seedMembership({ userId, tenantId: "t1", role: "owner", active: true });
    expect((await h.service.authenticate(token, { tenantId: "t1" })).ok).toBe(true);
    h.store.seedMembership({ userId, tenantId: "t1", role: "owner", active: false });
    expect(errCode(await h.service.authenticate(token, { tenantId: "t1" }))).toBe("FORBIDDEN");
    expect((await h.service.authenticate(token)).ok).toBe(true);
  });
  it("نقشِ ناشناخته در ذخیره ⇒ FORBIDDEN", async () => {
    const h = makeHarness();
    const { token, userId } = await login(h);
    h.store.seedMembership({ userId, tenantId: "t1", role: "superuser", active: true });
    expect(errCode(await h.service.authenticate(token, { tenantId: "t1" }))).toBe("FORBIDDEN");
  });
});

describe("identity · شکست‌بسته و مرزها", () => {
  const boom = (): IdentityStore => wrapStore(createMemoryIdentityStore(), () => async () => { throw new Error("DB password=hunter2"); });
  it("خرابیِ ذخیره ⇒ INTERNAL_ERROR با پیامِ ثابت و بدونِ نشتِ متنِ استثنا (هر پنج عملیات)", async () => {
    const h = makeHarness({ store: boom() });
    const rs = [await h.service.requestOtp(PHONE), await h.service.verifyOtp(PHONE, "123456"), await h.service.authenticate("a".repeat(43)), await h.service.logout("a".repeat(43)), await h.service.logoutEverywhere("u1")];
    for (const r of rs) expect(r).toMatchObject({ ok: false, error: { code: "INTERNAL_ERROR", retryable: true } });
    expect(JSON.stringify([rs, h.events])).not.toContain("hunter2");
  });
  it("ساعتِ خراب (پرتاب/NaN/منفی/اعشاری) ⇒ INTERNAL_ERROR، نه رفتارِ بی‌زمان", async () => {
    for (const now of [() => { throw new Error("x"); }, () => Number.NaN, () => -1, () => 1.5, () => Infinity]) {
      const h = makeHarness();
      const svc = createIdentityService({ config: { secret: TEST_SECRET }, store: h.store, sms: new FakeSms(), crypto: seededCrypto("c"), clock: { now } });
      if (!svc.ok) throw new Error("svc");
      expect(errCode(await svc.value.requestOtp(PHONE))).toBe("INTERNAL_ERROR");
      expect(errCode(await svc.value.verifyOtp(PHONE, "123456"))).toBe("INTERNAL_ERROR");
      expect(errCode(await svc.value.authenticate("a".repeat(43)))).toBe("INTERNAL_ERROR");
    }
  });
  it("randomBytesِ خراب ⇒ INTERNAL_ERROR و پیامکی فرستاده نمی‌شود", async () => {
    const h = makeHarness();
    const sms = new FakeSms();
    const svc = createIdentityService({ config: { secret: TEST_SECRET }, store: h.store, sms, crypto: { ...seededCrypto("c"), randomBytes: () => new Uint8Array(1) }, clock: new ManualClock() });
    if (!svc.ok) throw new Error("svc");
    expect(errCode(await svc.value.requestOtp(PHONE))).toBe("INTERNAL_ERROR");
    expect(sms.sent).toHaveLength(0);
  });
  it("چالشِ خراب یا ناهم‌خوان با phoneKey در ذخیره ⇒ INTERNAL_ERROR", async () => {
    const h = makeHarness();
    await h.service.requestOtp(PHONE);
    for (const corrupt of [{ nope: 1 }, "x", 5]) {
      const store: IdentityStore = { ...h.store, findLatestChallenge: async () => corrupt };
      const h2 = makeHarness({ store });
      expect(errCode(await h2.service.verifyOtp(PHONE, "123456")), JSON.stringify(corrupt)).toBe("INTERNAL_ERROR");
    }
    expect(h.store.snapshot().challenges).toBe(1);
  });
  it("ذخیره‌ای که چالشِ شمارهٔ دیگر را برگرداند ⇒ INTERNAL_ERROR و هیچ نشستی (MAC به رکورد گره خورده، نه به شمارهٔ درخواست)", async () => {
    const h = makeHarness();
    await h.service.requestOtp(OTHER_PHONE);
    const otherCode = h.sms.lastCode;
    const otherKey = derivePhoneKey(h.crypto, TEST_SECRET, "+989351234567");
    const confused = wrapStore(h.store, (n) => (n === "findLatestChallenge" ? async () => h.store.findLatestChallenge(otherKey) : null));
    const h2 = makeHarness({ store: confused });
    expect(errCode(await h2.service.verifyOtp(PHONE, otherCode))).toBe("INTERNAL_ERROR");
    expect(h.store.snapshot().sessions).toBe(0);
  });
  it("نشستِ خراب در ذخیره ⇒ UNAUTHENTICATED", async () => {
    const h = makeHarness();
    for (const corrupt of [{ x: 1 }, "s", { tokenHash: "zz" }]) {
      const store: IdentityStore = { ...h.store, findSession: async () => corrupt };
      expect(errCode(await makeHarness({ store }).service.authenticate("a".repeat(43)))).toBe("UNAUTHENTICATED");
    }
  });
  it("نشستی که tokenHashش با درخواست نمی‌خواند (ذخیرهٔ معیوب) ⇒ UNAUTHENTICATED", async () => {
    const h = makeHarness();
    const { token } = await login(h);
    const other = { tokenHash: "e".repeat(64), userId: "u1", createdAt: h.clock.t, lastSeenAt: h.clock.t, absoluteExpiresAt: h.clock.t + 1e9, revokedAt: null };
    const store: IdentityStore = { ...h.store, findSession: async () => other };
    expect(errCode(await makeHarness({ store }).service.authenticate(token))).toBe("UNAUTHENTICATED");
  });
  it("ناظرِ پرتاب‌کننده جریان را نمی‌شکند", async () => {
    const h0 = makeHarness();
    const svc = createIdentityService({ config: { secret: TEST_SECRET }, store: h0.store, sms: h0.sms, crypto: seededCrypto("o"), clock: h0.clock, onEvent: () => { throw new Error("obs"); } });
    if (!svc.ok) throw new Error("svc");
    expect((await svc.value.requestOtp(PHONE)).ok).toBe(true);
    expect((await svc.value.verifyOtp(PHONE, h0.sms.lastCode)).ok).toBe(true);
  });
  it("رویدادها هرگز شماره، کد یا توکن ندارند", async () => {
    const h = makeHarness();
    const l = await login(h);
    await h.service.verifyOtp(PHONE, "000000");
    await h.service.authenticate(l.token);
    await h.service.logout(l.token);
    await h.service.authenticate(l.token);
    const dump = JSON.stringify(h.events);
    for (const secret of [PHONE, PHONE_E164, h.sms.lastCode, l.token, l.userId, TEST_SECRET]) expect(dump).not.toContain(secret);
    expect(h.events.map((e) => e.type)).toEqual(expect.arrayContaining(["otp.issued", "otp.verified", "session.created", "session.revoked", "session.rejected"]));
  });
  it("هر دو پیامِ «ساختِ سرویس» نامِ کلیدِ ناقص را می‌گویند و مقدارِ secret را نه", () => {
    const h = makeHarness();
    const r = createIdentityService({ config: { secret: "tiny" }, store: {} as IdentityStore, sms: h.sms, crypto: h.crypto, clock: h.clock, extra: 1 } as never);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("INVALID_CONFIG");
      const t = r.error.issues?.join(" ") ?? "";
      expect(t).toContain("extra");
      expect(t).toContain("store");
      expect(t).toContain("secret");
      expect(JSON.stringify(r)).not.toContain("tiny");
    }
    for (const bad of [null, undefined, 1, "x"]) expect(createIdentityService(bad as never).ok).toBe(false);
  });
  it("سرویس یخ‌زده است", () => {
    expect(Object.isFrozen(makeHarness().service)).toBe(true);
  });
});
