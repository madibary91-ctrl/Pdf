/**
 * ناظرِ کهنگیِ «زنده ولی ساکت» (`createPurgeStaleWatch` + گزینهٔ `staleWatchEveryMs` ی بوت؛ ADR-0109):
 * زمان‌بندی/توقف، طبقه‌بندی (مرزِ ۳۰ثانیه)، دبونسِ ۱،۲،۴،۸، unstalled، مهرِ نامعتبر، حالتِ `NO_TIMING`، ورودیِ خصمانه، و یکپارچگی با بوتِ واقعی.
 */
import { describe, expect, it } from "vitest";
import { STALE_LOG_GRACE_MS, STALE_WATCH_MAX_MS, STALE_WATCH_MIN_MS, createPurgeStaleWatch, isValidStaleWatchEvery, startRatePurgeBootstrap as startRatePurgeBootstrapForTest } from "./bootstrap";
import { flush, makeKit } from "./test-kit";
import type { PurgeBootstrapEvent } from "./types";

const EVERY = 30_000;

type Snap = Record<string, unknown>;
const running = (due: unknown, observed: unknown, last: unknown = null): Snap => ({ state: "running", dueAtMs: due, observedAtMs: observed, lastSuccessAtMs: last });

function make(opts: { everyMs?: number } = {}) {
  const k = makeKit();
  const events: PurgeBootstrapEvent[] = [];
  const box: { snap: unknown; reads: number; throwRead: boolean } = { snap: running(0, 0), reads: 0, throwRead: false };
  const w = createPurgeStaleWatch({
    emit: (e) => void events.push(e),
    timer: k.timer.timer,
    read: () => {
      box.reads += 1;
      if (box.throwRead) throw new Error("LEAK-CANARY-read");
      return box.snap;
    },
    everyMs: opts.everyMs ?? EVERY,
  });
  /** یک بررسی: وضعیتِ ساختگی را می‌گذارد و یک دورِ زمان‌سنج را جلو می‌برد. */
  const check = (snap: unknown): void => {
    box.snap = snap;
    k.timer.advance(opts.everyMs ?? EVERY);
  };
  /** حلقه به‌اندازهٔ `overdue` دیر کرده. */
  const late = (overdue: number): Snap => running(1_000_000, 1_000_000 + overdue, 900_000);
  return { k, events, box, w, check, late };
}

const stalled = (events: readonly PurgeBootstrapEvent[]) => events.filter((e): e is Extract<PurgeBootstrapEvent, { type: "purge.loop.stalled" }> => e.type === "purge.loop.stalled");

describe("stale-watch · ثابت‌ها و اعتبارسنجیِ گزینه", () => {
  it("ثابت‌ها", () => {
    expect([STALE_LOG_GRACE_MS, STALE_WATCH_MIN_MS, STALE_WATCH_MAX_MS]).toEqual([30_000, 1_000, 3_600_000]);
  });
  it.each([1_000, 1_001, 30_000, 3_600_000])("%i معتبر است", (v) => {
    expect(isValidStaleWatchEvery(v)).toBe(true);
  });
  it.each([0, 999, 3_600_001, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "30000", null, undefined, true, {}, [], 2 ** 53])("%s نامعتبر است", (v) => {
    expect(isValidStaleWatchEvery(v)).toBe(false);
  });
});

describe("stale-watch · زمان‌بندی و توقف", () => {
  it("start دقیقاً یک زمان‌سنج می‌گذارد و تا سررسید هیچ نمی‌خواند", () => {
    const m = make();
    m.w.start();
    expect(m.k.timer.pending()).toBe(1);
    expect(m.box.reads).toBe(0);
    m.k.timer.advance(EVERY - 1);
    expect(m.box.reads).toBe(0);
    m.k.timer.advance(1);
    expect(m.box.reads).toBe(1);
  });

  it("هر بررسی بعدی را زمان‌بندی می‌کند و تایمرِ یتیم نمی‌ماند (۵۰ دور)", () => {
    const m = make();
    m.w.start();
    for (let i = 0; i < 50; i++) m.k.timer.advance(EVERY);
    expect(m.box.reads).toBe(50);
    expect(m.k.timer.pending()).toBe(1);
    expect(m.events).toEqual([]);
  });

  it("start دوباره بی‌اثر است", () => {
    const m = make();
    m.w.start();
    m.w.start();
    expect(m.k.timer.pending()).toBe(1);
    m.k.timer.advance(EVERY);
    expect(m.box.reads).toBe(1);
  });

  it("stop زمان‌سنج را برمی‌دارد و پس از آن هیچ خوانده/لاگ نمی‌شود", () => {
    const m = make();
    m.w.start();
    m.w.stop();
    expect(m.k.timer.pending()).toBe(0);
    m.box.snap = m.late(10 * EVERY);
    m.k.timer.advance(10 * EVERY);
    expect(m.box.reads).toBe(0);
    expect(m.events).toEqual([]);
  });

  it("stop پیش از start ⇒ start هیچ نمی‌گذارد؛ stop دوباره بی‌خطاست", () => {
    const m = make();
    m.w.stop();
    m.w.start();
    m.w.stop();
    m.w.stop();
    expect(m.k.timer.pending()).toBe(0);
  });

  it("stop در میانهٔ بررسی (داخلِ read) ⇒ زمان‌بندیِ بعدی نمی‌آید", () => {
    const k = makeKit();
    const events: PurgeBootstrapEvent[] = [];
    let w: ReturnType<typeof createPurgeStaleWatch> | null = null;
    w = createPurgeStaleWatch({
      emit: (e) => void events.push(e),
      timer: k.timer.timer,
      read: () => {
        w?.stop();
        return running(0, 10 * EVERY);
      },
      everyMs: EVERY,
    });
    w.start();
    k.timer.advance(EVERY);
    expect(k.timer.pending()).toBe(0);
    k.timer.advance(10 * EVERY);
    expect(events.length).toBeLessThanOrEqual(1);
  });

  it("زمان‌سنج در start می‌پرتابد ⇒ halted(SCHEDULE_FAILED) یک‌بار، بی‌پرتاب و بی‌نشتِ متن", () => {
    const k = makeKit({ timerOpts: { throwOnAfter: true } });
    const events: PurgeBootstrapEvent[] = [];
    const w = createPurgeStaleWatch({ emit: (e) => void events.push(e), timer: k.timer.timer, read: () => running(0, 0), everyMs: EVERY });
    expect(() => w.start()).not.toThrow();
    w.start();
    expect(events).toEqual([{ type: "purge.watch.halted", reason: "SCHEDULE_FAILED" }]);
    expect(JSON.stringify(events)).not.toContain("secret-timer-failure");
  });

  it("زمان‌سنج در زمان‌بندیِ دورِ دوم می‌پرتابد ⇒ halted و دیگر هیچ", () => {
    const k = makeKit();
    let calls = 0;
    const events: PurgeBootstrapEvent[] = [];
    const timer = {
      after: (fn: () => void, ms: number): unknown => {
        calls += 1;
        if (calls === 2) throw new Error("boom");
        return k.timer.timer.after(fn, ms);
      },
      cancel: (h: unknown): void => k.timer.timer.cancel(h),
    };
    const w = createPurgeStaleWatch({ emit: (e) => void events.push(e), timer, read: () => running(0, 0), everyMs: EVERY });
    w.start();
    k.timer.advance(EVERY);
    expect(events).toEqual([{ type: "purge.watch.halted", reason: "SCHEDULE_FAILED" }]);
    k.timer.advance(10 * EVERY);
    expect(calls).toBe(2);
  });

  it("emit پرتابگر هم start را نمی‌شکند و ناظر ادامه می‌دهد", () => {
    const k = makeKit({ timerOpts: { throwOnAfter: true } });
    const w = createPurgeStaleWatch({
      emit: () => {
        throw new Error("emit");
      },
      timer: k.timer.timer,
      read: () => running(0, 0),
      everyMs: EVERY,
    });
    expect(() => w.start()).not.toThrow();
    const k2 = makeKit();
    let n = 0;
    const w2 = createPurgeStaleWatch({
      emit: () => {
        n += 1;
        throw new Error("emit");
      },
      timer: k2.timer.timer,
      read: () => running(0, 10 * EVERY),
      everyMs: EVERY,
    });
    w2.start();
    for (let i = 0; i < 3; i++) k2.timer.advance(EVERY);
    expect(n).toBe(2); // بررسیِ ۱ و ۲ لاگ می‌شوند (۱، ۲)؛ پرتاب بررسی را متوقف نکرد
    expect(k2.timer.pending()).toBe(1);
  });

  it("cancel پرتابگر خاموشی را نمی‌شکند", () => {
    const k = makeKit();
    const w = createPurgeStaleWatch({
      emit: () => undefined,
      timer: {
        after: (fn, ms) => k.timer.timer.after(fn, ms),
        cancel: () => {
          throw new Error("cancel");
        },
      },
      read: () => running(0, 0),
      everyMs: EVERY,
    });
    w.start();
    expect(() => w.stop()).not.toThrow();
  });
});

describe("stale-watch · طبقه‌بندی و مرز", () => {
  it("دقیقاً روی ۳۰ثانیه تازه است؛ ۳۰٬۰۰۱ ساکت (`>` نه `≥`)", () => {
    const m = make();
    m.w.start();
    m.check(m.late(STALE_LOG_GRACE_MS));
    expect(m.events).toEqual([]);
    m.check(m.late(STALE_LOG_GRACE_MS + 1));
    expect(stalled(m.events)).toHaveLength(1);
    expect(stalled(m.events)[0]!.overdueMs).toBe(STALE_LOG_GRACE_MS + 1);
  });

  it("سررسیدِ آینده (observed < due) ⇒ تازه، نه ساکت و نه خطا", () => {
    const m = make();
    m.w.start();
    m.check(running(5_000_000, 1_000_000));
    expect(m.events).toEqual([]);
  });

  it.each(["idle", "halted", "stopping", "weird", 3, null, undefined])("وضعیتِ حلقه %s ⇒ سنجیده نمی‌شود، حتی با تأخیرِ بسیار", (state) => {
    const m = make();
    m.w.start();
    for (let i = 0; i < 5; i++) m.check({ state, dueAtMs: 0, observedAtMs: 10 ** 12, lastSuccessAtMs: null });
    expect(m.events).toEqual([]);
    expect(m.k.timer.pending()).toBe(1);
  });

  it("نخستین بررسیِ ساکت فوراً لاگ می‌شود؛ سپس ۲، ۴، ۸، ۱۶ (نه میانشان)", () => {
    const m = make();
    m.w.start();
    const at: number[] = [];
    for (let i = 1; i <= 20; i++) {
      const before = m.events.length;
      m.check(m.late(60_000));
      if (m.events.length > before) at.push(i);
    }
    expect(at).toEqual([1, 2, 4, 8, 16]);
    expect(stalled(m.events).map((e) => e.consecutiveChecks)).toEqual([1, 2, 4, 8, 16]);
  });

  it("حجمِ لاگ در ساکتیِ بی‌پایان لگاریتمی است", () => {
    const m = make();
    m.w.start();
    m.box.snap = m.late(60_000);
    for (let i = 0; i < 20_000; i++) m.k.timer.advance(EVERY);
    expect(m.events).toHaveLength(Math.floor(Math.log2(20_000)) + 1);
  });

  it("شکلِ رویدادِ stalled بسته و فریز است؛ lastSuccessAgeMs از همان ساعت", () => {
    const m = make();
    m.w.start();
    m.check(running(1_000, 100_000, 40_000));
    const e = stalled(m.events)[0]!;
    expect(Object.keys(e).sort()).toEqual(["consecutiveChecks", "lastSuccessAgeMs", "overdueMs", "type"]);
    expect(e).toEqual({ type: "purge.loop.stalled", overdueMs: 99_000, lastSuccessAgeMs: 60_000, consecutiveChecks: 1 });
    expect(Object.isFrozen(e)).toBe(true);
  });

  it.each([null, undefined, -1, 1.5, "5", Number.NaN, 2 ** 53])("lastSuccessAtMs نامعتبر (%s) ⇒ lastSuccessAgeMs=null، ساکتی همچنان لاگ می‌شود", (last) => {
    const m = make();
    m.w.start();
    m.check(running(0, 100_000, last));
    expect(stalled(m.events)[0]).toMatchObject({ overdueMs: 100_000, lastSuccessAgeMs: null });
  });

  it("آخرین موفقیتِ «در آینده» (ساعتِ پس‌افتاده) ⇒ سن ۰، نه منفی", () => {
    const m = make();
    m.w.start();
    m.check(running(0, 100_000, 500_000));
    expect(stalled(m.events)[0]!.lastSuccessAgeMs).toBe(0);
  });

  it("اعدادِ بزرگِ امن درست‌اند", () => {
    const m = make();
    m.w.start();
    m.check(running(0, Number.MAX_SAFE_INTEGER, 0));
    expect(stalled(m.events)[0]).toMatchObject({ overdueMs: Number.MAX_SAFE_INTEGER, lastSuccessAgeMs: Number.MAX_SAFE_INTEGER });
  });
});

describe("stale-watch · unstalled و دوره‌ها", () => {
  it("پس از stalled و بازگشت به تازه: یک unstalled با شمارِ بررسی و مدت؛ سپس بی‌صدا", () => {
    const m = make();
    m.w.start();
    m.check(running(0, 100_000));
    m.check(running(0, 130_000));
    m.check(running(200_000, 160_000)); // تازه
    expect(m.events.map((e) => e.type)).toEqual(["purge.loop.stalled", "purge.loop.stalled", "purge.loop.unstalled"]);
    expect(m.events[2]).toEqual({ type: "purge.loop.unstalled", staleChecks: 2, staleForMs: 60_000 });
    m.check(running(200_000, 170_000));
    m.check(running(200_000, 180_000));
    expect(m.events).toHaveLength(3);
  });

  it("دورهٔ تازه دوباره از ۱ شمرده می‌شود (دبونس صفر می‌شود)", () => {
    const m = make();
    m.w.start();
    for (let i = 0; i < 5; i++) m.check(m.late(60_000));
    m.check(running(10 ** 9, 0));
    m.events.length = 0;
    m.check(m.late(60_000));
    expect(stalled(m.events).map((e) => e.consecutiveChecks)).toEqual([1]);
  });

  it("خروج از running (halted/idle) دوره را بی‌صدا می‌بندد: unstalled نمی‌آید", () => {
    const m = make();
    m.w.start();
    m.check(m.late(60_000));
    m.check({ state: "halted", dueAtMs: null, observedAtMs: 1, lastSuccessAtMs: null });
    m.check(running(10 ** 9, 0));
    expect(m.events.map((e) => e.type)).toEqual(["purge.loop.stalled"]);
  });

  it("ساعتِ پس‌افتاده میانِ دوره ⇒ staleForMs=null (نه منفی)", () => {
    const m = make();
    m.w.start();
    m.check(running(0, 500_000));
    m.check(running(10 ** 9, 100_000));
    expect(m.events[1]).toEqual({ type: "purge.loop.unstalled", staleChecks: 1, staleForMs: null });
  });
});

describe("stale-watch · مهرِ نامعتبر و ورودیِ خصمانه", () => {
  it.each([null, undefined, -1, 1.5, "5", Number.NaN, 2 ** 53, {}])("dueAtMs نامعتبر (%s) ⇒ آن بررسی نادیده؛ شمارنده نه بالا می‌رود نه صفر", (bad) => {
    const m = make();
    m.w.start();
    m.check(m.late(60_000)); // 1
    m.check(running(bad, 1_000_000));
    m.check(running(1_000_000, bad));
    m.check(m.late(60_000)); // 2 (نه ۳)
    expect(stalled(m.events).map((e) => e.consecutiveChecks)).toEqual([1, 2]);
    expect(m.k.timer.pending()).toBe(1);
  });

  it("مهرِ نامعتبر پس از stalled ⇒ unstalled نمی‌دهد (نمی‌دانم ≠ تازه)", () => {
    const m = make();
    m.w.start();
    m.check(m.late(60_000));
    m.check(running(null, null));
    expect(m.events.map((e) => e.type)).toEqual(["purge.loop.stalled"]);
  });

  it.each([null, undefined, 5, "x", true])("خروجیِ غیرِ شیء از read (%s) ⇒ نادیده", (v) => {
    const m = make();
    m.w.start();
    m.check(v);
    m.check(v);
    expect(m.events).toEqual([]);
    expect(m.k.timer.pending()).toBe(1);
  });

  it("read می‌پرتابد ⇒ نادیده و ادامه؛ متنِ خطا هرگز لاگ نمی‌شود", () => {
    const m = make();
    m.w.start();
    m.box.throwRead = true;
    for (let i = 0; i < 3; i++) m.k.timer.advance(EVERY);
    expect(m.events).toEqual([]);
    expect(m.k.timer.pending()).toBe(1);
    m.box.throwRead = false;
    m.check(m.late(60_000));
    expect(stalled(m.events)).toHaveLength(1);
    expect(JSON.stringify(m.events)).not.toContain("LEAK-CANARY");
  });

  it.each(["state", "dueAtMs", "observedAtMs", "lastSuccessAtMs"])("getterِ پرتابگرِ %s ⇒ نادیده و ادامه", (key) => {
    const m = make();
    m.w.start();
    const snap = { ...running(0, 100_000, 0) } as Snap;
    Object.defineProperty(snap, key, {
      enumerable: true,
      get() {
        throw new Error("LEAK-CANARY-getter");
      },
    });
    m.check(snap);
    expect(JSON.stringify(m.events)).not.toContain("LEAK-CANARY");
    expect(m.k.timer.pending()).toBe(1);
  });

  it("هر کلید در هر بررسی یک بار خوانده می‌شود (getterِ دوپاسخ‌گو فریب نمی‌دهد)", () => {
    const m = make();
    m.w.start();
    const reads: Record<string, number> = { state: 0, dueAtMs: 0, observedAtMs: 0, lastSuccessAtMs: 0 };
    const snap: Snap = {};
    for (const [key, val] of Object.entries({ state: "running", dueAtMs: 0, observedAtMs: 100_000, lastSuccessAtMs: 0 })) {
      Object.defineProperty(snap, key, {
        enumerable: true,
        get() {
          reads[key] = (reads[key] ?? 0) + 1;
          return val;
        },
      });
    }
    m.check(snap);
    expect(Object.values(reads).every((n) => n === 1)).toBe(true);
  });
});

describe("stale-watch · NO_TIMING (شکست‌بسته)", () => {
  it.each([
    ["بی‌هیچ مهر", { state: "running" }],
    ["فقط due", { state: "running", dueAtMs: 0 }],
    ["بی‌observed", { state: "running", dueAtMs: 0, lastSuccessAtMs: null }],
    ["بی‌lastSuccess", { state: "running", dueAtMs: 0, observedAtMs: 1 }],
  ])("حلقهٔ running با مهرِ ناقص (%s) ⇒ halted(NO_TIMING) یک‌بار و ناظر می‌ایستد", (_n, snap) => {
    const m = make();
    m.w.start();
    m.check(snap);
    expect(m.events).toEqual([{ type: "purge.watch.halted", reason: "NO_TIMING" }]);
    expect(m.k.timer.pending()).toBe(0);
    m.k.timer.advance(20 * EVERY);
    expect(m.events).toHaveLength(1);
    expect(m.box.reads).toBe(1);
  });

  it("کلیدِ موروثی (از prototype) مهر حساب نمی‌شود", () => {
    const m = make();
    m.w.start();
    const proto = { dueAtMs: 0, observedAtMs: 10 ** 9, lastSuccessAtMs: null };
    m.check(Object.assign(Object.create(proto) as object, { state: "running" }));
    expect(m.events).toEqual([{ type: "purge.watch.halted", reason: "NO_TIMING" }]);
  });

  it("حلقهٔ غیر running با مهرِ ناقص halt نمی‌دهد (idle طبیعی است)", () => {
    const m = make();
    m.w.start();
    m.check({ state: "idle" });
    expect(m.events).toEqual([]);
    expect(m.k.timer.pending()).toBe(1);
  });
});

describe("stale-watch · یکپارچگی با بوتِ واقعی (گزینهٔ staleWatchEveryMs)", () => {
  const stalledOnly = (k: ReturnType<typeof makeKit>) => k.rec.events.filter((e) => e.type.startsWith("purge.loop.stalled") || e.type.startsWith("purge.watch"));

  it("بی‌گزینه: هیچ زمان‌سنجِ اضافه‌ای نیست (رفتارِ پیشین)", async () => {
    const k = makeKit();
    await startRatePurgeBootstrapForTest(k.config);
    await flush();
    expect(k.timer.pending()).toBe(1);
  });

  it("با گزینه: یک زمان‌سنجِ اضافه؛ رویدادِ purge.started بی‌تغییر", async () => {
    const k = makeKit();
    await startRatePurgeBootstrapForTest({ ...k.config, staleWatchEveryMs: EVERY });
    await flush();
    expect(k.timer.pending()).toBe(2);
    expect(k.rec.events).toEqual([{ type: "purge.started", created: true, signalsAttached: true }]);
  });

  it.each([0, 999, 3_600_001, 1.5, Number.NaN, -1, "30000", null, true, Number.POSITIVE_INFINITY])("مقدارِ نامعتبرِ %s ⇒ INVALID_CONFIG بی‌هیچ اتصال و زمان‌سنج", async (bad) => {
    const k = makeKit();
    const out = await startRatePurgeBootstrapForTest({ ...k.config, staleWatchEveryMs: bad as number });
    expect(out).toMatchObject({ status: "failed", code: "INVALID_CONFIG" });
    expect((out as { issues: readonly string[] }).issues).toContain("staleWatchEveryMs");
    expect(k.database.opens()).toBe(0);
    expect(k.timer.pending()).toBe(0);
    expect(k.rec.events.map((e) => e.type)).toEqual(["purge.failed"]);
  });

  it.each([STALE_WATCH_MIN_MS, STALE_WATCH_MAX_MS])("مرزِ %i پذیرفته می‌شود", async (v) => {
    const k = makeKit();
    const out = await startRatePurgeBootstrapForTest({ ...k.config, staleWatchEveryMs: v });
    expect(out.status).toBe("started");
  });

  it("stop() ناظر را برمی‌دارد: هیچ تایمر و هیچ رویدادی پس از آن", async () => {
    const k = makeKit();
    const out = await startRatePurgeBootstrapForTest({ ...k.config, staleWatchEveryMs: EVERY });
    await flush();
    if (out.status !== "started") throw new Error("not started");
    await out.handle.stop();
    expect(k.timer.pending()).toBe(0);
    k.timer.advance(100 * EVERY);
    expect(stalledOnly(k)).toEqual([]);
  });

  it("خاموشیِ سیگنالی هم ناظر را برمی‌دارد", async () => {
    const k = makeKit();
    await startRatePurgeBootstrapForTest({ ...k.config, staleWatchEveryMs: EVERY });
    await flush();
    k.signals.emit("SIGTERM");
    await flush(20);
    expect(k.timer.pending()).toBe(0);
  });

  it("بوتِ ناموفق (پایگاه) ناظری نمی‌سازد", async () => {
    const k = makeKit({ databaseOpts: { rejectOpen: true } });
    const out = await startRatePurgeBootstrapForTest({ ...k.config, staleWatchEveryMs: EVERY });
    expect(out).toMatchObject({ status: "failed", code: "DATABASE_UNAVAILABLE" });
    expect(k.timer.pending()).toBe(0);
  });

  it("env خاموش ⇒ حتی گزینهٔ نامعتبر هم لمس نمی‌شود و زمان‌سنجی نیست", async () => {
    const k = makeKit({ env: { RATE_PURGE_LOOP: "off" } });
    const out = await startRatePurgeBootstrapForTest({ ...k.config, staleWatchEveryMs: -5 });
    expect(out).toEqual({ status: "disabled" });
    expect(k.timer.pending()).toBe(0);
  });

  it("دستگیرهٔ موجود (created:false) ناظرِ دوم نمی‌سازد", async () => {
    const k = makeKit();
    await startRatePurgeBootstrapForTest({ ...k.config, staleWatchEveryMs: EVERY });
    await flush();
    const again = await startRatePurgeBootstrapForTest({ ...k.config, staleWatchEveryMs: EVERY });
    expect(again).toMatchObject({ status: "started", created: false });
    expect(k.timer.pending()).toBe(2);
  });

  it("ساکتیِ واقعی: تایمرِ دورِ بعدِ حلقه گم شود ⇒ stalled روی بررسیِ دوم پس از مرز", async () => {
    const t = { v: 1_000_000 };
    const k = makeKit();
    // تایمرِ حلقه (۶۰ثانیه) گم می‌شود؛ فقط ناظر (۱۰ثانیه) و نگهبانِ مهلت زنده‌اند.
    const lossy = {
      after: (fn: () => void, ms: number): unknown => (ms === 60_000 ? {} : k.timer.timer.after(fn, ms)),
      cancel: (h: unknown): void => k.timer.timer.cancel(h),
    };
    await startRatePurgeBootstrapForTest({ ...k.config, timer: lossy, clock: { now: () => t.v }, staleWatchEveryMs: 10_000 });
    await flush();
    const step = async (): Promise<void> => {
      t.v += 10_000;
      k.timer.advance(10_000);
      await flush();
    };
    for (let i = 0; i < 8; i++) await step(); // ۸۰ثانیه: سررسید ۶۰ + مرز ۳۰ = ۹۰
    expect(stalledOnly(k)).toEqual([]);
    await step(); // ۹۰: دقیقاً روی مرز ⇒ هنوز تازه
    expect(stalledOnly(k)).toEqual([]);
    await step(); // ۱۰۰: ۴۰ثانیه دیرکرد ⇒ ساکت
    const ev = stalledOnly(k);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ type: "purge.loop.stalled", overdueMs: 40_000, consecutiveChecks: 1 });
  });
});
