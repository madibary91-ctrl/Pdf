/**
 * rate-store-pg × identity-ratelimit روی PostgreSQL واقعی (ADR-0099): (۱) پورتِ ساختاریِ ذخیره با `tsc` و اجرا با پورتِ محدودکننده
 * سازگار است؛ (۲) ذخیرهٔ PG و ذخیرهٔ حافظه در هر دنبالهٔ عملیات **عیناً یکسان** رفتار می‌کنند؛ (۳) دو «نمونهٔ سرور» با استخرِ جدا
 * یک سطل را مشترک می‌شمارند و از ری‌استارت جان به در می‌برند (آنچه ذخیرهٔ حافظه نمی‌تواند).
 * ماژول‌ها یکدیگر را عمیق import نمی‌کنند؛ این‌جا مجازِ تست است.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMemoryRateStore, createRateLimiter, LIMITS } from "../src/modules/identity-ratelimit";
import type { RateStore } from "../src/modules/identity-ratelimit";
import { STORE_LIMITS } from "../src/modules/rate-store-pg";
import type { PgRateStore } from "../src/modules/rate-store-pg";
import { dbDescribe, makeClock, openPgRateStore, type TestRateStore } from "../src/modules/rate-store-pg/test-kit";

/** قفلِ زمانِ کامپایلِ سازگاریِ ساختاری: اگر پورت‌ها واگرا شوند `tsc` قرمز می‌شود. */
const asPort = (s: PgRateStore): RateStore => s;
const asPg = (s: RateStore): Pick<PgRateStore, "read" | "swap"> => s;
void asPg;

it("بودجهٔ کلید: بلندترین کلیدِ محدودکننده در سقفِ کلیدِ ذخیره می‌ماند", () => {
  const longestRule = 32; // RULE_RE: حداکثر ۳۲ نویسه
  expect("rl1|".length + longestRule + 1 + LIMITS.subjectMax).toBeLessThanOrEqual(STORE_LIMITS.keyMax);
});

/** PRNG قطعی تا شکستِ احتمالی بازتولیدپذیر باشد. */
function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

dbDescribe("rate-store-pg · هم‌ارزی با ذخیرهٔ حافظه (دنبالهٔ تصادفیِ قطعی)", () => {
  let h: TestRateStore;
  beforeAll(async () => {
    h = await openPgRateStore();
  });
  afterAll(async () => {
    await h.dispose();
  });

  it.each([1, 2, 3, 4])("seed %i: ۴۰۰ گام read/swap/پرشِ ساعت، خروجیِ هر گام برابر", async (seed) => {
    const clock = makeClock(1_000);
    const mem = createMemoryRateStore({ clock });
    if (!mem.ok) throw new Error("mem");
    const pg = await openPgRateStore({ clock, schema: undefined });
    try {
      const rnd = prng(seed);
      const keys = ["rl1|a|1", "rl1|a|2", "rl1|b|1", "k", "ключ😀"];
      const last = new Map<string, number | null>();
      for (let step = 0; step < 400; step++) {
        const key = keys[Math.floor(rnd() * keys.length)] as string;
        const roll = rnd();
        if (roll < 0.15) {
          clock.advance(Math.floor(rnd() * 40));
        } else if (roll < 0.45) {
          expect(await pg.store.read(key), `read#${step}`).toBe(await mem.value.read(key));
        } else {
          const memCur = await mem.value.read(key);
          const pick = rnd();
          const expected = pick < 0.5 ? memCur : pick < 0.65 ? null : pick < 0.8 ? (last.get(key) ?? 0) : Math.floor(rnd() * 20);
          const next = Math.floor(rnd() * 1000);
          const exp = clock.now() + Math.floor(rnd() * 60) - 5; // گاهی از پیش منقضی
          const expiresAt = Math.max(0, exp);
          const a = await pg.store.swap(key, expected, next, expiresAt);
          const b = await mem.value.swap(key, expected, next, expiresAt);
          expect(a, `swap#${step}`).toBe(b);
          if (b) last.set(key, next);
        }
      }
      for (const k of keys) expect(await pg.store.read(k), `final ${k}`).toBe(await mem.value.read(k));
    } finally {
      await pg.dispose();
    }
  });
});

dbDescribe("rate-store-pg × محدودکننده · چند نمونه و ری‌استارت", () => {
  const RULES = { "otp-ip": { burst: 3, refillMs: 60_000 } } as const;
  const mkLimiter = (store: PgRateStore, clock: { now: () => number }) => {
    const l = createRateLimiter({ store: asPort(store), clock, rules: RULES });
    if (!l.ok) throw new Error(l.issues.join("|"));
    return l.value;
  };

  it("دو نمونه با استخرِ جدا: سطلِ مشترک؛ ۳ مجاز، چهارمی (از هر نمونه) ۴۲۹ با Retry-After درست؛ با زمان باز می‌شود", async () => {
    const h = await openPgRateStore();
    try {
      const a = await h.reopen();
      const b = await h.reopen();
      const la = mkLimiter(a.store, h.clock);
      const lb = mkLimiter(b.store, h.clock);
      const order = [la, lb, la, lb, la, lb];
      const out = [];
      for (const l of order) out.push(await l.check("otp-ip", "v4:9.9.9.9"));
      expect(out.slice(0, 3).every((d) => d.allowed)).toBe(true);
      expect(out.slice(3)).toEqual([
        { allowed: false, reason: "limited", retryAfterSec: 60 },
        { allowed: false, reason: "limited", retryAfterSec: 60 },
        { allowed: false, reason: "limited", retryAfterSec: 60 },
      ]);
      expect((await lb.check("otp-ip", "v4:8.8.8.8")).allowed).toBe(true); // IPِ دیگر آزاد
      h.clock.advance(60_000);
      expect((await lb.check("otp-ip", "v4:9.9.9.9")).allowed).toBe(true);
      expect((await la.check("otp-ip", "v4:9.9.9.9")).allowed).toBe(false);
      await a.close();
      await b.close();
    } finally {
      await h.dispose();
    }
  });

  it("هم‌زمانیِ واقعیِ دو نمونه: هرگز بیش از burst مجاز نمی‌شود (۸ دور × ۱۲ درخواستِ هم‌زمان)", async () => {
    const h = await openPgRateStore();
    try {
      const a = await h.reopen();
      const b = await h.reopen();
      const la = mkLimiter(a.store, h.clock);
      const lb = mkLimiter(b.store, h.clock);
      let totalAllowed = 0;
      for (let round = 0; round < 8; round++) {
        const subject = `v4:7.7.7.${round}`;
        const ds = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 === 0 ? la : lb).check("otp-ip", subject)));
        const allowed = ds.filter((d) => d.allowed).length;
        expect(allowed, `round ${round}`).toBeLessThanOrEqual(3);
        expect(allowed, `round ${round}`).toBeGreaterThanOrEqual(1);
        // هر تصمیم یکی از سه حالتِ بسته است؛ «ندانستم» هرگز مجاز نیست
        for (const d of ds) expect(["limited", "unavailable", undefined]).toContain(d.allowed ? undefined : d.reason);
        totalAllowed += allowed;
      }
      expect(totalAllowed).toBeGreaterThanOrEqual(8);
      await a.close();
      await b.close();
    } finally {
      await h.dispose();
    }
  });

  it("ری‌استارتِ فرایند سقف را صفر نمی‌کند (ذخیرهٔ حافظه می‌کرد)", async () => {
    const h = await openPgRateStore();
    try {
      const l1 = mkLimiter(h.store, h.clock);
      for (let i = 0; i < 3; i++) expect((await l1.check("otp-ip", "v4:5.5.5.5")).allowed).toBe(true);
      expect((await l1.check("otp-ip", "v4:5.5.5.5")).allowed).toBe(false);
      const restarted = await h.reopen();
      const l2 = mkLimiter(restarted.store, h.clock);
      expect(await l2.check("otp-ip", "v4:5.5.5.5")).toEqual({ allowed: false, reason: "limited", retryAfterSec: 60 });
      await restarted.close();

      const mem = createMemoryRateStore({ clock: h.clock });
      if (!mem.ok) throw new Error("mem");
      const lm = createRateLimiter({ store: mem.value, clock: h.clock, rules: RULES });
      if (!lm.ok) throw new Error("lm");
      expect((await lm.value.check("otp-ip", "v4:5.5.5.5")).allowed).toBe(true); // مقایسه: حافظهٔ نو = سقفِ نو
    } finally {
      await h.dispose();
    }
  });

  it("خرابیِ پایگاه ⇒ unavailable (شکست‌بسته)، نه مجاز؛ بی‌نشتِ IP در رویداد", async () => {
    const h = await openPgRateStore();
    try {
      const events: unknown[] = [];
      const dead = await h.reopen();
      await dead.close(); // استخرِ بسته ⇒ هر عملیات می‌پرتابد
      const l = createRateLimiter({ store: asPort(dead.store), clock: h.clock, rules: RULES, onEvent: (e) => events.push(e) });
      if (!l.ok) throw new Error("l");
      const d = await l.value.check("otp-ip", "v4:203.0.113.5");
      expect(d).toEqual({ allowed: false, reason: "unavailable" });
      expect(JSON.stringify(events)).not.toContain("203.0.113.5");
      expect(events).toContainEqual({ type: "ratelimit.store-failed", rule: "otp-ip" });
    } finally {
      await h.dispose();
    }
  });

  it("ساعتِ آینده‌ی عجیبِ یک نمونه (مقدارِ ذخیره در آینده): نمونهٔ دیگر آن را ترمیم می‌کند و قفلِ بلندمدت نمی‌ماند", async () => {
    const h = await openPgRateStore();
    try {
      const skewed = { now: () => h.clock.now() + 3_600_000 }; // نمونهٔ A یک ساعت جلوست
      const a = await h.reopen();
      const b = await h.reopen();
      const la = mkLimiter(a.store, skewed);
      const lb = mkLimiter(b.store, h.clock);
      for (let i = 0; i < 3; i++) await la.check("otp-ip", "v4:6.6.6.6");
      // برای B مقدارِ ذخیره حدودِ یک ساعت جلوتر است ⇒ ترمیم و نوشتن؛ در بدترین حالت یک سطلِ کامل (≤ burst×refill) منتظر می‌ماند
      const d = await lb.check("otp-ip", "v4:6.6.6.6");
      if (!d.allowed && d.reason === "limited") expect(d.retryAfterSec).toBeLessThanOrEqual(180);
      h.clock.advance(180_000);
      expect((await lb.check("otp-ip", "v4:6.6.6.6")).allowed).toBe(true);
      await a.close();
      await b.close();
    } finally {
      await h.dispose();
    }
  });
});
