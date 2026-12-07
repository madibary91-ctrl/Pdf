import { describe, expect, it } from "vitest";
import { FAILING_THRESHOLD, PROBE_KINDS, isProbeKind, probeRatePurge } from "./evaluate";
import { installProbeSource } from "./slot";
import { active, goodLoop, storeWith } from "./test-kit";
import type { ProbeKind } from "./types";

const codes = (store: unknown): [number, number, number] => [probeRatePurge(store, "live").httpStatus, probeRatePurge(store, "startup").httpStatus, probeRatePurge(store, "ready").httpStatus];

describe("rate-purge-probe · ثابت‌ها", () => {
  it("سه نوعِ پروب و آستانهٔ ۳", () => {
    expect([...PROBE_KINDS]).toEqual(["live", "startup", "ready"]);
    expect(FAILING_THRESHOLD).toBe(3);
  });

  it.each([["live", true], ["startup", true], ["ready", true], ["READY", false], ["health", false], ["", false], [null, false], [undefined, false], [1, false], [{}, false]])("isProbeKind(%j) = %s", (v, e) => {
    expect(isProbeKind(v)).toBe(e);
  });
});

describe("rate-purge-probe · «نمی‌دانم» هرگز ۲۰۰ نیست (startup/ready)", () => {
  it("منبع نیست ⇒ unknown/NOT_BOOTED؛ live ۲۰۰ ولی startup و ready ۵۰۳", () => {
    expect(codes({})).toEqual([200, 503, 503]);
    expect(probeRatePurge({}, "ready").body).toEqual({ probe: "ready", ok: false, state: "unknown", reason: "NOT_BOOTED", detail: null });
  });

  it.each([["null", null], ["undefined", undefined], ["عدد", 5], ["رشته", "s"]])("ظرفِ نامعتبر (%s) ⇒ NOT_BOOTED", (_n, store) => {
    expect(probeRatePurge(store, "ready").body).toMatchObject({ ok: false, state: "unknown", reason: "NOT_BOOTED" });
    expect(probeRatePurge(store, "live").httpStatus).toBe(200);
  });

  it("منبعِ بیگانه (نه شیءِ دارای read) ⇒ NOT_BOOTED", () => {
    const store = { [Symbol.for("legal-platform.rate-purge-probe")]: "evil" };
    expect(probeRatePurge(store, "ready").body.reason).toBe("NOT_BOOTED");
  });

  it("خواندنِ منبع پرتاب شد ⇒ SOURCE_ERROR (متنِ خطا نمی‌آید)", () => {
    const store = storeWith(() => {
      throw new Error("postgres://u:LEAK@h/db");
    });
    const r = probeRatePurge(store, "ready");
    expect(r.body).toEqual({ probe: "ready", ok: false, state: "unknown", reason: "SOURCE_ERROR", detail: null });
    expect(JSON.stringify(r)).not.toContain("LEAK");
    expect(codes(store)).toEqual([200, 503, 503]);
  });

  it.each([[null], [undefined], [{}], [{ phase: "weird" }], [{ phase: "active", handle: "running" }], [active("running", { state: "idle" })], ["active"]])("نمایشِ نامعتبر (%j) ⇒ INVALID_SNAPSHOT", (snap) => {
    const store = storeWith(snap);
    expect(probeRatePurge(store, "ready").body).toMatchObject({ ok: false, state: "unknown", reason: "INVALID_SNAPSHOT", detail: null });
    expect(codes(store)).toEqual([200, 503, 503]);
  });

  it("getterِ پرتابگرِ درونِ نمایش ⇒ SOURCE_ERROR (نه ۲۰۰ و نه پرتاب)", () => {
    const evil = {
      phase: "active",
      handle: "running",
      get loop(): unknown {
        throw new Error("x");
      },
    };
    const store = storeWith(evil);
    expect(() => probeRatePurge(store, "ready")).not.toThrow();
    expect(probeRatePurge(store, "ready").body).toMatchObject({ ok: false, state: "unknown", reason: "SOURCE_ERROR" });
    expect(codes(store)).toEqual([200, 503, 503]);
  });
});

describe("rate-purge-probe · disabled و failed", () => {
  it("disabled ⇒ هر سه ۲۰۰ ولی state=disabled (خاموش ≠ سالم؛ بدنه می‌گوید)", () => {
    const store = storeWith({ phase: "disabled" });
    expect(codes(store)).toEqual([200, 200, 200]);
    expect(probeRatePurge(store, "ready").body).toEqual({ probe: "ready", ok: true, state: "disabled", reason: null, detail: null });
  });

  it.each(["INVALID_ENV", "INVALID_CONFIG", "STORE_INVALID", "DATABASE_UNAVAILABLE", "START_FAILED"])("failed/%s ⇒ live ۲۰۰، startup و ready ۵۰۳ با همان کد", (code) => {
    const store = storeWith({ phase: "failed", code });
    expect(codes(store)).toEqual([200, 503, 503]);
    expect(probeRatePurge(store, "startup").body).toEqual({ probe: "startup", ok: false, state: "failed", reason: code, detail: null });
  });

  it("failed با کدِ ناشناخته ⇒ INVALID_SNAPSHOT (کدِ آزاد بازتاب نمی‌شود)", () => {
    const store = storeWith({ phase: "failed", code: "password=hunter2" });
    const r = probeRatePurge(store, "ready");
    expect(r.body.reason).toBe("INVALID_SNAPSHOT");
    expect(JSON.stringify(r)).not.toContain("hunter2");
  });
});

describe("rate-purge-probe · دستگیرهٔ فعال", () => {
  it.each(["starting", "stopping", "stopped"])("دستگیرهٔ %s ⇒ live ۲۰۰، startup/ready ۵۰۳ و state همان", (h) => {
    const store = storeWith(active(h, null));
    expect(codes(store)).toEqual([200, 503, 503]);
    expect(probeRatePurge(store, "ready").body).toMatchObject({ ok: false, state: h, reason: null, detail: null });
  });

  it.each(["starting", "stopping", "stopped"])("دستگیرهٔ %s با حلقهٔ سالم هم ۵۰۳ است (ready فقط در running)", (h) => {
    expect(codes(storeWith(active(h, goodLoop())))).toEqual([200, 503, 503]);
  });

  it("running بی‌حلقه ⇒ LOOP_MISSING و ۵۰۳ (ناهمسازی شکست‌بسته)", () => {
    const store = storeWith(active("running", null));
    expect(codes(store)).toEqual([200, 503, 503]);
    expect(probeRatePurge(store, "ready").body).toMatchObject({ state: "running", reason: "LOOP_MISSING", detail: null });
  });

  it.each(["idle", "running"])("running با حلقهٔ %s و بی‌شکست ⇒ هر سه ۲۰۰", (s) => {
    const store = storeWith(active("running", goodLoop({ state: s })));
    expect(codes(store)).toEqual([200, 200, 200]);
    expect(probeRatePurge(store, "ready").body).toEqual({
      probe: "ready",
      ok: true,
      state: "running",
      reason: null,
      detail: { loopState: s, haltReason: null, runs: 4, consecutiveFailures: 0, lastFailure: null, lastPgCode: null, saturated: false },
    });
  });

  it("حلقهٔ halted ⇒ LOOP_HALTED؛ startup هم ۵۰۳ (هرگز شروع نشد)", () => {
    const store = storeWith(active("running", goodLoop({ state: "halted", haltReason: "SCHEDULE_FAILED" })));
    expect(codes(store)).toEqual([200, 503, 503]);
    expect(probeRatePurge(store, "ready").body).toMatchObject({ reason: "LOOP_HALTED", detail: { loopState: "halted", haltReason: "SCHEDULE_FAILED" } });
  });

  it("حلقهٔ stopping ⇒ LOOP_STOPPING و ۵۰۳", () => {
    const store = storeWith(active("running", goodLoop({ state: "stopping" })));
    expect(codes(store)).toEqual([200, 503, 503]);
    expect(probeRatePurge(store, "ready").body.reason).toBe("LOOP_STOPPING");
  });

  it("halted بر failing و stopping بر failing مقدم است (دلیلِ ریشه‌ای‌تر)", () => {
    expect(probeRatePurge(storeWith(active("running", goodLoop({ state: "halted", haltReason: "SCHEDULE_FAILED", consecutiveFailures: 99 }))), "ready").body.reason).toBe("LOOP_HALTED");
    expect(probeRatePurge(storeWith(active("running", goodLoop({ state: "stopping", consecutiveFailures: 99 }))), "ready").body.reason).toBe("LOOP_STOPPING");
  });
});

describe("rate-purge-probe · آستانهٔ شکستِ پیاپی", () => {
  it.each([0, 1, 2])("%s شکستِ پیاپی (کمتر از آستانه) ⇒ ready ۲۰۰ (شکستِ گذرا نباید ۵۰۳ کند)", (n) => {
    const store = storeWith(active("running", goodLoop({ consecutiveFailures: n, lastFailure: n ? "DB_ERROR" : null })));
    expect(codes(store)).toEqual([200, 200, 200]);
  });

  it.each([3, 4, 100, Number.MAX_SAFE_INTEGER])("%s شکستِ پیاپی ⇒ ready ۵۰۳ (LOOP_FAILING) ولی startup ۲۰۰ و live ۲۰۰", (n) => {
    const store = storeWith(active("running", goodLoop({ consecutiveFailures: n, lastFailure: "NOT_MIGRATED", lastPgCode: "42P01" })));
    expect(codes(store)).toEqual([200, 200, 503]);
    expect(probeRatePurge(store, "ready").body).toEqual({
      probe: "ready",
      ok: false,
      state: "running",
      reason: "LOOP_FAILING",
      detail: { loopState: "idle", haltReason: null, runs: 4, consecutiveFailures: n, lastFailure: "NOT_MIGRATED", lastPgCode: "42P01", saturated: false },
    });
  });

  it("۴۲۵۰۱ (نبودِ حقِ DELETE) در detail می‌آید تا اپراتور به grants verify برسد", () => {
    const store = storeWith(active("running", goodLoop({ consecutiveFailures: 5, lastFailure: "DB_ERROR", lastPgCode: "42501" })));
    expect(probeRatePurge(store, "ready").body.detail).toMatchObject({ lastPgCode: "42501", lastFailure: "DB_ERROR" });
  });

  it("بازیابی: همان منبع پس از موفقیت دوباره ۲۰۰ می‌دهد (بی‌کش؛ هر بار خوانده می‌شود)", () => {
    let failures = 5;
    const store = storeWith(() => active("running", goodLoop({ consecutiveFailures: failures })));
    expect(probeRatePurge(store, "ready").httpStatus).toBe(503);
    failures = 0;
    expect(probeRatePurge(store, "ready").httpStatus).toBe(200);
  });
});

describe("rate-purge-probe · saturated فقط هشدار است", () => {
  it("saturated=true ⇒ ready هنوز ۲۰۰ و detail.saturated=true", () => {
    const store = storeWith(active("running", goodLoop({ saturated: true })));
    expect(codes(store)).toEqual([200, 200, 200]);
    expect(probeRatePurge(store, "ready").body.detail).toMatchObject({ saturated: true });
  });

  it("saturated همراهِ شکستِ پیاپی: دلیل LOOP_FAILING می‌ماند و saturated هم گزارش می‌شود", () => {
    const store = storeWith(active("running", goodLoop({ saturated: true, consecutiveFailures: 3, lastFailure: "DB_ERROR" })));
    expect(probeRatePurge(store, "ready").body).toMatchObject({ ok: false, reason: "LOOP_FAILING", detail: { saturated: true } });
  });
});

describe("rate-purge-probe · ثباتِ بدنه", () => {
  const kinds: ProbeKind[] = ["live", "startup", "ready"];
  it.each(kinds)("probe=%s در بدنه بازتاب می‌شود و ok با httpStatus هم‌سازگار است", (k) => {
    for (const snap of [{ phase: "disabled" }, { phase: "failed", code: "START_FAILED" }, active("running", goodLoop()), active("stopped", null), undefined]) {
      const r = probeRatePurge(storeWith(snap), k);
      expect(r.body.probe).toBe(k);
      expect(r.body.ok).toBe(r.httpStatus === 200);
    }
  });

  it("کلیدهای بدنه همیشه دقیقاً پنج‌تاست (شمای بسته)", () => {
    for (const snap of [{ phase: "disabled" }, active("running", goodLoop()), undefined]) {
      expect(Object.keys(probeRatePurge(storeWith(snap), "ready").body).sort()).toEqual(["detail", "ok", "probe", "reason", "state"]);
    }
  });

  it("کلیدهای detail دقیقاً هفت‌تاست و فیلدِ بیگانه (مثل totalPurged/متنِ خطا) نمی‌آید", () => {
    const d = probeRatePurge(storeWith(active("running", goodLoop({ message: "LEAK", totalPurged: 5 }))), "ready").body.detail;
    expect(Object.keys(d ?? {}).sort()).toEqual(["consecutiveFailures", "haltReason", "lastFailure", "lastPgCode", "loopState", "runs", "saturated"]);
  });

  it("جداسازیِ ظرف‌ها: نصب روی یک ظرف ظرفِ دیگر را عوض نمی‌کند", () => {
    const a: Record<symbol, unknown> = {};
    const b: Record<symbol, unknown> = {};
    installProbeSource(a, { read: () => ({ phase: "disabled" }) });
    expect(probeRatePurge(a, "ready").httpStatus).toBe(200);
    expect(probeRatePurge(b, "ready").httpStatus).toBe(503);
  });
});
