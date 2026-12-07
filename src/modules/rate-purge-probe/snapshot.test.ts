import { describe, expect, it } from "vitest";
import { BOOT_FAILURE_CODES, parseLoop, parseSnapshot } from "./snapshot";
import { active, goodLoop } from "./test-kit";

describe("rate-purge-probe · parseSnapshot (فازها)", () => {
  it("disabled ⇒ فقط phase؛ فیلدِ اضافه نادیده", () => {
    expect(parseSnapshot({ phase: "disabled" })).toEqual({ phase: "disabled" });
    expect(parseSnapshot({ phase: "disabled", secret: "x", code: "START_FAILED" })).toEqual({ phase: "disabled" });
  });

  it.each([...BOOT_FAILURE_CODES])("failed با کدِ بستهٔ %s پذیرفته می‌شود", (code) => {
    expect(parseSnapshot({ phase: "failed", code })).toEqual({ phase: "failed", code });
  });

  it.each([["start_failed"], ["OTHER"], [""], [null], [undefined], [7], [{}], ["START_FAILED "], ["__proto__"]])("failed با کدِ بیرون از مجموعهٔ بسته (%j) ⇒ null", (code) => {
    expect(parseSnapshot({ phase: "failed", code })).toBeNull();
  });

  it.each(["starting", "running", "stopping", "stopped"])("active با دستگیرهٔ %s و بی‌حلقه (loop:null) پذیرفته می‌شود", (handle) => {
    expect(parseSnapshot(active(handle, null))).toEqual({ phase: "active", handle, loop: null });
  });

  it.each([["RUNNING"], ["booting"], [""], [null], [undefined], [1]])("active با دستگیرهٔ نامعتبر (%j) ⇒ null", (handle) => {
    expect(parseSnapshot(active(handle as string, null))).toBeNull();
  });

  it("active بدونِ کلیدِ loop (undefined) ⇒ null؛ «حلقه ندارد» فقط با null صریح", () => {
    expect(parseSnapshot({ phase: "active", handle: "running" })).toBeNull();
  });

  it("active با حلقهٔ معتبر ⇒ فقط فیلدهای بسته (batches/totalPurged و بیگانه دور ریخته می‌شوند)", () => {
    const r = parseSnapshot(active("running", goodLoop({ secret: "LEAK", batches: 99 })));
    expect(r).toEqual({
      phase: "active",
      handle: "running",
      loop: { state: "idle", haltReason: null, inFlight: false, runs: 4, consecutiveFailures: 0, lastFailure: null, lastPgCode: null, saturated: false },
    });
    expect(JSON.stringify(r)).not.toContain("LEAK");
  });

  it.each([[null], [undefined], [0], [1], ["active"], [true], [[]], [() => ({ phase: "disabled" })]])("ورودیِ غیرِ شیء/نامعتبر (%j) ⇒ null", (v) => {
    expect(parseSnapshot(v)).toBeNull();
  });

  it.each([[{}], [{ phase: "ACTIVE" }], [{ phase: "ok" }], [{ phase: null }], [{ phase: 1 }]])("فازِ ناشناخته (%j) ⇒ null", (v) => {
    expect(parseSnapshot(v)).toBeNull();
  });
});

describe("rate-purge-probe · parseLoop (فیلد به فیلد)", () => {
  it("حلقهٔ سالم پذیرفته می‌شود", () => {
    expect(parseLoop(goodLoop())).not.toBeNull();
  });

  it.each(["idle", "running", "stopping", "halted"])("حالتِ حلقهٔ %s پذیرفته می‌شود", (state) => {
    expect(parseLoop(goodLoop({ state }))?.state).toBe(state);
  });

  it.each([["HALTED"], ["Idle"], [""], [null], [undefined], [3]])("حالتِ نامعتبر (%j) ⇒ null", (state) => {
    expect(parseLoop(goodLoop({ state }))).toBeNull();
  });

  it.each([["haltReason", "OTHER"], ["haltReason", undefined], ["haltReason", 1], ["inFlight", 1], ["inFlight", "false"], ["inFlight", undefined], ["saturated", 0], ["saturated", null], ["saturated", undefined]])(
    "%s=%j ⇒ null",
    (k, v) => {
      expect(parseLoop(goodLoop({ [k as string]: v }))).toBeNull();
    },
  );

  it.each([[-1], [1.5], [Number.NaN], [Number.POSITIVE_INFINITY], [Number.MAX_SAFE_INTEGER + 1], ["3"], [null], [undefined]])("شمارندهٔ نامعتبر (%j) برای runs و consecutiveFailures ⇒ null", (v) => {
    expect(parseLoop(goodLoop({ runs: v }))).toBeNull();
    expect(parseLoop(goodLoop({ consecutiveFailures: v }))).toBeNull();
  });

  it.each([[0], [1], [Number.MAX_SAFE_INTEGER]])("شمارندهٔ مرزیِ %j پذیرفته می‌شود", (v) => {
    expect(parseLoop(goodLoop({ runs: v, consecutiveFailures: v }))).not.toBeNull();
  });

  it.each([["NOT_MIGRATED"], ["DB_ERROR"], ["A"], ["A1_B2"], ["X".repeat(40)]])("lastFailure الگوییِ %s پذیرفته می‌شود", (v) => {
    expect(parseLoop(goodLoop({ lastFailure: v }))?.lastFailure).toBe(v);
  });

  it.each([["not_migrated"], ["1ABC"], ["_A"], [""], ["X".repeat(41)], ["DB ERROR"], ["DB-ERROR"], ["password=hunter2"], ["postgres://u:p@h/db"], ["خطا"], [5], [{}]])(
    "lastFailure بیرون از الگو (%j) ⇒ null (متنِ آزاد هرگز به بدنه نمی‌رسد)",
    (v) => {
      expect(parseLoop(goodLoop({ lastFailure: v }))).toBeNull();
    },
  );

  it.each([["42501"], ["57014"], ["08006"], ["0A000"], ["XX000"]])("lastPgCode پنج‌نویسهٔ %s پذیرفته می‌شود", (v) => {
    expect(parseLoop(goodLoop({ lastPgCode: v }))?.lastPgCode).toBe(v);
  });

  it.each([["4250"], ["425011"], ["4250a"], [""], ["relation \"x\" does not exist"], ["42 01"], [42501], [{}]])("lastPgCode نامعتبر (%j) ⇒ null", (v) => {
    expect(parseLoop(goodLoop({ lastPgCode: v }))).toBeNull();
  });

  it("ویژگیِ ارثیِ prototype (آلودگی) فیلدِ ازدست‌رفته را پر نمی‌کند", () => {
    const proto = { state: "idle", haltReason: null, inFlight: false, runs: 1, consecutiveFailures: 0, lastFailure: null, lastPgCode: null, saturated: false };
    expect(parseLoop(Object.create(proto))).toBeNull();
    expect(parseSnapshot(Object.create({ phase: "disabled" }))).toBeNull();
  });

  it("شیءِ getterِ پرتاب‌کننده از parse به بالا می‌رسد (فراخوان evaluate آن را می‌گیرد؛ این‌جا پنهان نمی‌شود)", () => {
    const evil = {
      get state(): string {
        throw new Error("boom");
      },
    };
    expect(() => parseLoop(evil)).toThrow("boom");
  });
});
