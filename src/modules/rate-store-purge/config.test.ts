import { describe, expect, it } from "vitest";
import { createRatePurgeLoop, PURGE_LIMITS } from "./index";
import { controlledStore, fakeTimer, goodOptions } from "./test-kit";

const env = () => ({ c: controlledStore(), t: fakeTimer() });
const build = (extra: Record<string, unknown> = {}) => {
  const { c, t } = env();
  return { c, t, r: createRatePurgeLoop(goodOptions(c.store, t.timer, extra as never)) };
};
const issuesOf = (extra: Record<string, unknown>): readonly string[] => {
  const { r } = build(extra);
  expect(r.ok).toBe(false);
  return r.ok ? [] : r.error.issues;
};

describe("rate-store-purge · config", () => {
  it("گزینه‌های درست ⇒ ok و شیءِ منجمد", () => {
    const { r } = build();
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(Object.isFrozen(r.value)).toBe(true);
      expect(Object.keys(r.value).sort()).toEqual(["start", "status", "stop"]);
    }
  });

  it("فقط الزامی‌ها کافی‌اند و پیش‌فرض‌ها اعمال می‌شوند (دسته ۱۰۰۰؛ بی‌لرزش)", () => {
    const c = controlledStore();
    const t = fakeTimer();
    const r = createRatePurgeLoop({ store: c.store, timer: t.timer, intervalMs: 60_000, attemptDeadlineMs: 6_000, storeStatementTimeoutMs: 2_000 });
    expect(r.ok).toBe(true);
    if (r.ok) r.value.start();
    expect(c.limits).toEqual([PURGE_LIMITS.batchLimit.default]);
    expect(PURGE_LIMITS.batchLimit.default).toBe(1_000);
  });

  it("ورودیِ غیرِ شیء/آرایه/null ⇒ INVALID_CONFIG", () => {
    for (const bad of [undefined, null, 1, "x", [], () => 1]) {
      const r = createRatePurgeLoop(bad as never);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe("INVALID_CONFIG");
        expect(r.error.issues).toEqual(["options"]);
      }
    }
  });

  it("کلیدِ ناشناخته رد می‌شود (غلطِ املایی بی‌صدا پذیرفته نمی‌شود) و نامِ بلند بازتاب نمی‌شود", () => {
    expect(issuesOf({ intervalMS: 1 })).toContain("unknown:intervalMS");
    const long = "k".repeat(41);
    const got = issuesOf({ [long]: 1 });
    expect(got).toContain("unknown:?");
    expect(JSON.stringify(got)).not.toContain(long);
  });

  it("پورت‌های ناقص: store/timer/تابع‌ها", () => {
    const { t } = env();
    const r1 = createRatePurgeLoop({ ...goodOptions({ purgeExpired: async () => 0 }, t.timer), store: {} as never });
    expect(r1.ok ? [] : r1.error.issues).toContain("store.purgeExpired");
    const r2 = createRatePurgeLoop({ ...goodOptions({ purgeExpired: async () => 0 }, t.timer), timer: { after: () => 0 } as never });
    expect(r2.ok ? [] : r2.error.issues).toEqual(["timer.cancel"]);
    const r3 = createRatePurgeLoop({ ...goodOptions({ purgeExpired: async () => 0 }, t.timer), timer: { cancel: () => undefined } as never });
    expect(r3.ok ? [] : r3.error.issues).toEqual(["timer.after"]);
    const r4 = createRatePurgeLoop({ ...goodOptions({ purgeExpired: async () => 0 }, t.timer), store: undefined as never, timer: undefined as never });
    expect(r4.ok ? [] : r4.error.issues).toEqual(["store.purgeExpired", "timer.after", "timer.cancel"]);
  });

  it("خواندنِ کلید که می‌پرتابد ⇒ نامعتبر (نه پرتاب)", () => {
    const { c, t } = env();
    const opts = goodOptions(c.store, t.timer);
    const evil = new Proxy(opts, {
      get: () => {
        throw new Error("secret-getter");
      },
    });
    const r = createRatePurgeLoop(evil);
    expect(r.ok).toBe(false);
    const withThrowingStore = { ...opts, store: new Proxy({}, { get: () => { throw new Error("secret-store"); } }) };
    const r2 = createRatePurgeLoop(withThrowingStore as never);
    expect(r2.ok ? [] : r2.error.issues).toContain("store.purgeExpired");
  });

  const ranges: [string, number, number][] = [
    ["intervalMs", PURGE_LIMITS.intervalMs.min, PURGE_LIMITS.intervalMs.max],
    ["batchLimit", PURGE_LIMITS.batchLimit.min, PURGE_LIMITS.batchLimit.max],
    ["maxBatchesPerRun", PURGE_LIMITS.maxBatchesPerRun.min, PURGE_LIMITS.maxBatchesPerRun.max],
    ["drainPauseMs", PURGE_LIMITS.drainPauseMs.min, PURGE_LIMITS.drainPauseMs.max],
    ["retryMs", PURGE_LIMITS.retryMs.min, 40_000],
    ["maxRetryMs", 5_000, PURGE_LIMITS.maxRetryMs.max],
  ];
  for (const [key, min, max] of ranges) {
    it(`${key}: کرانِ پایین و بالا درست؛ بیرونِ کران، اعشار، NaN، رشته ⇒ نامعتبر`, () => {
      expect(build({ [key]: min }).r.ok, `${key}=min`).toBe(true);
      expect(build({ [key]: max }).r.ok, `${key}=max`).toBe(true);
      for (const v of [min - 1, max + 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "5000", null, -1, 2 ** 60]) {
        // `null` برای گزینه‌های اختیاری هم نامعتبر است (فقط undefined یعنی «پیش‌فرض»)
        const { r } = build({ [key]: v });
        if (typeof v === "number" && v >= min && v <= max && Number.isInteger(v)) continue;
        expect(r.ok, `${key}=${String(v)}`).toBe(false);
      }
    });
  }

  it("الزامی‌ها: نبودنِ هر کدام ⇒ نامعتبر با نامِ همان کلید", () => {
    for (const key of ["intervalMs", "attemptDeadlineMs", "storeStatementTimeoutMs"]) {
      expect(issuesOf({ [key]: undefined })).toContain(key);
    }
  });

  it("رابطهٔ ۳×مهلتِ ذخیره ≤ مهلتِ دسته: دقیقاً روی مرز", () => {
    expect(build({ storeStatementTimeoutMs: 2_000, attemptDeadlineMs: 6_000 }).r.ok).toBe(true);
    expect(issuesOf({ storeStatementTimeoutMs: 2_000, attemptDeadlineMs: 5_999 })).toEqual(["relation:3*storeStatementTimeoutMs<=attemptDeadlineMs"]);
    expect(build({ storeStatementTimeoutMs: 100, attemptDeadlineMs: 300 }).r.ok).toBe(true);
    expect(build({ storeStatementTimeoutMs: 60_000, attemptDeadlineMs: 300_000 }).r.ok).toBe(true);
    expect(issuesOf({ storeStatementTimeoutMs: 100_000 })).toContain("storeStatementTimeoutMs");
  });

  it("رابطهٔ retryMs ≤ maxRetryMs روی مرز", () => {
    expect(build({ retryMs: 9_000, maxRetryMs: 9_000 }).r.ok).toBe(true);
    expect(issuesOf({ retryMs: 9_001, maxRetryMs: 9_000 })).toEqual(["relation:retryMs<=maxRetryMs"]);
    // پیش‌فرض‌ها هم باید رابطه را بشکنند: retry پیش‌فرض ۵۰۰۰ > maxRetry صریحِ ۱۰۰۰
    expect(issuesOf({ retryMs: undefined, maxRetryMs: 1_000 })).toEqual(["relation:retryMs<=maxRetryMs"]);
  });

  it("jitterRatio: ۰ تا ۰٫۵؛ مثبت ⇒ random الزامی؛ random غیرتابع نامعتبر", () => {
    expect(build({ jitterRatio: 0 }).r.ok).toBe(true);
    expect(build({ jitterRatio: 0.5, random: () => 0.1 }).r.ok).toBe(true);
    expect(issuesOf({ jitterRatio: 0.5 })).toEqual(["random"]);
    expect(issuesOf({ jitterRatio: 0.51, random: () => 0 })).toEqual(["jitterRatio"]);
    expect(issuesOf({ jitterRatio: -0.1, random: () => 0 })).toEqual(["jitterRatio"]);
    expect(issuesOf({ jitterRatio: Number.NaN, random: () => 0 })).toEqual(["jitterRatio"]);
    expect(issuesOf({ jitterRatio: "0.1", random: () => 0 })).toEqual(["jitterRatio"]);
    expect(issuesOf({ random: 5 })).toEqual(["random"]);
    expect(build({ jitterRatio: 0, random: () => 0 }).r.ok).toBe(true);
  });

  it("پیامِ خطا ثابت است و مقدارِ ورودی هرگز بازتاب نمی‌شود (قناری)", () => {
    const canary = "CANARY-9f3a";
    const { r } = build({ intervalMs: canary, batchLimit: canary, unknownThing: canary });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(JSON.stringify(r.error)).not.toContain(canary);
      expect(Object.isFrozen(r.error)).toBe(true);
      expect(Object.isFrozen(r.error.issues)).toBe(true);
    }
  });

  it("هر کلید دقیقاً یک بار خوانده می‌شود (getter شمارنده)", () => {
    const { c, t } = env();
    const base = goodOptions(c.store, t.timer) as unknown as Record<string, unknown>;
    const counts: Record<string, number> = {};
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(base)) {
      Object.defineProperty(o, k, {
        enumerable: true,
        get: () => {
          counts[k] = (counts[k] ?? 0) + 1;
          return base[k];
        },
      });
    }
    expect(createRatePurgeLoop(o as never).ok).toBe(true);
    for (const k of Object.keys(base)) expect(counts[k], k).toBe(1);
  });

  it("تغییرِ شیءِ ورودی پس از ساخت اثری ندارد (ساخت، تصویر می‌گیرد)", () => {
    const { c, t } = env();
    const o = { ...goodOptions(c.store, t.timer) } as Record<string, unknown>;
    const r = createRatePurgeLoop(o as never);
    o["batchLimit"] = 7;
    o["intervalMs"] = 1;
    expect(r.ok).toBe(true);
    if (r.ok) r.value.start();
    expect(c.limits).toEqual([100]);
  });
});
