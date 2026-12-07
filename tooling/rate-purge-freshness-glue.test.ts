/**
 * (در tooling، نه src: فهرستِ مصرف‌کنندگانِ بیرونیِ ماژولِ پروب در `rate-purge-probe-source.test.ts` بسته است.)
 * گلوی انتشارِ کهنگی (ADR-0107): `status().loop` ی حلقه (با سه مهرِ زمان) ← `timing` ی منبعِ پروب.
 * فقط نگاشت: هر سه کلیدِ **خودیِ** حلقه ⇒ timing؛ وگرنه «گزارش‌نشده»؛ مقدارِ نامعتبر را پروب رد می‌کند (۵۰۳)، گلو نه نادیده می‌گیرد نه ترمیم.
 */
import { describe, expect, it } from "vitest";
import { publishRatePurgeProbe } from "../src/instrumentation-rate-purge-probe";
import { probeRatePurge } from "../src/modules/rate-purge-probe";

const NOW = 9_000_000;
const loopStatus = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  state: "running",
  haltReason: null,
  inFlight: false,
  runs: 3,
  batches: 3,
  totalPurged: 10,
  consecutiveFailures: 0,
  lastFailure: null,
  lastPgCode: null,
  saturated: false,
  lastSuccessAtMs: NOW - 5_000,
  dueAtMs: NOW + 55_000,
  observedAtMs: NOW,
  ...over,
});
function publish(initial: Record<string, unknown>, state = "running") {
  let loop: unknown = initial;
  let handleState = state;
  const handle = { status: () => ({ state: handleState, loop }) };
  const store: Record<symbol, unknown> = {};
  expect(publishRatePurgeProbe(store, { status: "started", handle })).toBe(true);
  return {
    store,
    set: (l: unknown) => {
      loop = l;
    },
    setHandle: (s: string) => {
      handleState = s;
    },
    ready: () => probeRatePurge(store, "ready"),
  };
}

describe("instrumentation-rate-purge-probe · کهنگی", () => {
  it("حلقهٔ تازه ⇒ ۲۰۰ با freshness=fresh و سنِ آخرین موفقیت", () => {
    const p = publish(loopStatus());
    expect(p.ready()).toMatchObject({ httpStatus: 200, body: { ok: true, detail: { freshness: { status: "fresh", overdueMs: 0, lastSuccessAgeMs: 5_000 } } } });
  });

  it("ساعتِ مرجع observedAtMs ی خودِ حلقه است: سررسیدِ گذشته از مرز ⇒ LOOP_STALE/۵۰۳", () => {
    const p = publish(loopStatus({ dueAtMs: NOW - 30_001 }));
    expect(p.ready()).toMatchObject({ httpStatus: 503, body: { reason: "LOOP_STALE", detail: { freshness: { status: "stale", overdueMs: 30_001 } } } });
    expect(probeRatePurge(p.store, "live").httpStatus).toBe(200);
    expect(probeRatePurge(p.store, "startup").httpStatus).toBe(200);
  });

  it("منبع هر بار دوباره می‌خواند: ساکت ← بازیابی بی‌کش", () => {
    const p = publish(loopStatus({ dueAtMs: NOW - 90_000 }));
    expect(p.ready().httpStatus).toBe(503);
    p.set(loopStatus({ dueAtMs: NOW + 160_000, observedAtMs: NOW + 100_000 }));
    expect(p.ready().httpStatus).toBe(200);
    p.set(loopStatus({ dueAtMs: NOW, observedAtMs: NOW + 31_000 }));
    expect(p.ready().body.reason).toBe("LOOP_STALE");
  });

  it("حلقهٔ بی‌ساعت (هیچ‌یک از سه کلید) ⇒ گزارش‌نشده: ۲۰۰ و بی‌freshness", () => {
    const l = loopStatus();
    delete l["lastSuccessAtMs"];
    delete l["dueAtMs"];
    delete l["observedAtMs"];
    const p = publish(l);
    expect(p.ready().httpStatus).toBe(200);
    expect(p.ready().body.detail).not.toHaveProperty("freshness");
  });

  for (const missing of ["lastSuccessAtMs", "dueAtMs", "observedAtMs"]) {
    it(`نبودِ تنها یک کلید (${missing}) ⇒ گزارش‌نشده (نیمه‌مهر ساختگیِ «تازه/ساکت» نمی‌سازد)`, () => {
      const l = loopStatus({ dueAtMs: NOW - 999_999 });
      delete l[missing];
      expect(publish(l).ready().body.detail).not.toHaveProperty("freshness");
    });
  }

  it("کلیدِ ارثی (prototype) مهرِ زمان حساب نمی‌شود", () => {
    const proto = { lastSuccessAtMs: 1, dueAtMs: 0, observedAtMs: NOW };
    const l = Object.assign(Object.create(proto) as Record<string, unknown>, loopStatus());
    delete l["lastSuccessAtMs"];
    delete l["dueAtMs"];
    delete l["observedAtMs"];
    expect(publish(l).ready().body.detail).not.toHaveProperty("freshness");
  });

  it("مقدارِ نامعتبرِ مهر (observedAtMs=null، dueAtMs منفی، رشته) ⇒ INVALID_SNAPSHOT/۵۰۳ — نه نادیده و نه ۲۰۰", () => {
    for (const over of [{ observedAtMs: null }, { dueAtMs: -1 }, { dueAtMs: "x" }, { lastSuccessAtMs: 1.5 }, { observedAtMs: Number.NaN }]) {
      const r = publish(loopStatus(over)).ready();
      expect(r.httpStatus, JSON.stringify(over)).toBe(503);
      expect(r.body.reason, JSON.stringify(over)).toBe("INVALID_SNAPSHOT");
    }
  });

  it("dueAtMs=null (حلقه سررسید نمی‌داند) ⇒ unknown و ۲۰۰", () => {
    expect(publish(loopStatus({ dueAtMs: null })).ready()).toMatchObject({ httpStatus: 200, body: { detail: { freshness: { status: "unknown" } } } });
  });

  it("حلقهٔ idle و دستگیرهٔ غیرِ running: بی‌freshness (سررسیدِ بی‌معنا نمی‌پراند)", () => {
    expect(publish(loopStatus({ state: "idle", dueAtMs: null })).ready().body.detail).not.toHaveProperty("freshness");
    const p = publish(loopStatus({ dueAtMs: 0 }), "stopped");
    expect(p.ready().body.detail).not.toHaveProperty("freshness");
    expect(p.ready().httpStatus).toBe(503);
  });

  it("لایهٔ timing نشتی ندارد: فقط عددها/کدهای بسته در بدنه می‌رسد", () => {
    const p = publish(loopStatus({ message: "LEAK-CANARY", dueAtMs: NOW - 99_000 }));
    expect(JSON.stringify(p.ready())).not.toContain("LEAK-CANARY");
  });

  it("خواندنِ وضعیتِ دستگیره پرتاب کند ⇒ SOURCE_ERROR/۵۰۳ (مثلِ پیش)", () => {
    const store: Record<symbol, unknown> = {};
    publishRatePurgeProbe(store, {
      status: "started",
      handle: {
        status: () => {
          throw new Error("boom");
        },
      },
    });
    expect(probeRatePurge(store, "ready").body.reason).toBe("SOURCE_ERROR");
  });

  it("پیش‌فرض‌های پیشین دست‌نخورده: loopِ بی‌مهرِ هم‌شکلِ ADR-0106 ⇒ ۲۰۰", () => {
    const l = loopStatus();
    for (const k of ["lastSuccessAtMs", "dueAtMs", "observedAtMs", "batches", "totalPurged"]) delete l[k];
    expect(publish(l).ready()).toMatchObject({ httpStatus: 200, body: { state: "running", reason: null } });
  });
});
