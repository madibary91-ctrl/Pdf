/**
 * لاگِ دبونس‌شدهٔ شکستِ دسته‌ها (`createPurgeFailureLog`؛ ADR-0108): آستانه و دوبرابرشدن، بازیابی، halted، ورودیِ بی‌اعتماد، ساعتِ بد و کرانِ حجمِ لاگ.
 */
import { describe, expect, it } from "vitest";
import { createPurgeFailureLog } from "./bootstrap";
import type { PurgeBootstrapEvent } from "./types";

const fail = (code: unknown = "DB_ERROR", pgCode: unknown = null, outcome: unknown = "failed") => ({ type: "batch", outcome, code, pgCode, count: 0, consecutiveFailures: 1 });
const ok = (count = 0) => ({ type: "batch", outcome: "ok", code: null, pgCode: null, count, consecutiveFailures: 0 });

function make(clock: unknown = undefined) {
  const events: PurgeBootstrapEvent[] = [];
  const feed = createPurgeFailureLog({ emit: (e) => void events.push(e), clock });
  return { events, feed };
}
const timeline = (t: { v: number }) => ({ now: () => t.v });

describe("failure-log · آستانه و دوبرابرشدن", () => {
  it("شکستِ ۱ و ۲ بی‌صدا؛ لاگ در ۳، ۶، ۱۲، ۲۴ (نه میانشان)", () => {
    const { events, feed } = make();
    const at: number[] = [];
    for (let i = 1; i <= 30; i++) {
      const before = events.length;
      feed(fail());
      if (events.length > before) at.push(i);
    }
    expect(at).toEqual([3, 6, 12, 24]);
    expect(events.every((e) => e.type === "purge.loop.failing")).toBe(true);
    expect(events.map((e) => (e.type === "purge.loop.failing" ? e.consecutiveFailures : -1))).toEqual([3, 6, 12, 24]);
  });

  it("حجمِ لاگ در خرابیِ بی‌پایان لگاریتمی است", () => {
    const { events, feed } = make();
    for (let i = 0; i < 100_000; i++) feed(fail());
    expect(events.length).toBe(Math.floor(Math.log2(100_000 / 3)) + 1);
    expect(events.length).toBeLessThanOrEqual(16);
  });

  it("timed_out هم شکستِ پیاپی است و با failed شمارده می‌شود", () => {
    const { events, feed } = make();
    feed(fail("TIMED_OUT", null, "timed_out"));
    feed(fail("DB_ERROR"));
    feed(fail("TIMED_OUT", null, "timed_out"));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "purge.loop.failing", code: "TIMED_OUT", consecutiveFailures: 3 });
  });

  it("رویدادِ لاگ‌شده کدِ همان دستهٔ آستانه را دارد (نه نخستین)", () => {
    const { events, feed } = make();
    feed(fail("NOT_MIGRATED"));
    feed(fail("NOT_MIGRATED"));
    feed(fail("DB_ERROR", "42501"));
    expect(events[0]).toMatchObject({ code: "DB_ERROR", pgCode: "42501" });
  });
});

describe("failure-log · بازیابی", () => {
  it("شکستِ گذرای زیرِ آستانه بی‌لاگ می‌آید و می‌رود (حتی بازیابی)", () => {
    const { events, feed } = make();
    feed(fail());
    feed(fail());
    feed(ok());
    expect(events).toEqual([]);
  });

  it("پس از failing: دقیقاً یک recovered؛ شمارنده از نو (آستانه دوباره ۳)", () => {
    const { events, feed } = make();
    for (let i = 0; i < 7; i++) feed(fail());
    feed(ok());
    feed(ok());
    expect(events.map((e) => e.type)).toEqual(["purge.loop.failing", "purge.loop.failing", "purge.loop.recovered"]);
    expect(events[2]).toMatchObject({ failedBatches: 7 });
    feed(fail());
    feed(fail());
    expect(events).toHaveLength(3);
    feed(fail());
    expect(events).toHaveLength(4);
    expect(events[3]).toMatchObject({ type: "purge.loop.failing", consecutiveFailures: 3 });
  });

  it("موفقیتِ بی‌خرابی هیچ لاگی نمی‌سازد", () => {
    const { events, feed } = make();
    for (let i = 0; i < 50; i++) feed(ok(i));
    expect(events).toEqual([]);
  });
});

describe("failure-log · halted", () => {
  it("هر halted لاگ می‌شود (بی‌دبونس) و با شمارندهٔ شکست کاری ندارد", () => {
    const { events, feed } = make();
    feed({ type: "halted", reason: "SCHEDULE_FAILED" });
    feed({ type: "halted", reason: "SCHEDULE_FAILED" });
    expect(events).toEqual([
      { type: "purge.loop.halted", reason: "SCHEDULE_FAILED" },
      { type: "purge.loop.halted", reason: "SCHEDULE_FAILED" },
    ]);
  });
  it.each([undefined, null, "OTHER", 1, {}])("دلیلِ ناشناخته %j ⇒ بی‌لاگ", (reason) => {
    const { events, feed } = make();
    feed({ type: "halted", reason });
    expect(events).toEqual([]);
  });
});

describe("failure-log · ساعت فقط برای فاصله‌هاست", () => {
  it("sinceLastSuccessMs و downMs با ساعتِ سالم", () => {
    const t = { v: 1_000 };
    const { events, feed } = make(timeline(t));
    feed(ok());
    t.v = 5_000;
    feed(fail());
    t.v = 8_000;
    feed(fail());
    t.v = 20_000;
    feed(fail());
    expect(events[0]).toMatchObject({ type: "purge.loop.failing", sinceLastSuccessMs: 19_000 });
    t.v = 50_000;
    feed(ok());
    expect(events[1]).toEqual({ type: "purge.loop.recovered", failedBatches: 3, downMs: 45_000 });
  });

  it("بی‌موفقیتِ پیشین ⇒ sinceLastSuccessMs=null", () => {
    const t = { v: 1_000 };
    const { events, feed } = make(timeline(t));
    for (let i = 0; i < 3; i++) feed(fail());
    expect(events[0]).toMatchObject({ sinceLastSuccessMs: null });
  });

  it("ساعتِ پس‌رو ⇒ فاصلهٔ منفی هرگز گزارش نمی‌شود (null)", () => {
    const t = { v: 9_000 };
    const { events, feed } = make(timeline(t));
    feed(ok());
    t.v = 1_000;
    for (let i = 0; i < 3; i++) feed(fail());
    expect(events[0]).toMatchObject({ sinceLastSuccessMs: null });
  });

  const bad: [string, unknown][] = [
    ["بی‌ساعت", undefined],
    ["null", null],
    ["بی‌now", {}],
    ["now غیرتابع", { now: 5 }],
    ["NaN", { now: () => Number.NaN }],
    ["منفی", { now: () => -1 }],
    ["اعشاری", { now: () => 1.5 }],
    ["رشته", { now: () => "1" }],
    ["ناامن", { now: () => 2 ** 60 }],
    ["پرتاب", { now: () => { throw new Error("secret-clock"); } }],
  ];
  it.each(bad)("ساعتِ %s: لاگ و دبونس عیناً مثلِ ساعتِ سالم، فاصله‌ها null", (_n, clock) => {
    const { events, feed } = make(clock);
    feed(ok());
    for (let i = 0; i < 6; i++) feed(fail());
    feed(ok());
    expect(events.map((e) => e.type)).toEqual(["purge.loop.failing", "purge.loop.failing", "purge.loop.recovered"]);
    expect(events[0]).toMatchObject({ sinceLastSuccessMs: null });
    expect(events[2]).toMatchObject({ downMs: null });
  });

  it("getterِ پرتابگرِ now ساعت را بد می‌کند، نه لاگ را", () => {
    const clock = Object.defineProperty({}, "now", { get: () => { throw new Error("boom"); } });
    const { events, feed } = make(clock);
    for (let i = 0; i < 3; i++) feed(fail());
    expect(events).toHaveLength(1);
  });
});

describe("failure-log · ورودیِ بی‌اعتماد", () => {
  it("کدِ نامعتبر ⇒ UNKNOWN و SQLSTATE نامعتبر ⇒ null؛ هیچ مقدارِ بیگانه‌ای بازتاب نمی‌شود", () => {
    const { events, feed } = make();
    const secret = ["postgres:", "//user:LEAK-CANARY@host/db"].join("");
    feed(fail(secret, secret));
    feed(fail(secret, secret));
    feed(fail(secret, secret));
    expect(events[0]).toMatchObject({ code: "UNKNOWN", pgCode: null });
    expect(JSON.stringify(events)).not.toContain("LEAK-CANARY");
  });
  it.each([[undefined], [null], [5], [{}], [["DB_ERROR"]], ["db_error"], ["A".repeat(33)]])("کدِ %j ⇒ UNKNOWN", (code) => {
    const { events, feed } = make();
    for (let i = 0; i < 3; i++) feed({ ...fail(), code });
    expect(events[0]).toMatchObject({ code: "UNKNOWN" });
  });
  it.each([["42501"], ["08006"], ["P0001"]])("SQLSTATEِ %s می‌ماند", (pg) => {
    const { events, feed } = make();
    for (let i = 0; i < 3; i++) feed(fail("DB_ERROR", pg));
    expect(events[0]).toMatchObject({ pgCode: pg });
  });
  it.each([["4250"], ["425011"], ["42 01"], ["abcde"], [42501]])("SQLSTATEِ نامعتبرِ %j ⇒ null", (pg) => {
    const { events, feed } = make();
    for (let i = 0; i < 3; i++) feed(fail("DB_ERROR", pg));
    expect(events[0]).toMatchObject({ pgCode: null });
  });

  const garbage: unknown[] = [undefined, null, 0, "batch", [], {}, { type: "batch" }, { type: "batch", outcome: "weird" }, { type: "other" }, { type: 5 }, { type: "batch", outcome: ["ok"] }];
  it.each(garbage.map((g) => [JSON.stringify(g) ?? "undefined", g] as const))("رویدادِ نامعتبرِ %s بی‌اثر و بی‌پرتاب", (_n, g) => {
    const { events, feed } = make();
    for (let i = 0; i < 5; i++) expect(() => feed(g)).not.toThrow();
    expect(events).toEqual([]);
  });

  it("رویدادِ نامعتبر شمارنده را نه بالا می‌برد نه صفر می‌کند", () => {
    const { events, feed } = make();
    feed(fail());
    feed(fail());
    feed({ type: "batch", outcome: "weird" });
    feed(null);
    expect(events).toEqual([]);
    feed(fail());
    expect(events).toHaveLength(1);
  });

  it("getterِ پرتابگر روی رویداد بلعیده می‌شود", () => {
    const { events, feed } = make();
    const evil = { type: "batch", get outcome(): never { throw new Error("secret-getter"); } };
    expect(() => feed(evil)).not.toThrow();
    expect(events).toEqual([]);
  });

  it("emit که می‌پرتابد/خراب است: تابعِ لاگ هرگز نمی‌پرتابد (بوت emit را خودش بسته می‌کند، این کمربندِ دوم است)", () => {
    const feed = createPurgeFailureLog({
      emit: () => {
        throw new Error("secret-emit");
      },
      clock: undefined,
    });
    for (let i = 0; i < 10; i++) expect(() => feed(fail())).not.toThrow();
    expect(() => feed(ok())).not.toThrow();
    expect(() => feed({ type: "halted", reason: "SCHEDULE_FAILED" })).not.toThrow();
  });
});

describe("failure-log · ناوردای تصادفی", () => {
  it.each([11, 22, 33, 44, 55])("دنباله %i: failingها فقط در 3·2^k و recovered فقط پس از failing، هر دوره یکی", (seed) => {
    let a = seed;
    const rnd = (): number => {
      a = (a * 1103515245 + 12345) & 0x7fffffff;
      return a / 0x7fffffff;
    };
    const { events, feed } = make();
    let streak = 0;
    let loggedInEpisode = false;
    const expected: string[] = [];
    for (let i = 0; i < 2000; i++) {
      if (rnd() < 0.92) {
        streak += 1;
        feed(fail());
        if (streak >= 3 && Number.isInteger(Math.log2(streak / 3))) {
          expected.push(`F${streak}`);
          loggedInEpisode = true;
        }
      } else {
        feed(ok());
        if (loggedInEpisode) expected.push(`R${streak}`);
        streak = 0;
        loggedInEpisode = false;
      }
    }
    const got = events.map((e) => (e.type === "purge.loop.failing" ? `F${e.consecutiveFailures}` : e.type === "purge.loop.recovered" ? `R${e.failedBatches}` : "?"));
    expect(got).toEqual(expected);
  });
});
