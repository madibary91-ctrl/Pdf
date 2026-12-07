/**
 * گلوی انتشارِ منبعِ پروبِ حلقهٔ نگهداشتِ نرخ (ADR-0106): نتیجهٔ بوت (ساختاری) ← منبعِ پروب روی ظرف. سیاستِ پروب در ماژولش آزموده شده؛
 * این‌جا فقط نگاشت: خاموش/شکست/شروع، «هر بار از دستگیره می‌خواند»، و «ناشناخته ⇒ نصب‌نشدن ⇒ ۵۰۳».
 */
import { describe, expect, it } from "vitest";
import { RATE_PURGE_PROBE_KEY, probeRatePurge } from "@/modules/rate-purge-probe";
import { publishRatePurgeProbe } from "./instrumentation-rate-purge-probe";

const loop = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  state: "idle",
  haltReason: null,
  inFlight: false,
  runs: 1,
  consecutiveFailures: 0,
  lastFailure: null,
  lastPgCode: null,
  saturated: false,
  ...over,
});

describe("instrumentation-rate-purge-probe · نگاشت", () => {
  it("disabled ⇒ منبع نصب و پروب‌ها ۲۰۰ با state=disabled", () => {
    const store: Record<symbol, unknown> = {};
    expect(publishRatePurgeProbe(store, { status: "disabled" })).toBe(true);
    expect(probeRatePurge(store, "ready").body).toMatchObject({ ok: true, state: "disabled" });
  });

  it("failed ⇒ کدِ بسته به پروب می‌رسد و startup/ready ۵۰۳ است", () => {
    const store: Record<symbol, unknown> = {};
    expect(publishRatePurgeProbe(store, { status: "failed", code: "INVALID_ENV", issues: ["RATE_PURGE_LOOP"] })).toBe(true);
    expect(probeRatePurge(store, "ready").body).toMatchObject({ ok: false, state: "failed", reason: "INVALID_ENV" });
    expect(probeRatePurge(store, "live").httpStatus).toBe(200);
  });

  it("failed با کدِ ناشناخته ⇒ نصب می‌شود ولی پروب INVALID_SNAPSHOT/۵۰۳ است (اعتبارسنجی در ماژولِ پروب)", () => {
    const store: Record<symbol, unknown> = {};
    publishRatePurgeProbe(store, { status: "failed", code: "weird" });
    expect(probeRatePurge(store, "ready").body.reason).toBe("INVALID_SNAPSHOT");
  });

  it("failed: فهرستِ issues (نامِ متغیرِ env) هرگز به پروب نمی‌رسد", () => {
    const store: Record<symbol, unknown> = {};
    publishRatePurgeProbe(store, { status: "failed", code: "INVALID_CONFIG", issues: ["RATE_PURGE_INTERVAL_MS: LEAK-CANARY"] });
    expect(JSON.stringify(probeRatePurge(store, "ready"))).not.toContain("LEAK-CANARY");
  });

  it("started ⇒ هر بار وضعیتِ زندهٔ دستگیره خوانده می‌شود (نه عکسِ لحظهٔ بوت)", () => {
    const store: Record<symbol, unknown> = {};
    let st: { state: string; loop: unknown } = { state: "starting", loop: null };
    expect(publishRatePurgeProbe(store, { status: "started", created: true, handle: { status: () => st, stop: async () => undefined } })).toBe(true);
    expect(probeRatePurge(store, "ready")).toMatchObject({ httpStatus: 503, body: { state: "starting" } });
    st = { state: "running", loop: loop() };
    expect(probeRatePurge(store, "ready")).toMatchObject({ httpStatus: 200, body: { state: "running", ok: true } });
    st = { state: "running", loop: loop({ consecutiveFailures: 3, lastFailure: "PURGE_THREW", lastPgCode: "42501" }) };
    expect(probeRatePurge(store, "ready").body).toMatchObject({ ok: false, reason: "LOOP_FAILING", detail: { lastPgCode: "42501" } });
    st = { state: "stopped", loop: null };
    expect(probeRatePurge(store, "ready")).toMatchObject({ httpStatus: 503, body: { state: "stopped" } });
  });

  it("status() دستگیره پرتاب کند ⇒ پروب SOURCE_ERROR/۵۰۳ (نه پرتاب و نه ۲۰۰)", () => {
    const store: Record<symbol, unknown> = {};
    publishRatePurgeProbe(store, {
      status: "started",
      handle: {
        status: () => {
          throw new Error("x");
        },
      },
    });
    expect(probeRatePurge(store, "ready").body).toMatchObject({ ok: false, reason: "SOURCE_ERROR" });
  });
});

describe("instrumentation-rate-purge-probe · شکست‌بسته", () => {
  it.each([["null", null], ["undefined", undefined], ["رشته", "started"], ["عدد", 1], ["شیءِ بی‌status", {}], ["وضعیتِ ناشناخته", { status: "ok" }], ["started بی‌دستگیره", { status: "started" }], ["started با دستگیرهٔ بی‌status", { status: "started", handle: {} }], ["started با handle=null", { status: "started", handle: null }]])(
    "نتیجهٔ نامعتبر (%s) ⇒ false و چیزی نصب نمی‌شود ⇒ پروب unknown/۵۰۳",
    (_n, outcome) => {
      const store: Record<symbol, unknown> = {};
      expect(publishRatePurgeProbe(store, outcome)).toBe(false);
      expect(RATE_PURGE_PROBE_KEY in store).toBe(false);
      expect(probeRatePurge(store, "ready")).toMatchObject({ httpStatus: 503, body: { state: "unknown", reason: "NOT_BOOTED" } });
    },
  );

  it("ظرفِ نامعتبر/قفل‌شده ⇒ false بی‌پرتاب", () => {
    for (const s of [null, undefined, 1, Object.freeze({})]) expect(() => publishRatePurgeProbe(s, { status: "disabled" })).not.toThrow();
    expect(publishRatePurgeProbe(Object.freeze({}), { status: "disabled" })).toBe(false);
  });

  it("مقدارِ بیگانه زیرِ کلید بازنویسی نمی‌شود", () => {
    const store: Record<symbol, unknown> = { [RATE_PURGE_PROBE_KEY]: "evil" };
    expect(publishRatePurgeProbe(store, { status: "disabled" })).toBe(false);
    expect(store[RATE_PURGE_PROBE_KEY]).toBe("evil");
  });

  it("getterِ پرتابگر روی نتیجه ⇒ false بی‌پرتاب", () => {
    const evil = {
      get status(): string {
        throw new Error("x");
      },
    };
    expect(() => publishRatePurgeProbe({}, evil)).not.toThrow();
    expect(publishRatePurgeProbe({}, evil)).toBe(false);
  });
});
