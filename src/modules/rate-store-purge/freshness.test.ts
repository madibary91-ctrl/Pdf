/**
 * مهرهای زمانِ حلقهٔ نگهداشتِ نرخ (ADR-0107): `lastSuccessAtMs` / `dueAtMs` / `observedAtMs` در `status()` — فقط با `clock`ِ تزریقی.
 * ناورداها: ساعت هرگز زمان‌بندی را عوض نمی‌کند؛ ساعتِ بد هرگز حلقه را نمی‌شکند؛ بی‌ساعت ⇒ شکلِ وضعیت مثلِ پیش.
 */
import { describe, expect, it } from "vitest";
import { createRatePurgeLoop } from "./index";
import type { PurgeStatus, RatePurgeLoop } from "./index";
import { controlledStore, DEADLINE, DRAIN, fakeTimer, flush, goodOptions, INTERVAL, LIMIT, MAX_RETRY, prng, RETRY, storeFailure } from "./test-kit";

const BASE = 1_000_000;
const timing = (s: PurgeStatus): { lastSuccessAtMs: number | null; dueAtMs: number | null; observedAtMs: number | null } => ({
  lastSuccessAtMs: s.lastSuccessAtMs ?? null,
  dueAtMs: s.dueAtMs ?? null,
  observedAtMs: s.observedAtMs ?? null,
});

function make(extra: Record<string, unknown> = {}, timerOpts: Parameters<typeof fakeTimer>[0] = {}, withClock = true) {
  const c = controlledStore();
  const t = fakeTimer(timerOpts);
  const clock = { now: (): number => BASE + t.now() };
  const r = createRatePurgeLoop(goodOptions(c.store, t.timer, { ...(withClock ? { clock } : {}), ...extra } as never));
  if (!r.ok) throw new Error(`config: ${r.error.issues.join(",")}`);
  return { c, t, loop: r.value as RatePurgeLoop };
}
const done = async (c: ReturnType<typeof controlledStore>, v: unknown): Promise<void> => {
  c.last().resolve(v);
  await flush();
};
const fail = async (c: ReturnType<typeof controlledStore>, e: unknown): Promise<void> => {
  c.last().reject(e);
  await flush();
};
const TIME_KEYS = ["lastSuccessAtMs", "dueAtMs", "observedAtMs"];

describe("rate-store-purge · مهرِ زمان · بی‌ساعت", () => {
  it("بی‌ساعت: هیچ‌کدام از سه کلید در status نیست (شکلِ وضعیت مثلِ پیش) — حتی پس از موفقیت", async () => {
    const { c, loop } = make({}, {}, false);
    for (const k of TIME_KEYS) expect(Object.keys(loop.status()), k).not.toContain(k);
    loop.start();
    await done(c, 3);
    for (const k of TIME_KEYS) expect(Object.keys(loop.status()), k).not.toContain(k);
    expect(loop.status().lastOutcome).toBe("ok");
  });

  it("clock: undefined صریح ≡ بی‌ساعت", () => {
    const { loop } = make({ clock: undefined }, {}, false);
    expect(Object.keys(loop.status())).not.toContain("dueAtMs");
  });
});

describe("rate-store-purge · مهرِ زمان · با ساعت", () => {
  it("پیش از start: lastSuccessAtMs و dueAtMs تهی، observedAtMs ساعتِ لحظه", () => {
    const { loop } = make();
    expect(timing(loop.status())).toEqual({ lastSuccessAtMs: null, dueAtMs: null, observedAtMs: BASE });
    expect(Object.keys(loop.status())).toEqual(expect.arrayContaining(TIME_KEYS));
  });

  it("start: سررسید = اکنون + مهلتِ دسته (نگهبانِ مهلت)", () => {
    const { loop } = make();
    loop.start();
    expect(loop.status()).toMatchObject({ dueAtMs: BASE + DEADLINE, lastSuccessAtMs: null, observedAtMs: BASE });
  });

  it("observedAtMs هر بار ساعتِ همان لحظه است (نه عکسِ زمانِ آغاز)", () => {
    const { t, loop } = make();
    loop.start();
    t.advance(1234);
    expect(loop.status().observedAtMs).toBe(BASE + 1234);
    t.advance(1);
    expect(loop.status().observedAtMs).toBe(BASE + 1235);
  });

  it("موفقیت: lastSuccessAtMs = لحظهٔ پایانِ دسته؛ سررسید = پایان + intervalMs", async () => {
    const { c, t, loop } = make();
    loop.start();
    t.advance(3_000);
    await done(c, 2);
    expect(loop.status()).toMatchObject({ lastSuccessAtMs: BASE + 3_000, dueAtMs: BASE + 3_000 + INTERVAL });
    expect(t.delays()).toEqual([INTERVAL]);
  });

  it("چرخهٔ بعد: با تیک دوباره سررسید = آغاز + مهلت؛ پس از موفقیتِ تازه lastSuccessAtMs جلو می‌رود", async () => {
    const { c, t, loop } = make();
    loop.start();
    await done(c, 0);
    t.advance(INTERVAL);
    expect(loop.status()).toMatchObject({ inFlight: true, dueAtMs: BASE + INTERVAL + DEADLINE, lastSuccessAtMs: BASE });
    t.advance(500);
    await done(c, 0);
    expect(loop.status()).toMatchObject({ lastSuccessAtMs: BASE + INTERVAL + 500, dueAtMs: BASE + INTERVAL + 500 + INTERVAL });
  });

  it("دستهٔ پُر (پسماندِ بیشتر): سررسید = اکنون + drainPauseMs؛ هر دستهٔ موفق lastSuccessAtMs را جلو می‌برد", async () => {
    const { c, t, loop } = make();
    loop.start();
    t.advance(40);
    await done(c, LIMIT);
    expect(loop.status()).toMatchObject({ lastSuccessAtMs: BASE + 40, dueAtMs: BASE + 40 + DRAIN });
  });

  it("شکست: lastSuccessAtMs مقدارِ پیشین را نگه می‌دارد؛ سررسید = اکنون + پس‌رو (دو برابر در شکستِ دوم)", async () => {
    const { c, t, loop } = make();
    loop.start();
    await done(c, 0);
    t.advance(INTERVAL);
    await fail(c, storeFailure("DB_ERROR", "42501"));
    expect(loop.status()).toMatchObject({ lastSuccessAtMs: BASE, dueAtMs: BASE + INTERVAL + RETRY, consecutiveFailures: 1 });
    t.advance(RETRY);
    await fail(c, storeFailure("DB_ERROR", "42501"));
    expect(loop.status()).toMatchObject({ lastSuccessAtMs: BASE, dueAtMs: BASE + INTERVAL + RETRY + 2 * RETRY, consecutiveFailures: 2 });
  });

  it("پس‌روی نمایی به سقفِ maxRetryMs می‌رسد و سررسید همان را می‌گوید", async () => {
    const { c, t, loop } = make();
    loop.start();
    let last = 0;
    for (let i = 0; i < 8; i++) {
      await fail(c, storeFailure("DB_ERROR"));
      last = loop.status().dueAtMs! - (BASE + t.now());
      t.advance(last);
    }
    expect(last).toBe(MAX_RETRY);
  });

  it("مهلتِ دسته تمام شد (timed_out): سررسید = اکنون + پس‌رو؛ نتیجهٔ دیرهنگام نه lastSuccessAtMs را عوض می‌کند نه سررسید را", async () => {
    const { c, t, loop } = make();
    loop.start();
    const late = c.last();
    t.advance(DEADLINE);
    await flush();
    const before = loop.status();
    expect(before).toMatchObject({ lastOutcome: "timed_out", lastSuccessAtMs: null, dueAtMs: BASE + DEADLINE + RETRY });
    late.resolve(5);
    await flush();
    expect(loop.status()).toMatchObject({ lastSuccessAtMs: null, dueAtMs: before.dueAtMs, totalPurged: 0 });
  });

  it("لرزش: سررسید همان تأخیرِ واقعیِ زمان‌سنج است", async () => {
    const { c, t, loop } = make({ jitterRatio: 0.5, random: () => 0.5 });
    loop.start();
    await done(c, 0);
    expect(t.delays()).toEqual([45_000]);
    expect(loop.status().dueAtMs).toBe(BASE + 45_000);
  });

  it("stop بی‌دسته در جریان: سررسید تهی، lastSuccessAtMs می‌ماند؛ start دوباره آن را پاک نمی‌کند", async () => {
    const { c, t, loop } = make();
    loop.start();
    t.advance(7);
    await done(c, 0);
    await loop.stop();
    expect(loop.status()).toMatchObject({ state: "idle", dueAtMs: null, lastSuccessAtMs: BASE + 7 });
    t.advance(100);
    loop.start();
    expect(loop.status()).toMatchObject({ lastSuccessAtMs: BASE + 7, dueAtMs: BASE + 107 + DEADLINE });
  });

  it("stop با دستهٔ در جریان: در stopping همان سررسیدِ نگهبانِ مهلت؛ پس از پایان تهی", async () => {
    const { c, t, loop } = make();
    loop.start();
    t.advance(10);
    const p = loop.stop();
    expect(loop.status()).toMatchObject({ state: "stopping", dueAtMs: BASE + DEADLINE });
    t.advance(5);
    await done(c, 1);
    await p;
    expect(loop.status()).toMatchObject({ state: "idle", dueAtMs: null, lastSuccessAtMs: BASE + 15 });
  });

  it("halted (شکستِ زمان‌بندی): سررسید تهی (فرضِ پیشرفت نمی‌شود)؛ lastSuccessAtMs می‌ماند", async () => {
    const { c, loop } = make({}, { throwOnAfter: (_ms, call) => call === 2 });
    loop.start();
    await done(c, 0);
    expect(loop.status()).toMatchObject({ state: "halted", haltReason: "SCHEDULE_FAILED", dueAtMs: null, lastSuccessAtMs: BASE });
  });

  it("خروجی منجمد است و فقط همین سه کلیدِ زمانی را دارد", () => {
    const { loop } = make();
    const s = loop.status();
    expect(Object.isFrozen(s)).toBe(true);
    expect(Object.keys(s).filter((k) => /AtMs$/.test(k)).sort()).toEqual(["dueAtMs", "lastSuccessAtMs", "observedAtMs"]);
  });
});

describe("rate-store-purge · مهرِ زمان · ساعتِ بد (هرگز شکستِ حلقه)", () => {
  const BAD: readonly [string, () => unknown][] = [
    ["NaN", () => Number.NaN],
    ["Infinity", () => Number.POSITIVE_INFINITY],
    ["منفی", () => -1],
    ["اعشاری", () => 1.5],
    ["رشته", () => "5"],
    ["null", () => null],
    ["undefined", () => undefined],
    ["شیء", () => ({})],
    ["بزرگ‌تر از امن", () => 2 ** 60],
    [
      "پرتاب",
      () => {
        throw new Error("secret-clock-failure");
      },
    ],
  ];

  for (const [name, bad] of BAD) {
    it(`ساعتِ ${name}: مهرها تهی‌اند ولی زمان‌بندی و شمارنده‌ها دقیقاً مثلِ ساعتِ سالم`, async () => {
      const good = make();
      const broken = make({ clock: { now: bad } });
      for (const x of [good, broken]) {
        x.loop.start();
        await done(x.c, LIMIT);
        x.t.advance(DRAIN);
        await done(x.c, 3);
        x.t.advance(INTERVAL);
      }
      const s = broken.loop.status();
      expect(s).toMatchObject({ lastSuccessAtMs: null, dueAtMs: null, observedAtMs: null });
      expect(broken.t.delays()).toEqual(good.t.delays());
      const g = good.loop.status();
      for (const k of ["state", "runs", "batches", "totalPurged", "lastOutcome", "consecutiveFailures", "inFlight"] as const) expect(s[k], k).toEqual(g[k]);
      expect(JSON.stringify(s)).not.toContain("secret-clock-failure");
    });
  }

  it("ساعتِ نامعتبر پس از موفقیتِ معتبر، lastSuccessAtMs را پاک نمی‌کند (سنِ واقعیِ آخرین موفقیت می‌ماند)", async () => {
    let broken = false;
    const c = controlledStore();
    const t = fakeTimer();
    const r = createRatePurgeLoop(goodOptions(c.store, t.timer, { clock: { now: () => (broken ? Number.NaN : BASE + t.now()) } }));
    if (!r.ok) throw new Error("config");
    const loop = r.value;
    loop.start();
    t.advance(9);
    await done(c, 0);
    expect(loop.status().lastSuccessAtMs).toBe(BASE + 9);
    broken = true;
    t.advance(INTERVAL);
    await done(c, 0);
    expect(loop.status()).toMatchObject({ lastSuccessAtMs: BASE + 9, dueAtMs: null, observedAtMs: null, runs: 2 });
  });

  it("ساعتِ پرتاب‌کننده: start/stop/status هرگز نمی‌پرتابند", async () => {
    const boom = (): never => {
      throw new Error("secret-clock-failure");
    };
    const { c, loop } = make({ clock: { now: boom } });
    expect(() => loop.start()).not.toThrow();
    await done(c, 0);
    expect(() => loop.status()).not.toThrow();
    await expect(loop.stop()).resolves.toEqual({ stopped: true, abandonedInFlight: false });
  });

  it("now با this فراخوانی می‌شود (متدِ ساعتِ کلاس‌دار کار می‌کند)", () => {
    class Clk {
      base = 77;
      now(): number {
        return this.base;
      }
    }
    const { loop } = make({ clock: new Clk() });
    expect(loop.status().observedAtMs).toBe(77);
  });

  it("ساعتِ تزریقی هرگز تصمیمِ زمان‌بندی را نمی‌گیرد: ساعتِ پرشی/برگشتی همان تأخیرها را می‌دهد", async () => {
    const rnd = prng(7);
    const ref = make({}, {}, false);
    const wild = make({ clock: { now: () => Math.floor(rnd() * 1e9) } });
    for (const x of [ref, wild]) {
      x.loop.start();
      await done(x.c, LIMIT);
      x.t.advance(DRAIN);
      await fail(x.c, storeFailure("DB_ERROR"));
      x.t.advance(RETRY);
      await done(x.c, 0);
    }
    expect(wild.t.delays()).toEqual(ref.t.delays());
    expect(wild.c.limits).toEqual(ref.c.limits);
    expect(wild.t.afterCalls()).toBe(ref.t.afterCalls());
  });
});

describe("rate-store-purge · مهرِ زمان · اعتبارسنجیِ گزینهٔ clock (شکستِ بسته)", () => {
  const issues = (clock: unknown): readonly string[] => {
    const r = createRatePurgeLoop(goodOptions(controlledStore().store, fakeTimer().timer, { clock }));
    return r.ok ? [] : r.error.issues;
  };

  for (const [name, v] of [
    ["عدد", 5],
    ["null", null],
    ["شیءِ بی‌now", {}],
    ["now غیرتابع", { now: 1 }],
    ["رشته", "x"],
    ["آرایه", []],
  ] as const) {
    it(`clock ${name} ⇒ INVALID_CONFIG با issue «clock» (ساعتِ نیمه‌کاره بی‌صدا «بی‌ساعت» نمی‌شود)`, () => {
      expect(issues(v)).toEqual(["clock"]);
    });
  }

  it("getterِ پرتابگرِ now ⇒ issue «clock» بی‌پرتاب و بی‌بازتابِ پیام", () => {
    const clock = {
      get now(): never {
        throw new Error("secret-getter");
      },
    };
    const r = createRatePurgeLoop(goodOptions(controlledStore().store, fakeTimer().timer, { clock }));
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("secret-getter");
    expect(r.ok ? [] : r.error.issues).toEqual(["clock"]);
  });

  it("getterِ now فقط یک بار خوانده می‌شود (دو پاسخِ متفاوت ممکن نیست)", () => {
    let reads = 0;
    const clock = {
      get now(): () => number {
        reads += 1;
        return () => 5;
      },
    };
    const r = createRatePurgeLoop(goodOptions(controlledStore().store, fakeTimer().timer, { clock }));
    expect(r.ok).toBe(true);
    if (r.ok) {
      r.value.status();
      r.value.status();
    }
    expect(reads).toBe(1);
  });

  it("issueِ clock با issueهای دیگر ترکیب می‌شود", () => {
    const r = createRatePurgeLoop({ clock: 5 } as never);
    expect(r.ok ? [] : r.error.issues).toEqual(expect.arrayContaining(["store.purgeExpired", "timer.after", "clock"]));
  });
});

describe("rate-store-purge · مهرِ زمان · ویژگیِ تصادفی (ناورداهای وضعیت)", () => {
  for (let seed = 1; seed <= 12; seed++) {
    it(`دنبالهٔ تصادفیِ عملیات (seed=${seed}): سررسید ≡ نزدیک‌ترین زمان‌سنجِ زنده؛ lastSuccessAtMs یکنوا و ≤ observedAtMs`, async () => {
      const rnd = prng(seed * 7919);
      const { c, t, loop } = make();
      const resolved = new Set<number>();
      let lastSeen = -1;
      for (let step = 0; step < 80; step++) {
        const op = Math.floor(rnd() * 7);
        if (op === 0) loop.start();
        else if (op === 1) void loop.stop();
        else if (op <= 3) t.advance(1 + Math.floor(rnd() * 30_000));
        else {
          const open = c.pending.filter((p) => !resolved.has(p.id));
          const p = open[open.length - 1];
          if (p !== undefined) {
            resolved.add(p.id);
            if (op === 4) p.resolve(Math.floor(rnd() * (LIMIT + 1)));
            else if (op === 5) p.reject(storeFailure("DB_ERROR", "08006"));
            else p.resolve(rnd() < 0.5 ? 0 : LIMIT);
          }
        }
        await flush();
        const s = loop.status();
        const now = BASE + t.now();
        expect(s.observedAtMs, `seed ${seed} step ${step}`).toBe(now);
        if (s.state === "running" || s.state === "stopping") {
          const delays = t.delays();
          expect(delays.length, `seed ${seed} step ${step} timers`).toBeGreaterThan(0);
          expect(s.dueAtMs, `seed ${seed} step ${step} due`).toBe(now + delays[0]!);
        } else {
          expect(s.dueAtMs, `seed ${seed} step ${step} not-running`).toBeNull();
        }
        if (s.lastSuccessAtMs !== null && s.lastSuccessAtMs !== undefined) {
          expect(s.lastSuccessAtMs).toBeLessThanOrEqual(now);
          expect(s.lastSuccessAtMs).toBeGreaterThanOrEqual(lastSeen);
          lastSeen = s.lastSuccessAtMs;
        }
      }
    });
  }
});
