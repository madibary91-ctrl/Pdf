import { describe, expect, it } from "vitest";
import { createRatePurgeLoop } from "./index";
import type { RatePurgeLoop } from "./index";
import { controlledStore, DEADLINE, DRAIN, fakeTimer, flush, goodOptions, INTERVAL, LIMIT, MAX_BATCHES, MAX_RETRY, RETRY, storeFailure } from "./test-kit";

function make(extra: Record<string, unknown> = {}, timerOpts: Parameters<typeof fakeTimer>[0] = {}) {
  const c = controlledStore();
  const t = fakeTimer(timerOpts);
  const r = createRatePurgeLoop(goodOptions(c.store, t.timer, extra as never));
  if (!r.ok) throw new Error(`config: ${r.error.issues.join(",")}`);
  return { c, t, loop: r.value as RatePurgeLoop };
}
/** آخرین دستهٔ در انتظار را با مقدارِ داده تمام می‌کند. */
const done = async (c: ReturnType<typeof controlledStore>, v: unknown): Promise<void> => {
  c.last().resolve(v);
  await flush();
};
const fail = async (c: ReturnType<typeof controlledStore>, e: unknown): Promise<void> => {
  c.last().reject(e);
  await flush();
};

describe("rate-store-purge · چرخهٔ عادی", () => {
  it("start همگام و بی‌درنگ دستهٔ اول را با batchLimit می‌زند؛ دوباره start ⇒ ALREADY_RUNNING", () => {
    const { c, loop } = make();
    expect(loop.start()).toEqual({ started: true });
    expect(c.limits).toEqual([LIMIT]);
    expect(loop.status().inFlight).toBe(true);
    expect(loop.start()).toEqual({ started: false, reason: "ALREADY_RUNNING" });
    expect(c.calls()).toBe(1);
  });

  it("دستهٔ غیرِ‌پُر ⇒ دور تمام؛ دورِ بعد دقیقاً پس از intervalMs", async () => {
    const { c, t, loop } = make();
    loop.start();
    await done(c, 7);
    const s = loop.status();
    expect(s).toMatchObject({ state: "running", inFlight: false, runs: 1, batches: 1, totalPurged: 7, lastRunPurged: 7, lastRunBatches: 1, lastOutcome: "ok", saturated: false });
    expect(t.delays()).toEqual([INTERVAL]);
    t.advance(INTERVAL - 1);
    expect(c.calls()).toBe(1);
    t.advance(1);
    expect(c.calls()).toBe(2);
  });

  it("دستهٔ تهی (۰) هم موفق است و دورِ بعد را زمان‌بندی می‌کند", async () => {
    const { c, t, loop } = make();
    loop.start();
    await done(c, 0);
    expect(loop.status()).toMatchObject({ totalPurged: 0, lastOutcome: "ok", consecutiveFailures: 0 });
    expect(t.delays()).toEqual([INTERVAL]);
  });

  it("دستهٔ پُر ⇒ دستهٔ بعد پس از drainPauseMs (نه intervalMs)؛ شمارنده‌ها جمع می‌شوند", async () => {
    const { c, t, loop } = make();
    loop.start();
    await done(c, LIMIT);
    expect(t.delays()).toEqual([DRAIN]);
    expect(loop.status().runs).toBe(0); // دور هنوز تمام نشده
    t.advance(DRAIN);
    expect(c.calls()).toBe(2);
    await done(c, 40);
    expect(loop.status()).toMatchObject({ runs: 1, batches: 2, totalPurged: LIMIT + 40, lastRunPurged: LIMIT + 40, lastRunBatches: 2, saturated: false });
    expect(t.delays()).toEqual([INTERVAL]);
  });

  it("سقفِ دسته‌های پیاپی: پس از maxBatchesPerRun دستهٔ پُر ⇒ saturated و انتظارِ intervalMs (بارِ کران‌دار)", async () => {
    const { c, t, loop } = make();
    loop.start();
    for (let i = 1; i <= MAX_BATCHES; i++) {
      await done(c, LIMIT);
      if (i < MAX_BATCHES) t.advance(DRAIN);
    }
    expect(c.calls()).toBe(MAX_BATCHES);
    expect(loop.status()).toMatchObject({ runs: 1, saturated: true, lastRunPurged: MAX_BATCHES * LIMIT, lastRunBatches: MAX_BATCHES });
    expect(t.delays()).toEqual([INTERVAL]);
    t.advance(INTERVAL - 1);
    expect(c.calls()).toBe(MAX_BATCHES);
    t.advance(1);
    expect(c.calls()).toBe(MAX_BATCHES + 1); // دورِ بعد از نو (شمارندهٔ دسته صفر شده)
  });

  it("saturated با اولین دورِ غیرِپُر پاک می‌شود و با شکست دست‌نخورده می‌ماند", async () => {
    const { c, t, loop } = make({ maxBatchesPerRun: 1 });
    loop.start();
    await done(c, LIMIT);
    expect(loop.status().saturated).toBe(true);
    t.advance(INTERVAL);
    await fail(c, storeFailure("DB_ERROR"));
    expect(loop.status().saturated).toBe(true);
    t.advance(RETRY);
    await done(c, 3);
    expect(loop.status().saturated).toBe(false);
  });

  it("با ذخیرهٔ پاسخ‌گو هیچ‌گاه دو دستهٔ هم‌زمان نمی‌شود (۲۰۰ دور، دسته‌های پُر و تهی)", async () => {
    const { c, t, loop } = make();
    loop.start();
    for (let i = 0; i < 200; i++) {
      await done(c, i % 3 === 0 ? LIMIT : 0);
      expect(loop.status().inFlight).toBe(false);
      t.advance(i % 3 === 0 ? DRAIN : INTERVAL);
      expect(loop.status().inFlight).toBe(true);
    }
    expect(c.maxActive()).toBe(1);
  });

  it("صادقانه: دستهٔ رهاشده در ذخیره زنده می‌ماند (حلقه آن را لغو نمی‌کند)؛ همین دلیلِ رابطهٔ ۳×مهلتِ ذخیره ≤ مهلتِ دسته است", async () => {
    const { c, t, loop } = make();
    loop.start();
    t.advance(DEADLINE); // رها شد
    t.advance(RETRY); // دستهٔ بعد
    expect(c.maxActive()).toBe(2);
    expect(loop.status().inFlight).toBe(true); // ولی خودِ حلقه فقط یک دسته را «در جریان» می‌داند
  });
});

describe("rate-store-purge · شکست و پس‌رو", () => {
  it("پس‌روی نمایی: ۵۰۰۰، ۱۰۰۰۰، ۲۰۰۰۰، ۴۰۰۰۰ و سقفِ maxRetryMs؛ موفقیت شمارنده را صفر می‌کند", async () => {
    const { c, t, loop } = make();
    loop.start();
    const seen: number[] = [];
    for (let i = 0; i < 6; i++) {
      await fail(c, storeFailure("DB_ERROR"));
      const d = t.delays();
      seen.push(d[0]!);
      expect(d).toHaveLength(1);
      t.advance(d[0]!);
    }
    expect(seen).toEqual([RETRY, 2 * RETRY, 4 * RETRY, MAX_RETRY, MAX_RETRY, MAX_RETRY]);
    expect(loop.status().consecutiveFailures).toBe(6);
    await done(c, 1);
    expect(loop.status()).toMatchObject({ consecutiveFailures: 0, lastFailure: null, lastPgCode: null, lastOutcome: "ok" });
    expect(t.delays()).toEqual([INTERVAL]);
  });

  it("کدِ بستهٔ ذخیره و SQLSTATE ثبت می‌شود؛ متنِ خطا هرگز", async () => {
    const { c, loop } = make();
    loop.start();
    await fail(c, Object.assign(storeFailure("DB_ERROR", "42501"), { message: "secret-ip-1.2.3.4" }));
    const s = loop.status();
    expect(s).toMatchObject({ lastOutcome: "failed", lastFailure: "DB_ERROR", lastPgCode: "42501", consecutiveFailures: 1 });
    expect(JSON.stringify(s)).not.toContain("secret");
  });

  it("هر کدِ بستهٔ ذخیره شناخته می‌شود", async () => {
    for (const code of ["INVALID_INPUT", "INVALID_ARGUMENT", "INVALID_CLOCK", "NOT_MIGRATED", "MIGRATION_TAMPERED", "MIGRATION_UNKNOWN", "UNSAFE_SESSION", "CORRUPT_DATA", "DB_ERROR"]) {
      const { c, loop } = make();
      loop.start();
      await fail(c, storeFailure(code));
      expect(loop.status().lastFailure, code).toBe(code);
    }
  });

  it("کدِ ناشناخته/کلیدِ پروتوتایپ/شکلِ غلط ⇒ PURGE_THREW بی‌بازتاب", async () => {
    const weird: unknown[] = [
      new Error("secret-boom"),
      "secret-string",
      null,
      undefined,
      42,
      { error: { code: "SOMETHING_NEW" } },
      { error: { code: "constructor" } },
      { error: { code: "__proto__" } },
      { error: { code: "toString" } },
      { error: { code: 5 } },
      { error: null },
      storeFailure("timed_out"),
    ];
    for (const e of weird) {
      const { c, loop } = make();
      loop.start();
      await fail(c, e);
      const s = loop.status();
      expect(s.lastFailure, String(e)).toBe("PURGE_THREW");
      expect(s.lastPgCode).toBeNull();
      expect(JSON.stringify(s)).not.toContain("secret");
    }
  });

  it("خطایی که خواندنِ error.code در آن می‌پرتابد ⇒ PURGE_THREW (حلقه نمی‌شکند)", async () => {
    const evil = { get error(): never { throw new Error("secret-getter"); } };
    const { c, loop, t } = make();
    loop.start();
    await fail(c, evil);
    expect(loop.status().lastFailure).toBe("PURGE_THREW");
    expect(t.delays()).toEqual([RETRY]);
  });

  it("pgCode فقط اگر دقیقاً پنج‌نویسهٔ SQLSTATE باشد", async () => {
    for (const [pg, want] of [["42501", "42501"], ["40P01", "40P01"], ["4250", null], ["425011", null], ["42501\n", null], ["abcde", null], [5, null], [{}, null]] as const) {
      const { c, loop } = make();
      loop.start();
      await fail(c, Object.assign(storeFailure("DB_ERROR"), { error: { code: "DB_ERROR", pgCode: pg } }));
      expect(loop.status().lastPgCode, String(pg)).toBe(want);
    }
  });

  it("پرتابِ همگام از purgeExpired و thenableِ خراب ⇒ PURGE_THREW", async () => {
    const t = fakeTimer();
    const r1 = createRatePurgeLoop(goodOptions({ purgeExpired: () => { throw new Error("secret-sync"); } }, t.timer));
    if (!r1.ok) throw new Error("x");
    expect(r1.value.start()).toEqual({ started: true });
    await flush();
    expect(r1.value.status()).toMatchObject({ lastFailure: "PURGE_THREW", consecutiveFailures: 1 });
    const t2 = fakeTimer();
    const thenable = { then: () => { throw new Error("secret-then"); } } as unknown as Promise<number>;
    const r2 = createRatePurgeLoop(goodOptions({ purgeExpired: () => thenable }, t2.timer));
    if (!r2.ok) throw new Error("x");
    r2.value.start();
    await flush();
    expect(r2.value.status().lastFailure).toBe("PURGE_THREW");
  });

  it("نتیجهٔ نامعتبرِ ذخیره موفقیت نیست و totalPurged را عوض نمی‌کند", async () => {
    const bad: unknown[] = [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "5", null, undefined, {}, [], true, LIMIT + 1, 2 ** 60, new Number(3)];
    for (const v of bad) {
      const { c, loop, t } = make();
      loop.start();
      await done(c, v);
      const s = loop.status();
      expect(s, String(v)).toMatchObject({ lastOutcome: "failed", lastFailure: "INVALID_RESULT", totalPurged: 0, consecutiveFailures: 1 });
      expect(t.delays()).toEqual([RETRY]);
    }
  });

  it("دورِ شکست‌خورده در میانه تمام می‌شود: ردیف‌های پیشین حفظ، دورِ بعد از نو", async () => {
    const { c, t, loop } = make();
    loop.start();
    await done(c, LIMIT);
    t.advance(DRAIN);
    await fail(c, storeFailure("DB_ERROR"));
    expect(loop.status()).toMatchObject({ runs: 1, totalPurged: LIMIT, lastRunPurged: LIMIT, lastRunBatches: 1 });
    t.advance(RETRY);
    await done(c, 5);
    expect(loop.status()).toMatchObject({ runs: 2, lastRunPurged: 5, lastRunBatches: 1, totalPurged: LIMIT + 5 });
  });
});

describe("rate-store-purge · مهلت", () => {
  it("دستهٔ بی‌پاسخ در attemptDeadlineMs ⇒ timed_out؛ حلقه قفل نمی‌شود و با پس‌رو ادامه می‌دهد", async () => {
    const { c, t, loop } = make();
    loop.start();
    expect(t.delays()).toEqual([DEADLINE]);
    t.advance(DEADLINE);
    expect(loop.status()).toMatchObject({ inFlight: false, lastOutcome: "timed_out", lastFailure: "TIMED_OUT", consecutiveFailures: 1 });
    expect(t.delays()).toEqual([RETRY]);
    t.advance(RETRY);
    expect(c.calls()).toBe(2);
  });

  it("نتیجهٔ دیرهنگامِ دستهٔ رهاشده دورریخته می‌شود (حتی موفق)", async () => {
    const { c, t, loop } = make();
    loop.start();
    const first = c.last();
    t.advance(DEADLINE);
    first.resolve(50);
    await flush();
    expect(loop.status()).toMatchObject({ totalPurged: 0, lastOutcome: "timed_out", consecutiveFailures: 1 });
    first.reject; // بی‌اثر
  });

  it("پاسخِ به‌موقع نگهبان را لغو می‌کند (زمان‌سنجِ بی‌نشتی)", async () => {
    const { c, t, loop } = make();
    loop.start();
    await done(c, 1);
    expect(t.pending()).toBe(1); // فقط تیکِ دورِ بعد
  });

  it("هر زمان حداکثر دو زمان‌سنج (نگهبان یا تیک، نه هر دو برای یک دسته)", async () => {
    const { c, t, loop } = make();
    loop.start();
    expect(t.pending()).toBe(1);
    await done(c, LIMIT);
    expect(t.pending()).toBe(1);
    t.advance(DRAIN);
    expect(t.pending()).toBe(1);
    await done(c, 0);
    expect(t.pending()).toBe(1);
  });
});

describe("rate-store-purge · زمان‌بندی ناموفق", () => {
  it("timer.after در start می‌پرتابد ⇒ started:false SCHEDULE_FAILED، halted و بدونِ فراخوانیِ ذخیره", () => {
    const { c, loop } = make({}, { throwOnAfter: () => true });
    expect(loop.start()).toEqual({ started: false, reason: "SCHEDULE_FAILED" });
    expect(loop.status()).toMatchObject({ state: "halted", haltReason: "SCHEDULE_FAILED", inFlight: false });
    expect(c.calls()).toBe(0);
  });

  it("زمان‌بندیِ دورِ بعد می‌شکند ⇒ halted (بی‌صدا نیست) و start دوباره بازیابی می‌کند", async () => {
    let bad = false;
    const { c, t, loop } = make({}, { throwOnAfter: () => bad });
    loop.start();
    bad = true; // پس از گذاشتنِ نگهبان، زمان‌بندیِ تیکِ بعد می‌شکند
    await done(c, 1);
    expect(loop.status()).toMatchObject({ state: "halted", haltReason: "SCHEDULE_FAILED" });
    expect(t.pending()).toBe(0);
    bad = false;
    expect(loop.start()).toEqual({ started: true });
    expect(loop.status()).toMatchObject({ state: "running", haltReason: null });
  });

  it("شکستِ زمان‌بندی در تیک (نگهبانِ دستهٔ بعد) ⇒ halted", async () => {
    let n = 0;
    const { c, t, loop } = make({}, { throwOnAfter: () => ++n === 3 });
    loop.start(); // after #1: نگهبان
    await done(c, 1); // after #2: تیک
    t.advance(INTERVAL); // after #3: نگهبانِ دستهٔ دوم ⇒ می‌پرتابد
    expect(loop.status().state).toBe("halted");
    expect(c.calls()).toBe(1);
  });

  it("cancel می‌پرتابد ⇒ حلقه نمی‌شکند", async () => {
    const { c, loop, t } = make({}, { throwOnCancel: true });
    loop.start();
    await done(c, 2);
    expect(loop.status()).toMatchObject({ state: "running", totalPurged: 2 });
    const res = await loop.stop();
    expect(res).toEqual({ stopped: true, abandonedInFlight: false });
    expect(t.pending()).toBeGreaterThanOrEqual(0);
  });
});

describe("rate-store-purge · stop", () => {
  it("stop در حالتِ idle فوراً و بی‌اثر", async () => {
    const { loop } = make();
    expect(await loop.stop()).toEqual({ stopped: true, abandonedInFlight: false });
    expect(loop.status().state).toBe("idle");
  });

  it("stop در انتظارِ تیک آن را لغو می‌کند و دیگر هیچ دسته‌ای نمی‌آید", async () => {
    const { c, t, loop } = make();
    loop.start();
    await done(c, 1);
    expect(await loop.stop()).toEqual({ stopped: true, abandonedInFlight: false });
    expect(t.pending()).toBe(0);
    t.advance(INTERVAL * 10);
    expect(c.calls()).toBe(1);
    expect(loop.status().state).toBe("idle");
  });

  it("stop با دستهٔ در جریان منتظرِ پایانش می‌ماند؛ دورِ بعد زمان‌بندی نمی‌شود؛ هم‌زمان‌ها یک وعده‌اند", async () => {
    const { c, t, loop } = make();
    loop.start();
    const p1 = loop.stop();
    const p2 = loop.stop();
    expect(p1).toBe(p2);
    expect(loop.status().state).toBe("stopping");
    expect(loop.start()).toEqual({ started: false, reason: "STOPPING" });
    await done(c, 9);
    expect(await p1).toEqual({ stopped: true, abandonedInFlight: false });
    expect(loop.status()).toMatchObject({ state: "idle", totalPurged: 9, runs: 1 });
    expect(t.pending()).toBe(0);
  });

  it("stop با دستهٔ بی‌پاسخ حداکثر تا مهلت صبر می‌کند و abandonedInFlight:true می‌دهد", async () => {
    const { t, loop } = make();
    loop.start();
    const p = loop.stop();
    t.advance(DEADLINE);
    expect(await p).toEqual({ stopped: true, abandonedInFlight: true });
    expect(loop.status()).toMatchObject({ state: "idle", lastOutcome: "timed_out" });
    expect(t.pending()).toBe(0);
  });

  it("stop با دستهٔ شکست‌خورده هم تمام می‌شود و دور بعدی نمی‌آید", async () => {
    const { c, t, loop } = make();
    loop.start();
    const p = loop.stop();
    await fail(c, storeFailure("DB_ERROR"));
    expect(await p).toEqual({ stopped: true, abandonedInFlight: false });
    expect(t.pending()).toBe(0);
  });

  it("پس از stop می‌توان دوباره start کرد (حلقهٔ تازه، شمارنده‌های کل می‌مانند)", async () => {
    const { c, loop } = make();
    loop.start();
    await done(c, 4);
    await loop.stop();
    expect(loop.start()).toEqual({ started: true });
    await done(c, 6);
    expect(loop.status()).toMatchObject({ totalPurged: 10, runs: 2, batches: 2 });
  });

  it("تیکِ کهنه (cancel نشت‌کننده) پس از stop اثری ندارد", async () => {
    const { c, t, loop } = make({}, { leakyCancel: true });
    loop.start();
    await done(c, 1);
    await loop.stop();
    t.fireAll();
    expect(c.calls()).toBe(1);
  });

  it("تیکِ کهنهٔ نسلِ قبل پس از stop→start اثری ندارد", async () => {
    const { c, t, loop } = make({}, { leakyCancel: true });
    loop.start();
    await done(c, 1);
    await loop.stop();
    loop.start(); // دستهٔ دوم
    expect(c.calls()).toBe(2);
    await done(c, 1);
    const before = c.calls();
    t.fireAll(); // تیکِ نسلِ قدیم + تیکِ نسلِ جدید
    expect(c.calls() - before).toBe(1);
    expect(c.maxActive()).toBe(1);
  });

  it("stop از halted به idle می‌برد و haltReason را پاک می‌کند", async () => {
    const { loop } = make({}, { throwOnAfter: () => true });
    loop.start();
    expect(loop.status().state).toBe("halted");
    expect(await loop.stop()).toEqual({ stopped: true, abandonedInFlight: false });
    expect(loop.status()).toMatchObject({ state: "idle", haltReason: null });
  });
});

describe("rate-store-purge · لرزش (jitter) فقط رو به کاهش", () => {
  const withRandom = (r: () => unknown, ratio = 0.5) => make({ jitterRatio: ratio, random: r });

  it("r=0 ⇒ فاصلهٔ کامل؛ r نزدیکِ ۱ ⇒ نزدیکِ (۱−j)·فاصله؛ هرگز بیشتر از فاصله نمی‌شود", async () => {
    const lo = withRandom(() => 0);
    lo.loop.start();
    await done(lo.c, 1);
    expect(lo.t.delays()).toEqual([INTERVAL]);
    const hi = withRandom(() => 0.999999);
    hi.loop.start();
    await done(hi.c, 1);
    expect(hi.t.delays()[0]).toBe(Math.round(INTERVAL * (1 - 0.5 * 0.999999)));
    expect(hi.t.delays()[0]).toBeGreaterThan(INTERVAL / 2 - 1);
  });

  it("شکست هم لرزش می‌گیرد، ولی از سقفِ پس‌رو بیشتر نمی‌شود", async () => {
    const m = withRandom(() => 0.5, 0.2);
    m.loop.start();
    await fail(m.c, storeFailure("DB_ERROR"));
    expect(m.t.delays()).toEqual([Math.round(RETRY * 0.9)]);
  });

  it("random نامعتبر یا پرتاب‌کننده ⇒ ۰٫۵ (فاصله وسطِ بازه؛ نه شکست)", async () => {
    for (const r of [() => Number.NaN, () => 2, () => -1, () => "x", () => 1, () => { throw new Error("secret-rng"); }]) {
      const m = withRandom(r as () => unknown, 0.2);
      m.loop.start();
      await done(m.c, 1);
      expect(m.t.delays(), String(r)).toEqual([Math.round(INTERVAL * 0.9)]);
      expect(m.loop.status().state).toBe("running");
    }
  });

  it("نبودنِ لرزش (jitterRatio=0) random را اصلاً صدا نمی‌زند", async () => {
    let calls = 0;
    const m = make({ jitterRatio: 0, random: () => ++calls });
    m.loop.start();
    await done(m.c, 1);
    expect(calls).toBe(0);
  });

  it("مکثِ تخلیه (drainPause) لرزش نمی‌گیرد", async () => {
    const m = withRandom(() => 0.9);
    m.loop.start();
    await done(m.c, LIMIT);
    expect(m.t.delays()).toEqual([DRAIN]);
  });
});

describe("rate-store-purge · وضعیت", () => {
  it("status منجمد و همگام است و بی‌I/O (ذخیره را صدا نمی‌زند)", () => {
    const { c, loop } = make();
    const s = loop.status();
    expect(Object.isFrozen(s)).toBe(true);
    expect(s).toEqual({
      state: "idle",
      haltReason: null,
      inFlight: false,
      runs: 0,
      batches: 0,
      totalPurged: 0,
      lastRunPurged: 0,
      lastRunBatches: 0,
      lastOutcome: null,
      consecutiveFailures: 0,
      lastFailure: null,
      lastPgCode: null,
      saturated: false,
    });
    expect(c.calls()).toBe(0);
  });

  it("start/stop نتیجه‌های منجمد می‌دهند", async () => {
    const { loop, t } = make();
    const a = loop.start();
    const b = loop.start();
    expect(Object.isFrozen(a) && Object.isFrozen(b)).toBe(true);
    const pending = loop.stop();
    t.advance(DEADLINE);
    expect(Object.isFrozen(await pending)).toBe(true);
    expect(Object.isFrozen(await loop.stop())).toBe(true);
  });

  it("ساعتِ دیواری لازم نیست: هیچ تایمرِ واقعی ساخته نمی‌شود (فقط fakeTimer صدا خورده)", async () => {
    const { c, t, loop } = make();
    loop.start();
    await done(c, 0);
    expect(t.afterCalls()).toBe(2); // نگهبان + تیک
  });
});
