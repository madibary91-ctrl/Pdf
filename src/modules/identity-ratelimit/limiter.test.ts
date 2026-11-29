import { describe, expect, it } from "vitest";
import { createRateLimiter, LIMITS, isValidSubject } from "./limiter";
import { createMemoryRateStore } from "./memory-store";
import type { Decision, LimiterConfig, RateEvent, RateLimiter, RateStore } from "./types";

const SEC = 1000;
const clockAt = (start = 1_700_000_000_000) => {
  let t = start;
  return { now: () => t, advance: (ms: number) => void (t += ms), set: (v: number) => void (t = v) };
};
function setup(rules: LimiterConfig["rules"] = { otp: { burst: 3, refillMs: 60 * SEC } }, over: Partial<LimiterConfig> = {}) {
  const clock = clockAt();
  const mem = createMemoryRateStore({ clock });
  if (!mem.ok) throw new Error("store");
  const events: RateEvent[] = [];
  const r = createRateLimiter({ store: mem.value, clock, rules, onEvent: (e) => events.push(e), ...over });
  if (!r.ok) throw new Error(r.issues.join("|"));
  return { limiter: r.value, clock, store: mem.value, events };
}
const allowed = (d: Decision): number => (d.allowed ? d.remaining : -1);
const retry = (d: Decision): number => (!d.allowed && d.reason === "limited" ? d.retryAfterSec : -1);

describe("createRateLimiter · پیکربندی (شکست‌بسته)", () => {
  const clock = clockAt();
  const mem = createMemoryRateStore({ clock });
  const store: RateStore = mem.ok ? mem.value : (undefined as never);
  const ok = { store, clock, rules: { otp: { burst: 3, refillMs: 60_000 } } };
  const bad = (over: Record<string, unknown>) => createRateLimiter({ ...ok, ...over } as unknown as LimiterConfig);

  it("پیکربندیِ درست پذیرفته می‌شود و شیءِ منجمد می‌دهد", () => {
    const r = createRateLimiter(ok);
    expect(r.ok).toBe(true);
    if (r.ok) expect(Object.isFrozen(r.value)).toBe(true);
  });
  it.each([
    ["کلیدِ ناشناخته", { extra: 1 }],
    ["store ناقص", { store: { read: () => 1 } }],
    ["store نبود", { store: undefined }],
    ["clock ناقص", { clock: {} }],
    ["rules تهی", { rules: {} }],
    ["rules آرایه", { rules: [] }],
    ["rules نبود", { rules: undefined }],
    ["نامِ قاعدهٔ بزرگ‌حرف", { rules: { Otp: { burst: 1, refillMs: 1000 } } }],
    ["نامِ قاعده با |", { rules: { "a|b": { burst: 1, refillMs: 1000 } } }],
    ["نامِ قاعده خیلی بلند", { rules: { ["a".repeat(33)]: { burst: 1, refillMs: 1000 } } }],
    ["burst صفر", { rules: { otp: { burst: 0, refillMs: 1000 } } }],
    ["burst بیش از سقف", { rules: { otp: { burst: LIMITS.burst.max + 1, refillMs: 1000 } } }],
    ["burst اعشاری", { rules: { otp: { burst: 1.5, refillMs: 1000 } } }],
    ["refillMs کمتر از کف", { rules: { otp: { burst: 1, refillMs: 999 } } }],
    ["refillMs بیش از سقف", { rules: { otp: { burst: 1, refillMs: LIMITS.refillMs.max + 1 } } }],
    ["refillMs رشته", { rules: { otp: { burst: 1, refillMs: "1000" } } }],
    ["کلیدِ ناشناختهٔ سیاست", { rules: { otp: { burst: 1, refillMs: 1000, x: 1 } } }],
    ["سیاست null", { rules: { otp: null } }],
    ["maxAttempts صفر", { maxAttempts: 0 }],
    ["maxAttempts ۱۱", { maxAttempts: 11 }],
    ["onEvent غیرتابع", { onEvent: 5 }],
  ])("%s ⇒ رد", (_n, over) => {
    const r = bad(over);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.length).toBeGreaterThan(0);
  });
  it("بیش از ۳۲ قاعده رد؛ دقیقاً ۳۲ پذیرفته", () => {
    const mk = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`r${i}`, { burst: 1, refillMs: 1000 }]));
    expect(bad({ rules: mk(32) }).ok).toBe(true);
    expect(bad({ rules: mk(33) }).ok).toBe(false);
  });
  it("مرزهای مجاز پذیرفته می‌شوند", () => {
    expect(bad({ rules: { a: { burst: 1, refillMs: 1000 }, b: { burst: 1000, refillMs: 86_400_000 } }, maxAttempts: 10 }).ok).toBe(true);
    expect(bad({ maxAttempts: 1 }).ok).toBe(true);
  });
  it("پیکربندیِ غیرشیء ⇒ رد و پیامِ مسائل بی‌نشت", () => {
    for (const v of [null, undefined, 5, "x", []]) expect(createRateLimiter(v as never).ok).toBe(false);
  });
  it("متدهای پروتوتایپیِ store (کلاس) پذیرفته می‌شوند", () => {
    class S implements RateStore {
      read = async (): Promise<number | null> => null;
      async swap(): Promise<boolean> { return true; }
    }
    expect(createRateLimiter({ ...ok, store: new S() }).ok).toBe(true);
  });
});

describe("GCRA · رفتارِ دقیق", () => {
  it("burst درخواستِ پیاپی مجاز، بعدی ردّ؛ remaining نزولی است", async () => {
    const { limiter } = setup();
    expect(allowed(await limiter.check("otp", "v4:1.1.1.1"))).toBe(2);
    expect(allowed(await limiter.check("otp", "v4:1.1.1.1"))).toBe(1);
    expect(allowed(await limiter.check("otp", "v4:1.1.1.1"))).toBe(0);
    const d = await limiter.check("otp", "v4:1.1.1.1");
    expect(d).toEqual({ allowed: false, reason: "limited", retryAfterSec: 60 });
  });
  it("Retry-After دقیق و سقفِ ۱ ثانیه؛ با گذشتِ زمان کم می‌شود", async () => {
    const { limiter, clock } = setup();
    for (let i = 0; i < 3; i++) await limiter.check("otp", "s");
    expect(retry(await limiter.check("otp", "s"))).toBe(60);
    clock.advance(30 * SEC);
    expect(retry(await limiter.check("otp", "s"))).toBe(30);
    clock.advance(29 * SEC + 1);
    expect(retry(await limiter.check("otp", "s"))).toBe(1); // 999ms ⇒ ceil=1
  });
  it("پس از دقیقاً refillMs یک جا آزاد می‌شود، نه زودتر و نه بیشتر", async () => {
    const { limiter, clock } = setup();
    for (let i = 0; i < 3; i++) await limiter.check("otp", "s");
    clock.advance(60 * SEC - 1);
    expect((await limiter.check("otp", "s")).allowed).toBe(false);
    clock.advance(1);
    expect((await limiter.check("otp", "s")).allowed).toBe(true);
    expect((await limiter.check("otp", "s")).allowed).toBe(false);
  });
  it("ردّ‌ها وضعیت را تمدید نمی‌کنند (سیلِ درخواست بازیابی را به تأخیر نمی‌اندازد)", async () => {
    const { limiter, clock } = setup();
    for (let i = 0; i < 3; i++) await limiter.check("otp", "s");
    for (let i = 0; i < 50; i++) expect((await limiter.check("otp", "s")).allowed).toBe(false);
    clock.advance(60 * SEC);
    expect((await limiter.check("otp", "s")).allowed).toBe(true);
  });
  it("بیکاریِ طولانی بیش از burst اعتبار جمع نمی‌کند", async () => {
    const { limiter, clock } = setup();
    await limiter.check("otp", "s");
    clock.advance(10 * 24 * 3600 * SEC);
    for (let i = 0; i < 3; i++) expect((await limiter.check("otp", "s")).allowed).toBe(true);
    expect((await limiter.check("otp", "s")).allowed).toBe(false);
  });
  it("موضوع‌ها و قاعده‌ها از هم جدا هستند", async () => {
    const { limiter } = setup({ otp: { burst: 1, refillMs: 60 * SEC }, verify: { burst: 1, refillMs: 60 * SEC } });
    expect((await limiter.check("otp", "a")).allowed).toBe(true);
    expect((await limiter.check("otp", "a")).allowed).toBe(false);
    expect((await limiter.check("otp", "b")).allowed).toBe(true);
    expect((await limiter.check("verify", "a")).allowed).toBe(true);
  });
  it("کلیدِ ذخیره بدونِ ابهام ساخته می‌شود: قاعده|موضوع (موضوعِ دارای | با قاعدهٔ دیگر برخورد نمی‌کند)", async () => {
    const { limiter } = setup({ a: { burst: 1, refillMs: 1000 }, b: { burst: 1, refillMs: 1000 } });
    expect((await limiter.check("a", "b|x")).allowed).toBe(true);
    expect((await limiter.check("b", "x")).allowed).toBe(true);
  });
  it("burst=1 و refillMs=1000: یکی در ثانیه", async () => {
    const { limiter, clock } = setup({ r: { burst: 1, refillMs: 1000 } });
    expect((await limiter.check("r", "s")).allowed).toBe(true);
    expect(retry(await limiter.check("r", "s"))).toBe(1);
    clock.advance(1000);
    expect((await limiter.check("r", "s")).allowed).toBe(true);
  });
  it("پس از بازیابیِ جزئی remaining درست است", async () => {
    const { limiter, clock } = setup({ r: { burst: 4, refillMs: 10 * SEC } });
    for (let i = 0; i < 4; i++) await limiter.check("r", "s");
    clock.advance(20 * SEC);
    expect(allowed(await limiter.check("r", "s"))).toBe(1);
  });
  it("برگشتِ ساعت به عقب: مقدارِ ذخیره به یک سطلِ کامل کران می‌شود (قفلِ بی‌پایان ندارد)", async () => {
    const { limiter, clock } = setup();
    for (let i = 0; i < 3; i++) await limiter.check("otp", "s");
    clock.advance(-3600 * SEC);
    const d = await limiter.check("otp", "s");
    expect(d.allowed).toBe(false);
    expect(retry(d)).toBeLessThanOrEqual(60);
    clock.advance(60 * SEC);
    expect((await limiter.check("otp", "s")).allowed).toBe(true);
  });
  it("مقدارِ ذخیرهٔ آینده‌ی عجیب ترمیم می‌شود و بیش از یک سطلِ کامل قفل نمی‌کند", async () => {
    const { limiter, clock, store, events } = setup();
    expect(await store.swap("rl1|otp|s", null, clock.now() + 1e12, clock.now() + 1e12)).toBe(true);
    expect(retry(await limiter.check("otp", "s"))).toBe(60);
    expect(events).toContainEqual({ type: "ratelimit.state-repaired", rule: "otp" });
    clock.advance(60 * SEC);
    expect((await limiter.check("otp", "s")).allowed).toBe(true);
  });
  it("ترمیمِ ناموفق (باختِ CAS) دوباره می‌خواند؛ ترمیمِ دائماً ناموفق ⇒ unavailable", async () => {
    const clock = clockAt();
    const store: RateStore = { read: async () => clock.now() + 1e12, swap: async () => false };
    const r = createRateLimiter({ store, clock, rules: { otp: { burst: 3, refillMs: 60 * SEC } } });
    if (!r.ok) throw new Error("x");
    expect(await r.value.check("otp", "s")).toEqual({ allowed: false, reason: "unavailable" });
  });
  it("مقدارِ now+span+1 (یک میلی‌ثانیه بیش از مرز) ترمیم می‌شود؛ هر مقدارِ بیش از مرز، نه فقط دو برابرِ آن", async () => {
    const { limiter, clock, store, events } = setup();
    await store.swap("rl1|otp|s", null, clock.now() + 180 * SEC + 1, clock.now() + 180 * SEC + 1);
    expect(retry(await limiter.check("otp", "s"))).toBe(60);
    expect(events).toContainEqual({ type: "ratelimit.state-repaired", rule: "otp" });
  });
  it("مقدارِ کهنهٔ ذخیره (TAT < اکنون، ذخیره‌ای که دقیق منقضی نمی‌کند) مثلِ سطلِ کامل است نه اعتبارِ بیشتر", async () => {
    const clock = clockAt();
    const writes: number[] = [];
    const store: RateStore = { read: async () => clock.now() - 1_000_000, swap: async (_k, _e, next) => (writes.push(next), true) };
    const r = createRateLimiter({ store, clock, rules: { otp: { burst: 3, refillMs: 60 * SEC } } });
    if (!r.ok) throw new Error("x");
    expect(await r.value.check("otp", "s")).toEqual({ allowed: true, remaining: 2 });
    expect(writes).toEqual([clock.now() + 60 * SEC]);
  });
  it("مقدارِ دقیقاً now+span ترمیم نمی‌شود (مرز)", async () => {
    const { limiter, clock, store, events } = setup();
    await store.swap("rl1|otp|s", null, clock.now() + 180 * SEC, clock.now() + 180 * SEC);
    expect(retry(await limiter.check("otp", "s"))).toBe(60);
    expect(events.map((e) => e.type)).not.toContain("ratelimit.state-repaired");
  });
});

describe("ورودیِ نامعتبر ⇒ unavailable (هرگز مجاز) و بی‌دست‌زدن به ذخیره", () => {
  const spyStore = () => {
    const calls: string[] = [];
    const store: RateStore = { read: async (k) => (calls.push(`r:${k}`), null), swap: async (k) => (calls.push(`s:${k}`), true) };
    return { store, calls };
  };
  const mk = (store: RateStore, clock: { now: () => number } = clockAt()) => {
    const events: RateEvent[] = [];
    const r = createRateLimiter({ store, clock, rules: { otp: { burst: 3, refillMs: 60 * SEC } }, onEvent: (e) => events.push(e) });
    if (!r.ok) throw new Error("x");
    return { limiter: r.value, events };
  };
  it.each([
    ["قاعدهٔ ناشناخته", "nope", "s"],
    ["قاعدهٔ prototype", "constructor", "s"],
    ["قاعدهٔ __proto__", "__proto__", "s"],
    ["موضوعِ تهی", "otp", ""],
    ["موضوعِ ۲۰۱ نویسه", "otp", "x".repeat(201)],
    ["نویسهٔ کنترلی", "otp", "a\nb"],
    ["NUL", "otp", "a\u0000b"],
    ["U+2028", "otp", "a\u2028b"],
    ["غیررشته", "otp", 5 as never],
  ])("%s", async (_n, rule, subject) => {
    const { store, calls } = spyStore();
    const { limiter, events } = mk(store);
    expect(await limiter.check(rule, subject)).toEqual({ allowed: false, reason: "unavailable" });
    expect(calls).toEqual([]);
    expect(events).toEqual([{ type: "ratelimit.invalid-input" }]);
  });
  it("موضوعِ دقیقاً ۲۰۰ نویسه پذیرفته می‌شود", async () => {
    const { store } = spyStore();
    expect((await mk(store).limiter.check("otp", "x".repeat(200))).allowed).toBe(true);
    expect(isValidSubject("x".repeat(200))).toBe(true);
    expect(isValidSubject("x".repeat(201))).toBe(false);
  });
  it("ورودیِ checkAll: غیرآرایه/تهی/بیش از ۸ ⇒ unavailable", async () => {
    const { store, calls } = spyStore();
    const { limiter } = mk(store);
    for (const v of [null, undefined, "x", [], Array.from({ length: 9 }, () => ({ rule: "otp", subject: "s" }))]) {
      expect(await limiter.checkAll(v as never)).toEqual({ allowed: false, reason: "unavailable" });
    }
    expect(calls).toEqual([]);
    expect((await limiter.checkAll(Array.from({ length: 8 }, (_, i) => ({ rule: "otp", subject: `s${i}` })))).allowed).toBe(true);
  });
  it("عنصرِ خراب در checkAll (null/بی‌rule) ⇒ unavailable و نمی‌پرتابد", async () => {
    const { store } = spyStore();
    const { limiter } = mk(store);
    expect(await limiter.checkAll([null as never])).toEqual({ allowed: false, reason: "unavailable" });
    expect(await limiter.checkAll([{} as never])).toEqual({ allowed: false, reason: "unavailable" });
  });
  it.each([[Number.NaN], [-1], [1.5], [Number.POSITIVE_INFINITY], ["1" as never]])("ساعتِ نامعتبر %s ⇒ unavailable بی‌دست‌زدن به ذخیره", async (t) => {
    const { store, calls } = spyStore();
    const { limiter, events } = mk(store, { now: () => t } as never);
    expect(await limiter.check("otp", "s")).toEqual({ allowed: false, reason: "unavailable" });
    expect(calls).toEqual([]);
    expect(events).toEqual([{ type: "ratelimit.clock-invalid" }]);
  });
  it("ساعتِ پرتابگر ⇒ unavailable", async () => {
    const { store } = spyStore();
    const { limiter } = mk(store, { now: () => { throw new Error("boom-secret"); } });
    expect(await limiter.check("otp", "s")).toEqual({ allowed: false, reason: "unavailable" });
  });
});

describe("خرابیِ ذخیره ⇒ شکست‌بسته و بی‌نشت", () => {
  const run = async (store: RateStore) => {
    const events: RateEvent[] = [];
    const r = createRateLimiter({ store, clock: clockAt(), rules: { otp: { burst: 3, refillMs: 60 * SEC } }, onEvent: (e) => events.push(e) });
    if (!r.ok) throw new Error("x");
    return { d: await r.value.check("otp", "09123456789"), events };
  };
  it("read می‌پرتابد", async () => {
    const { d, events } = await run({ read: async () => { throw new Error("pg://user:pass@host 09123456789"); }, swap: async () => true });
    expect(d).toEqual({ allowed: false, reason: "unavailable" });
    expect(events).toEqual([{ type: "ratelimit.store-failed", rule: "otp" }]);
    expect(JSON.stringify(events)).not.toMatch(/pass|0912|pg:/);
  });
  it("swap می‌پرتابد", async () => {
    const { d } = await run({ read: async () => null, swap: async () => { throw new Error("x"); } });
    expect(d).toEqual({ allowed: false, reason: "unavailable" });
  });
  it("read همگام می‌پرتابد (نه Promise)", async () => {
    const { d } = await run({ read: () => { throw new Error("x"); }, swap: async () => true });
    expect(d).toEqual({ allowed: false, reason: "unavailable" });
  });
  it.each([[Number.NaN], [-5], [1.5], ["7"], [Number.POSITIVE_INFINITY], [{}]])("مقدارِ خرابِ خوانده‌شده %s ⇒ unavailable", async (v) => {
    const { d } = await run({ read: async () => v as never, swap: async () => true });
    expect(d).toEqual({ allowed: false, reason: "unavailable" });
  });
  it("فقط `true`ِ دقیق «برد» است؛ مقدارِ truthyِ دیگر باخت حساب می‌شود (شکست‌بسته)", async () => {
    let swaps = 0;
    const { d } = await run({ read: async () => null, swap: async () => { swaps++; return 1 as never; } });
    expect(d).toEqual({ allowed: false, reason: "unavailable" });
    expect(swaps).toBe(4);
  });
  it("باختِ CAS: تا maxAttempts دوباره می‌خواند؛ سپس unavailable + رویدادِ contention", async () => {
    let reads = 0;
    const store: RateStore = { read: async () => (reads++, null), swap: async () => false };
    const { d, events } = await run(store);
    expect(d).toEqual({ allowed: false, reason: "unavailable" });
    expect(reads).toBe(4);
    expect(events).toEqual([{ type: "ratelimit.contention", rule: "otp" }]);
  });
  it("maxAttempts قابل‌تنظیم و سه باختِ پیاپی + یک برد ⇒ مجاز", async () => {
    let n = 0;
    const store: RateStore = { read: async () => null, swap: async () => ++n > 3 };
    const { d } = await run(store);
    expect(d.allowed).toBe(true);
    expect(n).toBe(4);
    const clock = clockAt();
    let reads = 0;
    const r = createRateLimiter({ store: { read: async () => (reads++, null), swap: async () => false }, clock, rules: { otp: { burst: 1, refillMs: 1000 } }, maxAttempts: 2 });
    if (!r.ok) throw new Error("x");
    await r.value.check("otp", "s");
    expect(reads).toBe(2);
  });
});

describe("هم‌زمانی و ترکیب", () => {
  it("۱۲ درخواستِ هم‌زمان با burst=5 ⇒ دقیقاً ۵ مجاز (CAS)", async () => {
    const { limiter } = setup({ r: { burst: 5, refillMs: 60 * SEC } }, { maxAttempts: 10 });
    const ds = await Promise.all(Array.from({ length: 12 }, () => limiter.check("r", "s")));
    expect(ds.filter((d) => d.allowed)).toHaveLength(5);
    expect(ds.filter((d) => !d.allowed && d.reason === "limited")).toHaveLength(7);
  });
  it("حتی با رقابتِ شدید و maxAttempts کم هرگز بیش از burst مجاز نمی‌شود", async () => {
    const { limiter } = setup({ r: { burst: 5, refillMs: 60 * SEC } }, { maxAttempts: 2 });
    const ds = await Promise.all(Array.from({ length: 40 }, () => limiter.check("r", "s")));
    expect(ds.filter((d) => d.allowed).length).toBeLessThanOrEqual(5);
    expect(ds.filter((d) => !d.allowed && d.reason === "unavailable").length).toBeGreaterThan(0);
  });
  const two = { a: { burst: 1, refillMs: 10 * SEC }, b: { burst: 1, refillMs: 100 * SEC } };
  it("checkAll: همه مجاز ⇒ مجاز با کمترین remaining", async () => {
    const { limiter } = setup({ a: { burst: 3, refillMs: 10 * SEC }, b: { burst: 5, refillMs: 10 * SEC } });
    expect(await limiter.checkAll([{ rule: "a", subject: "s" }, { rule: "b", subject: "s" }])).toEqual({ allowed: true, remaining: 2 });
  });
  it("checkAll: یکی ردّ ⇒ ردّ با بزرگ‌ترین Retry-After؛ بی‌میان‌بر (قاعدهٔ دوم هم مصرف می‌شود)", async () => {
    const { limiter } = setup(two);
    await limiter.check("a", "s");
    await limiter.check("b", "s");
    const d = await limiter.checkAll([{ rule: "a", subject: "s" }, { rule: "b", subject: "s" }]);
    expect(d).toEqual({ allowed: false, reason: "limited", retryAfterSec: 100 });
    const { limiter: l2, store } = setup(two);
    await l2.check("a", "s");
    const before = store.size();
    await l2.checkAll([{ rule: "a", subject: "s" }, { rule: "b", subject: "s" }]);
    expect(store.size()).toBe(before + 1); // قاعدهٔ b با وجودِ ردِ a سنجیده/نوشته شد
  });
  it("checkAll: بزرگ‌ترین Retry-After صرف‌نظر از ترتیب (قاعدهٔ طولانی اول)", async () => {
    const { limiter } = setup(two);
    await limiter.check("a", "s");
    await limiter.check("b", "s");
    expect(await limiter.checkAll([{ rule: "b", subject: "s" }, { rule: "a", subject: "s" }])).toEqual({ allowed: false, reason: "limited", retryAfterSec: 100 });
  });
  it("checkAll: هر unavailable بر limited غالب است", async () => {
    const { limiter } = setup(two);
    await limiter.check("a", "s");
    expect(await limiter.checkAll([{ rule: "a", subject: "s" }, { rule: "nope", subject: "s" }])).toEqual({ allowed: false, reason: "unavailable" });
  });
  it("تصمیم‌ها منجمدند و شنوندهٔ پرتابگر تصمیم را نمی‌شکند", async () => {
    const { limiter } = setup(undefined, { onEvent: () => { throw new Error("listener"); } });
    for (let i = 0; i < 3; i++) await limiter.check("otp", "s");
    const d = await limiter.check("otp", "s");
    expect(d).toMatchObject({ allowed: false, reason: "limited" });
    expect(Object.isFrozen(d)).toBe(true);
  });
  it("رویدادِ limited فقط نامِ قاعده دارد و موضوع را نمی‌آورد", async () => {
    const { limiter, events } = setup();
    for (let i = 0; i < 4; i++) await limiter.check("otp", "v4:203.0.113.9");
    expect(events).toEqual([{ type: "ratelimit.limited", rule: "otp" }]);
    expect(JSON.stringify(events)).not.toContain("203");
  });
});
