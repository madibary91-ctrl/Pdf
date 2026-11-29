/**
 * سرویسِ identity روی ذخیرهٔ PostgreSQL واقعی (ADR-0093): ادعاهایی که ADR-0092 فقط روی ذخیرهٔ تک‌رشته‌ایِ حافظه ثابت کرده بود
 * (یک‌بارمصرفیِ کد زیرِ رقابت، سقفِ تلاش، نرخ، ابطال، جداسازیِ مستأجر، بی‌نشتی) این‌جا روی PG و چند اتصالِ هم‌زمان تکرار می‌شود.
 * در tooling است چون به `test-kit`ِ identity (غیرِ صادرشده از رابط) نیاز دارد (قاعدهٔ ۳؛ همان الگوی قرارداد).
 */
import { afterAll, describe, expect, it } from "vitest";
import { authorize } from "../src/modules/identity";
import { PHONE, PHONE_E164, MIN, makeHarness, login, type Harness } from "../src/modules/identity/test-kit";
import { dbDescribe, openPgIdentityStore, type TestIdentityStore } from "../src/modules/identity-store-pg/test-db";

dbDescribe("identity سرتاسری روی PostgreSQL", () => {
  const opened: TestIdentityStore[] = [];
  afterAll(async () => {
    for (const h of opened) await h.dispose();
  });
  async function setup(config: Record<string, unknown> = {}, seed = "pg-seed"): Promise<{ pg: TestIdentityStore; h: Harness }> {
    const pg = await openPgIdentityStore({ poolSize: 20 });
    opened.push(pg);
    return { pg, h: makeHarness({ store: pg.store, config, seed }) };
  }
  const count = async (pg: TestIdentityStore, table: string): Promise<number> => ((await pg.raw(`SELECT count(*)::int AS n FROM {{s}}.identity_${table}`))[0] as { n: number }).n;

  it("ورودِ کامل: کد ← نشست ← مستأجر/نقش از عضویتِ زنده ← ابطالِ فوری با لغو/غیرفعال‌سازی ← خروج", async () => {
    const { pg, h } = await setup();
    const { token, userId, isNewUser } = await login(h);
    expect(isNewUser).toBe(true);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const raw = await pg.raw(`SELECT token_hash FROM {{s}}.identity_sessions`);
    expect(raw).toHaveLength(1);
    expect(JSON.stringify(await pg.raw(`SELECT * FROM {{s}}.identity_sessions`))).not.toContain(token); // فقط هش
    expect(await h.service.authenticate(token)).toMatchObject({ ok: true, value: { userId, principal: null } }); // بی‌مستأجر: فقط اصالت
    expect(await h.service.authenticate(token, { tenantId: "t_1" })).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } }); // بی‌عضویت ⇒ رد
    await pg.raw(`INSERT INTO {{s}}.identity_memberships VALUES ($1, 't_1', 'member', true)`, [userId]);
    const a = await h.service.authenticate(token, { tenantId: "t_1" });
    expect(a).toMatchObject({ ok: true, value: { principal: { userId, tenantId: "t_1", role: "member" } } });
    if (!a.ok) return;
    expect(authorize(a.value.principal, "data:write", { tenantId: "t_1" }).ok).toBe(true);
    expect(authorize(a.value.principal, "tenant:manage", { tenantId: "t_1" })).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(authorize(a.value.principal, "data:read", { tenantId: "t_2" })).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    await pg.raw(`UPDATE {{s}}.identity_memberships SET active = false WHERE user_id = $1`, [userId]);
    expect(await h.service.authenticate(token, { tenantId: "t_1" })).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } }); // غیرفعال ⇒ فوراً رد
    await pg.raw(`UPDATE {{s}}.identity_memberships SET active = true, role = 'martian' WHERE user_id = $1`, [userId]);
    expect(await h.service.authenticate(token, { tenantId: "t_1" })).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } }); // نقشِ ناشناخته ⇒ رد
    expect(await h.service.logout(token)).toEqual({ ok: true, value: true });
    expect(await h.service.authenticate(token)).toMatchObject({ ok: false, error: { code: "UNAUTHENTICATED" } });
    expect((await h.service.verifyOtp(PHONE, h.sms.lastCode)).ok).toBe(false); // کدِ مصرف‌شده دوباره کار نمی‌کند
  });

  it("سه تأییدِ هم‌زمانِ کدِ درست ⇒ دقیقاً یک نشست (روی PG)؛ دو تای دیگر CONFLICT/ردشده", async () => {
    const { pg, h } = await setup();
    expect((await h.service.requestOtp(PHONE)).ok).toBe(true);
    const code = h.sms.lastCode;
    const results = await Promise.all([1, 2, 3].map(() => h.service.verifyOtp(PHONE, code)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    for (const r of results.filter((x) => !x.ok)) expect(r).toMatchObject({ ok: false, error: { code: expect.stringMatching(/^(CONFLICT|INVALID_CODE)$/) } });
    expect(await count(pg, "sessions")).toBe(1);
    expect(await count(pg, "users")).toBe(1);
  });

  it("۱۲ تأییدِ هم‌زمانِ کدِ درست روی ۸ اتصال: باز هم یک نشست و یک کاربر؛ چالش consumed با version=۲", async () => {
    const { pg, h } = await setup();
    await h.service.requestOtp(PHONE);
    const code = h.sms.lastCode;
    const results = await Promise.all(Array.from({ length: 12 }, () => h.service.verifyOtp(PHONE, code)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await count(pg, "sessions")).toBe(1);
    expect(await pg.raw(`SELECT status, version::text AS v FROM {{s}}.identity_challenges`)).toEqual([{ status: "consumed", v: "2" }]);
  });

  it("طوفانِ ۳۰ حدسِ نادرستِ هم‌زمان: attempts ≤ سقف و هر برندهٔ CAS دقیقاً یک تلاش و یک نسخه می‌شمارد", async () => {
    const { pg, h } = await setup();
    await h.service.requestOtp(PHONE);
    const real = h.sms.lastCode;
    const wrong = real === "000000" ? "000001" : "000000";
    const results = await Promise.all(Array.from({ length: 30 }, () => h.service.verifyOtp(PHONE, wrong)));
    expect(results.every((r) => !r.ok)).toBe(true);
    const row = (await pg.raw(`SELECT attempts, version::text AS v, status FROM {{s}}.identity_challenges`))[0] as { attempts: number; v: string; status: string };
    expect(row.attempts).toBeGreaterThanOrEqual(1);
    expect(row.attempts).toBeLessThanOrEqual(5);
    expect(Number(row.v) - 1).toBe(row.attempts); // هر تلاشِ شمرده‌شده دقیقاً یک نسخه
    expect(row.status).toBe(row.attempts >= 5 ? "locked" : "active");
  });

  it("پس از ۵ حدسِ نادرستِ پشت‌سرهم قفل می‌شود و کدِ درست هم رد می‌شود (روی PG)", async () => {
    const { pg, h } = await setup();
    await h.service.requestOtp(PHONE);
    const real = h.sms.lastCode;
    const wrong = real === "000000" ? "000001" : "000000";
    for (let i = 0; i < 5; i += 1) expect((await h.service.verifyOtp(PHONE, wrong)).ok).toBe(false);
    expect(await h.service.verifyOtp(PHONE, real)).toMatchObject({ ok: false, error: { code: "TOO_MANY_ATTEMPTS" } });
    expect(await pg.raw(`SELECT status, attempts FROM {{s}}.identity_challenges`)).toEqual([{ status: "locked", attempts: 5 }]);
    expect(await count(pg, "sessions")).toBe(0);
  });

  it("نرخِ صدور از جدولِ چالش‌ها محاسبه می‌شود: فاصله، سقفِ پنجره، و بازشدنِ پنجره", async () => {
    const { h } = await setup();
    expect((await h.service.requestOtp(PHONE)).ok).toBe(true);
    expect(await h.service.requestOtp(PHONE)).toMatchObject({ ok: false, error: { code: "RATE_LIMITED" } }); // فاصلهٔ ۶۰ثانیه
    for (let i = 0; i < 4; i += 1) {
      h.clock.advance(61_000);
      expect((await h.service.requestOtp(PHONE)).ok).toBe(true);
    }
    h.clock.advance(61_000);
    expect(await h.service.requestOtp(PHONE)).toMatchObject({ ok: false, error: { code: "RATE_LIMITED" } }); // ۶امین در یک ساعت
    h.clock.advance(60 * MIN);
    expect((await h.service.requestOtp(PHONE)).ok).toBe(true);
  });

  it("فقط آخرین چالش معتبر است: کدِ صدورِ قبلی پس از صدورِ تازه کار نمی‌کند", async () => {
    const { h } = await setup();
    await h.service.requestOtp(PHONE);
    const first = h.sms.lastCode;
    h.clock.advance(61_000);
    await h.service.requestOtp(PHONE);
    const second = h.sms.lastCode;
    expect(first).not.toBe(second);
    expect((await h.service.verifyOtp(PHONE, first)).ok).toBe(false);
    expect((await h.service.verifyOtp(PHONE, second)).ok).toBe(true);
  });

  it("پیامکِ ناموفق: چالش void در پایگاه می‌ماند و در نرخ شمرده می‌شود؛ کدِ نرسیده کار نمی‌کند", async () => {
    const { pg, h } = await setup();
    h.sms.mode = "fail";
    expect(await h.service.requestOtp(PHONE)).toMatchObject({ ok: false, error: { code: "SMS_UNAVAILABLE" } });
    expect(await pg.raw(`SELECT status, version::text AS v FROM {{s}}.identity_challenges`)).toEqual([{ status: "void", v: "2" }]);
    expect((await h.service.verifyOtp(PHONE, h.sms.attempts[0])).ok).toBe(false);
    h.sms.mode = "ok";
    expect(await h.service.requestOtp(PHONE)).toMatchObject({ ok: false, error: { code: "RATE_LIMITED" } });
  });

  it("ابطالِ همه: logoutEverywhere همهٔ نشست‌های زندهٔ همان کاربر را می‌بندد و دیگری دست‌نخورده می‌ماند", async () => {
    const { h } = await setup();
    const a = await login(h);
    h.clock.advance(61_000);
    const a2 = await login(h);
    expect(a2.userId).toBe(a.userId);
    expect(a2.isNewUser).toBe(false);
    const b = await login(h, "09351234567");
    expect(await h.service.logoutEverywhere(a.userId)).toEqual({ ok: true, value: 2 });
    expect((await h.service.authenticate(a.token)).ok).toBe(false);
    expect((await h.service.authenticate(a2.token)).ok).toBe(false);
    expect((await h.service.authenticate(b.token)).ok).toBe(true);
  });

  it("ماندگاری: فرایندِ دیگر (استخرِ تازه، همان پایگاه) نشست را می‌شناسد؛ بی‌کاری با touch در پایگاه ثبت می‌شود", async () => {
    const { pg, h } = await setup();
    const { token } = await login(h);
    h.clock.advance(2 * MIN);
    expect((await h.service.authenticate(token)).ok).toBe(true); // touch (فاصلهٔ ۶۰ثانیه گذشته)
    const seen = (await pg.raw(`SELECT last_seen_at_ms::text AS t FROM {{s}}.identity_sessions`))[0] as { t: string };
    expect(Number(seen.t)).toBe(h.clock.now());
    const second = await pg.reopen();
    const h2 = makeHarness({ store: second.store, seed: "pg-seed-2" });
    expect((await h2.service.authenticate(token)).ok).toBe(true); // ساعتِ h2 همان ۱۷۰۰۰۰۰۰۰۰۰۰۰۰ ثابت است
    await second.close();
  });

  it("بی‌نشتی: خرابیِ ذخیره (جدولِ نشست‌ها ناپدید) ⇒ INTERNAL_ERRORِ ثابت؛ شماره/کد/توکن/نام جدول در نتیجه و رویدادها نیست", async () => {
    const { pg, h } = await setup();
    await h.service.requestOtp(PHONE);
    const code = h.sms.lastCode;
    await pg.raw(`ALTER TABLE {{s}}.identity_sessions RENAME TO identity_sessions_gone`);
    const r = await h.service.verifyOtp(PHONE, code);
    expect(r).toMatchObject({ ok: false, error: { code: "INTERNAL_ERROR" } });
    const dump = JSON.stringify({ r, events: h.events });
    for (const secret of [PHONE, PHONE_E164, PHONE_E164.slice(3), code, "identity_sessions", "relation", "INSERT", "postgres", "password"]) expect(dump).not.toContain(secret);
  });

  it("شناسهٔ کاربرِ دو شمارهٔ جدا جداست و عضویتِ یک کاربر برای دیگری هرگز دیده نمی‌شود", async () => {
    const { pg, h } = await setup();
    const a = await login(h);
    const b = await login(h, "09351234567");
    expect(a.userId).not.toBe(b.userId);
    await pg.raw(`INSERT INTO {{s}}.identity_memberships VALUES ($1, 't_1', 'owner', true)`, [a.userId]);
    expect(await h.service.authenticate(a.token, { tenantId: "t_1" })).toMatchObject({ ok: true, value: { principal: { role: "owner" } } });
    expect(await h.service.authenticate(b.token, { tenantId: "t_1" })).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
  });
});
