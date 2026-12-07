/**
 * کهنگیِ «زنده ولی ساکت» در پروب (ADR-0107): `timing` اختیاریِ نمایشِ active ← `detail.freshness` و `LOOP_STALE`.
 * ناورداها: نبودنِ `timing` = رفتارِ پیشین بی‌هیچ کلیدِ اضافه؛ حضورِ نامعتبرش = `INVALID_SNAPSHOT`؛ فقط حلقهٔ `running` سنجیده می‌شود؛
 * `LOOP_STALE` فقط ready را ۵۰۳ می‌کند؛ مرزِ دقیقِ `> STALE_GRACE_MS`.
 */
import { describe, expect, it } from "vitest";
import { STALE_GRACE_MS, probeRatePurge } from "./evaluate";
import { probeHttpResponse } from "./http";
import { parseSnapshot, parseTiming } from "./snapshot";
import { active, goodLoop, storeWith } from "./test-kit";

const NOW = 5_000_000;
const timing = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ nowMs: NOW, dueAtMs: NOW, lastSuccessAtMs: NOW - 60_000, ...over });
const run = (loopOver: Record<string, unknown>, timingOver: Record<string, unknown> | null, handle = "running") =>
  storeWith(active(handle, goodLoop({ state: "running", ...loopOver }), timingOver === null ? {} : { timing: timing(timingOver) }));
const codes = (s: Record<symbol, unknown>): [number, number, number] => [probeRatePurge(s, "live").httpStatus, probeRatePurge(s, "startup").httpStatus, probeRatePurge(s, "ready").httpStatus];

describe("rate-purge-probe · کهنگی · ثابت‌ها", () => {
  it("تأخیرِ مجازِ زمان‌سنج ۳۰ ثانیه است (ثابتِ کد، نه env)", () => {
    expect(STALE_GRACE_MS).toBe(30_000);
  });
});

describe("rate-purge-probe · کهنگی · parseTiming", () => {
  it("مقدارهای معتبر؛ dueAtMs و lastSuccessAtMs می‌توانند null باشند", () => {
    expect(parseTiming({ nowMs: 5, dueAtMs: 0, lastSuccessAtMs: 3 })).toEqual({ nowMs: 5, dueAtMs: 0, lastSuccessAtMs: 3 });
    expect(parseTiming({ nowMs: 5, dueAtMs: null, lastSuccessAtMs: null })).toEqual({ nowMs: 5, dueAtMs: null, lastSuccessAtMs: null });
    expect(parseTiming({ nowMs: Number.MAX_SAFE_INTEGER, dueAtMs: 0, lastSuccessAtMs: null })).not.toBeNull();
  });

  const BAD: readonly [string, unknown][] = [
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["منفی", -1],
    ["اعشاری", 1.5],
    ["رشته", "5"],
    ["شیء", {}],
    ["بیش از امن", 2 ** 60],
    ["boolean", true],
  ];
  for (const [name, bad] of BAD) {
    it(`مقدارِ ${name} در هر سه کلید ⇒ null`, () => {
      expect(parseTiming({ nowMs: bad, dueAtMs: 1, lastSuccessAtMs: 1 })).toBeNull();
      expect(parseTiming({ nowMs: 1, dueAtMs: bad, lastSuccessAtMs: 1 })).toBeNull();
      expect(parseTiming({ nowMs: 1, dueAtMs: 1, lastSuccessAtMs: bad })).toBeNull();
    });
  }

  it("nowMs الزامی و غیرتهی است؛ کلیدِ نبود ≠ null برای dueAtMs/lastSuccessAtMs", () => {
    expect(parseTiming({ nowMs: null, dueAtMs: 1, lastSuccessAtMs: 1 })).toBeNull();
    expect(parseTiming({ dueAtMs: 1, lastSuccessAtMs: 1 })).toBeNull();
    expect(parseTiming({ nowMs: 1, lastSuccessAtMs: 1 })).toBeNull();
    expect(parseTiming({ nowMs: 1, dueAtMs: 1 })).toBeNull();
  });

  it("غیرِشیء/آرایه/null ⇒ null؛ ویژگیِ ارثی نادیده؛ فیلدِ اضافه دور ریخته", () => {
    for (const v of [null, undefined, 5, "x", true]) expect(parseTiming(v)).toBeNull();
    expect(parseTiming(Object.create({ nowMs: 1, dueAtMs: 1, lastSuccessAtMs: 1 }))).toBeNull();
    expect(parseTiming({ nowMs: 1, dueAtMs: 2, lastSuccessAtMs: null, message: "LEAK", extra: 9 })).toEqual({ nowMs: 1, dueAtMs: 2, lastSuccessAtMs: null });
  });
});

describe("rate-purge-probe · کهنگی · parseSnapshot", () => {
  it("بی‌timing: نمایشِ active همان شکلِ پیشین (بی‌کلیدِ timing)", () => {
    const s = parseSnapshot(active("running", goodLoop()));
    expect(s).not.toBeNull();
    expect(Object.keys(s ?? {})).not.toContain("timing");
  });

  it("با timing معتبر: در نمایش می‌آید (با loop تهی هم)", () => {
    expect(parseSnapshot(active("running", goodLoop(), { timing: timing() }))).toMatchObject({ phase: "active", timing: { nowMs: NOW } });
    expect(parseSnapshot(active("running", null, { timing: timing() }))).toMatchObject({ loop: null, timing: { nowMs: NOW } });
  });

  it("کلیدِ timing نامعتبر ⇒ کلِ نمایش نامعتبر (null)؛ حتی null/undefined صریح", () => {
    for (const bad of [null, undefined, 5, "x", [], { nowMs: -1, dueAtMs: 1, lastSuccessAtMs: 1 }, { nowMs: 1 }]) {
      expect(parseSnapshot(active("running", goodLoop(), { timing: bad })), String(JSON.stringify(bad))).toBeNull();
    }
  });

  it("timingِ ارثی نادیده (آلودگیِ prototype نمایش را «سنجیده‌شده» نمی‌کند)", () => {
    const snap = Object.assign(Object.create({ timing: timing() }) as Record<string, unknown>, { phase: "active", handle: "running", loop: goodLoop() });
    const s = parseSnapshot(snap);
    expect(s).not.toBeNull();
    expect(Object.keys(s ?? {})).not.toContain("timing");
  });

  it("timing برای disabled/failed نادیده است (این فازها حلقه ندارند)", () => {
    expect(parseSnapshot({ phase: "disabled", timing: timing() })).toEqual({ phase: "disabled" });
    expect(parseSnapshot({ phase: "failed", code: "INVALID_ENV", timing: 5 })).toEqual({ phase: "failed", code: "INVALID_ENV" });
  });
});

describe("rate-purge-probe · کهنگی · مرزِ دقیق", () => {
  for (const [name, overdue, stale] of [
    ["سررسید هنوز نرسیده (آینده)", -5_000, false],
    ["دقیقاً در سررسید", 0, false],
    ["یک میلی‌ثانیه گذشته", 1, false],
    ["یک میلی‌ثانیه پیش از مرز", STALE_GRACE_MS - 1, false],
    ["دقیقاً روی مرز (≤ ⇒ تازه)", STALE_GRACE_MS, false],
    ["یک میلی‌ثانیه پس از مرز", STALE_GRACE_MS + 1, true],
    ["ساعت‌ها گذشته", 3_600_000, true],
  ] as const) {
    it(`${name} (overdue=${overdue}) ⇒ ${stale ? "LOOP_STALE" : "تازه"}`, () => {
      const store = run({}, { nowMs: NOW, dueAtMs: NOW - overdue });
      const r = probeRatePurge(store, "ready");
      expect(r.httpStatus).toBe(stale ? 503 : 200);
      expect(r.body.reason).toBe(stale ? "LOOP_STALE" : null);
      expect(r.body.detail?.freshness).toEqual({ status: stale ? "stale" : "fresh", overdueMs: Math.max(0, overdue), lastSuccessAgeMs: 60_000 });
      expect(r.body.state).toBe("running");
    });
  }

  it("ساکت ⇒ فقط ready ۵۰۳؛ live و startup ۲۰۰ (بوت شد، سالم نیست؛ ریستارت درمان نیست)", () => {
    expect(codes(run({}, { dueAtMs: NOW - STALE_GRACE_MS - 1 }))).toEqual([200, 200, 503]);
  });

  it("شکستِ ready با ساکت‌بودن: ok=false، بدنهٔ بسته و بی‌نشتی", () => {
    const r = probeRatePurge(run({}, { dueAtMs: 0 }), "ready");
    expect(r.body).toMatchObject({ probe: "ready", ok: false, state: "running", reason: "LOOP_STALE" });
    expect(Object.keys(r.body).sort()).toEqual(["detail", "ok", "probe", "reason", "state"]);
  });

  it("خطِ HTTP: ۵۰۳، no-store و freshness در بدنهٔ JSON", async () => {
    const res = probeHttpResponse(run({}, { dueAtMs: NOW - 100_000 }), "ready");
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ reason: "LOOP_STALE", detail: { freshness: { status: "stale", overdueMs: 100_000 } } });
  });
});

describe("rate-purge-probe · کهنگی · فقط حلقهٔ running سنجیده می‌شود", () => {
  const stale = { dueAtMs: 0 };

  it("حلقهٔ idle (هنوز start نشده/متوقف) ⇒ بی‌freshness و ۲۰۰ (سررسیدِ بی‌معنی)", () => {
    const r = probeRatePurge(run({ state: "idle" }, stale), "ready");
    expect(r.httpStatus).toBe(200);
    expect(r.body.detail).not.toHaveProperty("freshness");
  });

  it("halted/stopping: دلیلِ پیشین می‌ماند و freshness نمی‌آید (دلیلِ ریشه‌ای‌تر)", () => {
    for (const [state, reason] of [["halted", "LOOP_HALTED"], ["stopping", "LOOP_STOPPING"]] as const) {
      const r = probeRatePurge(run({ state, haltReason: state === "halted" ? "SCHEDULE_FAILED" : null }, stale), "ready");
      expect(r.body.reason).toBe(reason);
      expect(r.body.detail).not.toHaveProperty("freshness");
    }
  });

  it("دستگیرهٔ غیرِ running (starting/stopping/stopped): بی‌freshness با همان ۵۰۳ی پیشین", () => {
    for (const h of ["starting", "stopping", "stopped"]) {
      const r = probeRatePurge(run({}, stale, h), "ready");
      expect(r.httpStatus).toBe(503);
      expect(r.body.reason).toBeNull();
      expect(r.body.detail).not.toHaveProperty("freshness");
    }
  });

  it("running بی‌حلقه ⇒ همان LOOP_MISSING", () => {
    const r = probeRatePurge(storeWith(active("running", null, { timing: timing(stale) })), "ready");
    expect(r.body).toMatchObject({ reason: "LOOP_MISSING", detail: null });
  });
});

describe("rate-purge-probe · کهنگی · تقدم و هشدارها", () => {
  it("ناسالم (≥۳ شکست) بر ساکت مقدم است ولی freshness در detail می‌ماند", () => {
    const r = probeRatePurge(run({ consecutiveFailures: 3, lastFailure: "DB_ERROR", lastPgCode: "42501" }, { dueAtMs: 0 }), "ready");
    expect(r.body.reason).toBe("LOOP_FAILING");
    expect(r.body.detail).toMatchObject({ lastPgCode: "42501", freshness: { status: "stale" } });
  });

  it("دو شکست (کمتر از آستانه) + ساکت ⇒ LOOP_STALE", () => {
    expect(probeRatePurge(run({ consecutiveFailures: 2 }, { dueAtMs: 0 }), "ready").body.reason).toBe("LOOP_STALE");
  });

  it("saturated + ساکت ⇒ LOOP_STALE و هشدارِ saturated هم در detail", () => {
    const r = probeRatePurge(run({ saturated: true }, { dueAtMs: 0 }), "ready");
    expect(r.body).toMatchObject({ reason: "LOOP_STALE", detail: { saturated: true } });
  });

  it("saturated + تازه ⇒ هنوز ۲۰۰ (هشدار، نه شکست)", () => {
    expect(probeRatePurge(run({ saturated: true }, { dueAtMs: NOW }), "ready").httpStatus).toBe(200);
  });
});

describe("rate-purge-probe · کهنگی · unknown و سنِ آخرین موفقیت", () => {
  it("حلقه سررسید نمی‌داند (dueAtMs=null) ⇒ freshness=unknown، هشدار و ۲۰۰ (ساعتِ خراب خودش شکستِ ذخیره می‌شود)", () => {
    const r = probeRatePurge(run({}, { dueAtMs: null }), "ready");
    expect(r.httpStatus).toBe(200);
    expect(r.body.reason).toBeNull();
    expect(r.body.detail?.freshness).toEqual({ status: "unknown", overdueMs: 0, lastSuccessAgeMs: 60_000 });
  });

  it("هنوز موفقیتی نبوده ⇒ lastSuccessAgeMs=null (نه ۰ و نه NaN)", () => {
    expect(probeRatePurge(run({}, { lastSuccessAtMs: null }), "ready").body.detail?.freshness).toEqual({ status: "fresh", overdueMs: 0, lastSuccessAgeMs: null });
  });

  it("آخرین موفقیت «در آینده» (پرشِ ساعت) ⇒ سن ۰ (هرگز منفی)", () => {
    expect(probeRatePurge(run({}, { lastSuccessAtMs: NOW + 99 }), "ready").body.detail?.freshness?.lastSuccessAgeMs).toBe(0);
  });

  it("عددهای بسیار بزرگ: بی‌NaN و عددِ صحیحِ امن", () => {
    const f = probeRatePurge(run({}, { nowMs: Number.MAX_SAFE_INTEGER, dueAtMs: 0, lastSuccessAtMs: 0 }), "ready").body.detail?.freshness;
    expect(f).toEqual({ status: "stale", overdueMs: Number.MAX_SAFE_INTEGER, lastSuccessAgeMs: Number.MAX_SAFE_INTEGER });
  });

  it("سنِ آخرین موفقیت به‌تنهایی ready را ۵۰۳ نمی‌کند (حلقه‌ای که با شکست‌های کمتر از آستانه تلاش می‌کند ساکت نیست)", () => {
    expect(probeRatePurge(run({ consecutiveFailures: 1 }, { lastSuccessAtMs: 0, dueAtMs: NOW + 1000 }), "ready").httpStatus).toBe(200);
  });
});

describe("rate-purge-probe · کهنگی · سازگاریِ عقب‌رو و بدنهٔ بسته", () => {
  it("بی‌timing: detail دقیقاً همان هفت‌کلید و بدونِ freshness؛ ۲۰۰ حتی با loop ‘قدیمی’", () => {
    const r = probeRatePurge(run({}, null), "ready");
    expect(r.httpStatus).toBe(200);
    expect(Object.keys(r.body.detail ?? {}).sort()).toEqual(["consecutiveFailures", "haltReason", "lastFailure", "lastPgCode", "loopState", "runs", "saturated"]);
  });

  it("با timing: detail هشت‌کلید و freshness سه‌کلیدِ بسته؛ فیلدِ بیگانه (متن/totalPurged) نمی‌آید", () => {
    const store = storeWith(active("running", goodLoop({ state: "running", message: "LEAK", totalPurged: 9 }), { timing: timing({ message: "LEAK2", extra: 1 }) }));
    const d = probeRatePurge(store, "ready").body.detail;
    expect(Object.keys(d ?? {}).sort()).toEqual(["consecutiveFailures", "freshness", "haltReason", "lastFailure", "lastPgCode", "loopState", "runs", "saturated"]);
    expect(Object.keys(d?.freshness ?? {}).sort()).toEqual(["lastSuccessAgeMs", "overdueMs", "status"]);
    expect(JSON.stringify(probeRatePurge(store, "ready"))).not.toMatch(/LEAK|totalPurged/);
  });

  it("timingِ نامعتبر ⇒ unknown/INVALID_SNAPSHOT و ۵۰۳ برای startup/ready؛ live ۲۰۰", () => {
    const s = storeWith(active("running", goodLoop({ state: "running" }), { timing: { nowMs: -1, dueAtMs: 1, lastSuccessAtMs: 1 } }));
    expect(codes(s)).toEqual([200, 503, 503]);
    expect(probeRatePurge(s, "ready").body).toMatchObject({ state: "unknown", reason: "INVALID_SNAPSHOT", detail: null });
  });

  it("getterِ پرتابگر در timing ⇒ SOURCE_ERROR/۵۰۳، نه پرتاب به فراخوان", () => {
    const bad = {
      get nowMs(): number {
        throw new Error("secret-timing-getter");
      },
      dueAtMs: 1,
      lastSuccessAtMs: 1,
    };
    const r = probeRatePurge(storeWith(active("running", goodLoop({ state: "running" }), { timing: bad })), "ready");
    expect(r.body).toMatchObject({ state: "unknown", reason: "SOURCE_ERROR" });
    expect(JSON.stringify(r)).not.toContain("secret-timing-getter");
  });
});

describe("rate-purge-probe · کهنگی · ویژگیِ تصادفی در برابرِ پیشگو", () => {
  const rnd = ((seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  })(20270118);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;

  it("۴۰۰ حالتِ تصادفی: پیشگوی مستقل با خروجیِ پروب برابر است و هرگز نمی‌پرتابد", () => {
    for (let i = 0; i < 400; i++) {
      const loopState = pick(["idle", "running", "stopping", "halted"] as const);
      const fails = pick([0, 1, 2, 3, 7]);
      const dueNull = rnd() < 0.15;
      const overdue = pick([-1000, 0, 5, STALE_GRACE_MS, STALE_GRACE_MS + 1, 10 * STALE_GRACE_MS]);
      const handle = pick(["starting", "running", "running", "running", "stopped"] as const);
      const t = { nowMs: NOW, dueAtMs: dueNull ? null : NOW - overdue, lastSuccessAtMs: rnd() < 0.3 ? null : NOW - Math.floor(rnd() * 1e6) };
      const store = storeWith(active(handle, goodLoop({ state: loopState, consecutiveFailures: fails, haltReason: loopState === "halted" ? "SCHEDULE_FAILED" : null }), { timing: t }));
      const ready = probeRatePurge(store, "ready");
      const stale = handle === "running" && loopState === "running" && !dueNull && overdue > STALE_GRACE_MS;
      const expectOk = handle === "running" && (loopState === "idle" || loopState === "running") && fails < 3 && !stale;
      expect(ready.body.ok, JSON.stringify({ handle, loopState, fails, dueNull, overdue })).toBe(expectOk);
      expect(ready.httpStatus).toBe(expectOk ? 200 : 503);
      expect(probeRatePurge(store, "live").httpStatus).toBe(200);
      if (stale && fails < 3) expect(ready.body.reason).toBe("LOOP_STALE");
      expect(probeRatePurge(store, "startup").httpStatus).toBe(handle === "running" && (loopState === "idle" || loopState === "running") ? 200 : 503);
    }
  });
});
