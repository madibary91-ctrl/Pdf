/**
 * شنوندهٔ رویدادِ حلقهٔ نگهداشت (`onEvent`؛ ADR-0108): محتوا و ترتیبِ رویدادها، «شنونده هرگز رفتارِ حلقه را عوض نمی‌کند»، ورودیِ نامعتبر و ناوردای تصادفی.
 */
import { describe, expect, it } from "vitest";
import { createRatePurgeLoop } from "./loop";
import { controlledStore, DEADLINE, fakeTimer, flush, goodOptions, INTERVAL, LIMIT, prng, RETRY, storeFailure } from "./test-kit";
import type { PurgeLoopEvent } from "./types";

type Rec = { events: PurgeLoopEvent[]; onEvent: (e: PurgeLoopEvent) => void };
const recorder = (): Rec => {
  const events: PurgeLoopEvent[] = [];
  return { events, onEvent: (e) => void events.push(e) };
};

function make(extra: Record<string, unknown> = {}, timerOpts: Parameters<typeof fakeTimer>[0] = {}) {
  const t = fakeTimer(timerOpts);
  const s = controlledStore();
  const rec = recorder();
  const r = createRatePurgeLoop(goodOptions(s.store, t.timer, { onEvent: rec.onEvent, ...extra }));
  if (!r.ok) throw new Error(`bad config: ${r.error.issues.join(",")}`);
  return { loop: r.value, t, s, rec };
}

describe("rate-store-purge · onEvent · محتوای رویداد batch", () => {
  it("دستهٔ موفق: outcome=ok، count، بی‌کد، consecutiveFailures=۰", async () => {
    const { loop, s, rec } = make();
    loop.start();
    s.last().resolve(7);
    await flush();
    expect(rec.events).toEqual([{ type: "batch", outcome: "ok", code: null, pgCode: null, count: 7, consecutiveFailures: 0 }]);
  });

  it("شکستِ ذخیره: کدِ بسته و SQLSTATE؛ شمارنده بالا می‌رود و با موفقیت صفر می‌شود", async () => {
    const { loop, s, t, rec } = make();
    loop.start();
    s.last().reject(storeFailure("DB_ERROR", "42501"));
    await flush();
    t.advance(RETRY);
    await flush();
    s.last().reject(storeFailure("NOT_MIGRATED"));
    await flush();
    t.advance(RETRY * 2);
    await flush();
    s.last().resolve(0);
    await flush();
    expect(rec.events.map((e) => (e.type === "batch" ? [e.outcome, e.code, e.pgCode, e.consecutiveFailures] : e.type))).toEqual([
      ["failed", "DB_ERROR", "42501", 1],
      ["failed", "NOT_MIGRATED", null, 2],
      ["ok", null, null, 0],
    ]);
  });

  it("کدِ ناشناخته ⇒ PURGE_THREW؛ نتیجهٔ نامعتبر ⇒ INVALID_RESULT؛ هرگز متنِ خطا", async () => {
    const { loop, s, t, rec } = make();
    loop.start();
    s.last().reject(new Error(["postgres:", "//user:LEAK-CANARY@host/db"].join("")));
    await flush();
    t.advance(RETRY);
    await flush();
    s.last().resolve(LIMIT + 1);
    await flush();
    const codes = rec.events.map((e) => (e.type === "batch" ? e.code : null));
    expect(codes).toEqual(["PURGE_THREW", "INVALID_RESULT"]);
    expect(JSON.stringify(rec.events)).not.toContain("LEAK-CANARY");
  });

  it("دستهٔ بی‌پاسخ: یک رویدادِ timed_out؛ نتیجهٔ دیرهنگامش رویدادِ دوم نمی‌سازد", async () => {
    const { loop, s, t, rec } = make();
    loop.start();
    const first = s.last();
    t.advance(DEADLINE);
    await flush();
    first.resolve(5);
    await flush();
    expect(rec.events).toEqual([{ type: "batch", outcome: "timed_out", code: "TIMED_OUT", pgCode: null, count: 0, consecutiveFailures: 1 }]);
  });

  it("رویدادها فریز‌شده‌اند و دستکاریِ شنونده به حلقه نمی‌رسد", async () => {
    const seen: PurgeLoopEvent[] = [];
    const { loop, s } = make({
      onEvent: (e: PurgeLoopEvent) => {
        seen.push(e);
        try {
          (e as { count?: number }).count = 999;
        } catch {
          // حالتِ strict پرتاب می‌کند
        }
      },
    });
    loop.start();
    s.last().resolve(3);
    await flush();
    expect(Object.isFrozen(seen[0])).toBe(true);
    expect(loop.status().totalPurged).toBe(3);
  });

  it("دورِ پُرِ چنددسته‌ای: به‌ازای هر دسته یک رویداد", async () => {
    const { loop, s, t, rec } = make();
    loop.start();
    s.last().resolve(LIMIT);
    await flush();
    t.advance(250);
    await flush();
    s.last().resolve(1);
    await flush();
    expect(rec.events.map((e) => (e.type === "batch" ? e.count : -1))).toEqual([LIMIT, 1]);
    expect(loop.status().batches).toBe(2);
  });

  it("با stop() در جریان: دستهٔ آخر رویداد می‌دهد و خاموشی کامل می‌شود", async () => {
    const { loop, s, rec } = make();
    loop.start();
    const stopped = loop.stop();
    s.last().resolve(2);
    await stopped;
    expect(rec.events).toEqual([{ type: "batch", outcome: "ok", code: null, pgCode: null, count: 2, consecutiveFailures: 0 }]);
    expect(loop.status().state).toBe("idle");
  });
});

describe("rate-store-purge · onEvent · halted", () => {
  it("شکستِ زمان‌سنج پس از دسته: ترتیبِ batch سپس halted، یک‌بار", async () => {
    const { loop, s, rec } = make({}, { throwOnAfter: (_ms, call) => call === 2 });
    loop.start();
    s.last().resolve(0);
    await flush();
    expect(rec.events.map((e) => e.type)).toEqual(["batch", "halted"]);
    expect(rec.events[1]).toEqual({ type: "halted", reason: "SCHEDULE_FAILED" });
    expect(loop.status().state).toBe("halted");
  });

  it("شکستِ نگهبانِ مهلت در تیکِ بعدی: halted بی‌دسته", async () => {
    const { loop, s, t, rec } = make({}, { throwOnAfter: (_ms, call) => call === 3 });
    loop.start();
    s.last().resolve(0);
    await flush();
    t.advance(INTERVAL);
    await flush();
    expect(rec.events.map((e) => e.type)).toEqual(["batch", "halted"]);
    expect(loop.status().haltReason).toBe("SCHEDULE_FAILED");
  });

  it("start() ناموفق: halted و بازگشتِ SCHEDULE_FAILED", () => {
    const { loop, rec } = make({}, { throwOnAfter: () => true });
    expect(loop.start()).toEqual({ started: false, reason: "SCHEDULE_FAILED" });
    expect(rec.events).toEqual([{ type: "halted", reason: "SCHEDULE_FAILED" }]);
  });

  it("start() دوباره پس از halted: هر توقف یک اعلان دارد", () => {
    let fail = true;
    const { loop, rec } = make({}, { throwOnAfter: () => fail });
    loop.start();
    loop.start();
    fail = false;
    expect(loop.start()).toEqual({ started: true });
    expect(rec.events.map((e) => e.type)).toEqual(["halted", "halted"]);
  });
});

describe("rate-store-purge · onEvent · شنونده رفتارِ حلقه را عوض نمی‌کند", () => {
  it("شنونده‌ای که می‌پرتابد/وعدهٔ ردشده می‌دهد: وضعیت، تأخیرها و فراخوانی‌ها عیناً مثلِ بی‌شنونده", async () => {
    const run = async (hook: unknown) => {
      const t = fakeTimer();
      const s = controlledStore();
      const r = createRatePurgeLoop(goodOptions(s.store, t.timer, hook === undefined ? {} : { onEvent: hook }));
      if (!r.ok) throw new Error("cfg");
      r.value.start();
      const trace: unknown[] = [];
      const script: (() => void)[] = [
        () => s.last().resolve(LIMIT),
        () => s.last().reject(storeFailure("DB_ERROR", "08006")),
        () => s.last().resolve(0),
        () => t.advance(DEADLINE),
      ];
      for (const step of script) {
        step();
        await flush();
        t.advance(RETRY * 4);
        await flush();
        trace.push({ st: r.value.status(), d: t.delays(), a: t.afterCalls(), c: s.calls() });
      }
      return trace;
    };
    const base = await run(undefined);
    const throwing = await run(() => {
      throw new Error("secret-hook");
    });
    const rejecting = await run(() => Promise.reject(new Error("secret-hook")));
    expect(throwing).toEqual(base);
    expect(rejecting).toEqual(base);
  });

  it("شنونده‌ای که stop() می‌زند: زمان‌بندیِ بعدی پیش‌تر کامل شده بود، پس هیچ تایمرِ یتیمی نمی‌ماند", async () => {
    const holder: { loop?: { stop(): Promise<unknown> } } = {};
    const { loop, s, t } = make({ onEvent: () => void holder.loop?.stop() });
    holder.loop = loop;
    loop.start();
    s.last().resolve(0);
    await flush();
    expect(loop.status().state).toBe("idle");
    expect(t.pending()).toBe(0);
  });

  it("شنونده‌ای که start() را دوباره می‌زند: ALREADY_RUNNING و حلقه سالم می‌ماند", async () => {
    const results: unknown[] = [];
    const holder: { loop?: { start(): unknown } } = {};
    const { loop, s } = make({ onEvent: () => void results.push(holder.loop?.start()) });
    holder.loop = loop;
    loop.start();
    s.last().resolve(0);
    await flush();
    expect(results).toEqual([{ started: false, reason: "ALREADY_RUNNING" }]);
    expect(loop.status().state).toBe("running");
  });

  it("مقدارِ بازگشتیِ شنونده نادیده است و با this=undefined صدا زده می‌شود", async () => {
    const thisSeen: unknown[] = [];
    const { loop, s } = make({
      onEvent: function (this: unknown) {
        thisSeen.push(this);
        return { then: 1, stop: true };
      },
    });
    loop.start();
    s.last().resolve(1);
    await flush();
    expect(thisSeen).toEqual([undefined]);
    expect(loop.status().state).toBe("running");
  });

  it("بی‌شنونده: شکلِ وضعیت و کلیدهای حلقه مثلِ پیش از ADR-0108", () => {
    const t = fakeTimer();
    const s = controlledStore();
    const r = createRatePurgeLoop(goodOptions(s.store, t.timer));
    if (!r.ok) throw new Error("cfg");
    expect(Object.keys(r.value).sort()).toEqual(["start", "status", "stop"]);
    expect(Object.keys(r.value.status())).not.toContain("onEvent");
  });
});

describe("rate-store-purge · onEvent · اعتبارسنجیِ گزینه", () => {
  const cfg = (v: unknown) => {
    const t = fakeTimer();
    const s = controlledStore();
    return createRatePurgeLoop(goodOptions(s.store, t.timer, { onEvent: v }));
  };
  it.each([null, 0, "fn", {}, [], true])("غیرتابعِ %j ⇒ INVALID_CONFIG با issueِ onEvent", (v) => {
    const r = cfg(v);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.issues).toEqual(["onEvent"]);
  });
  it("undefined صریح یعنی نبودن (مجاز)", () => {
    expect(cfg(undefined).ok).toBe(true);
  });
  it("تابع مجاز است", () => {
    expect(cfg(() => undefined).ok).toBe(true);
  });
});

describe("rate-store-purge · onEvent · ناوردای تصادفی", () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])("دنبالهٔ تصادفیِ %i: رویدادها ≡ وضعیت", async (seed) => {
    const rnd = prng(seed * 7919);
    const { loop, s, t, rec } = make();
    loop.start();
    let guard = 0;
    for (let i = 0; i < 60 && guard < 400; i++, guard++) {
      const roll = rnd();
      if (s.pending.length > 0 && s.pending[s.pending.length - 1] && roll < 0.8) {
        const call = s.last();
        const r = rnd();
        if (r < 0.5) call.resolve(Math.floor(rnd() * (LIMIT + 1)));
        else if (r < 0.8) call.reject(storeFailure("DB_ERROR", "40001"));
        else call.resolve(-1);
      } else {
        t.advance(Math.floor(rnd() * DEADLINE * 2));
      }
      await flush();
    }
    const st = loop.status();
    const batches = rec.events.filter((e): e is Extract<PurgeLoopEvent, { type: "batch" }> => e.type === "batch");
    const ok = batches.filter((e) => e.outcome === "ok");
    expect(ok.reduce((a, e) => a + e.count, 0)).toBe(st.totalPurged);
    expect(batches.length).toBeLessThanOrEqual(st.batches);
    const last = batches[batches.length - 1];
    if (last !== undefined) expect(last.consecutiveFailures).toBe(st.consecutiveFailures);
    // شمارنده فقط با شکست بالا می‌رود و با موفقیت صفر می‌شود
    let prev = 0;
    for (const e of batches) {
      expect(e.consecutiveFailures).toBe(e.outcome === "ok" ? 0 : prev + 1);
      prev = e.consecutiveFailures;
    }
  });
});
