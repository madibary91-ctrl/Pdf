import { describe, expect, it } from "vitest";
import { probeHttpResponse } from "./http";
import { active, goodLoop, storeWith } from "./test-kit";

describe("rate-purge-probe · پاسخِ HTTP", () => {
  it("سالم ⇒ ۲۰۰ با بدنهٔ JSON، نوعِ محتوا و بی‌کش", async () => {
    const r = probeHttpResponse(storeWith(active("running", goodLoop())), "ready");
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(await r.json()).toEqual({
      probe: "ready",
      ok: true,
      state: "running",
      reason: null,
      detail: { loopState: "idle", haltReason: null, runs: 4, consecutiveFailures: 0, lastFailure: null, lastPgCode: null, saturated: false },
    });
  });

  it("ناسالم ⇒ ۵۰۳ هم بی‌کش و با دلیل", async () => {
    const r = probeHttpResponse(storeWith(active("running", goodLoop({ consecutiveFailures: 3 }))), "ready");
    expect(r.status).toBe(503);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toMatchObject({ ok: false, reason: "LOOP_FAILING" });
  });

  it.each([["READY"], ["health"], [""], [null], [undefined], [1], [{}], [["ready"]]])("نوعِ ناشناخته (%j) ⇒ ۵۰۳ با بدنهٔ ثابتِ {ok:false}", async (kind) => {
    const r = probeHttpResponse(storeWith({ phase: "disabled" }), kind);
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ ok: false });
  });

  it("هر سه نوع روی ظرفِ خالی: live ۲۰۰ و بقیه ۵۰۳؛ هر کدام بی‌کش", () => {
    const rs = (["live", "startup", "ready"] as const).map((k) => probeHttpResponse({}, k));
    expect(rs.map((r) => r.status)).toEqual([200, 503, 503]);
    for (const r of rs) expect(r.headers.get("cache-control")).toBe("no-store");
  });

  it("ظرفِ نامعتبر هرگز نمی‌پرتابد", () => {
    for (const s of [null, undefined, 1, "x", Object.freeze({})]) expect(() => probeHttpResponse(s, "ready")).not.toThrow();
  });

  it("نشت: متنِ خطا، رشتهٔ اتصال و فیلدهای بیگانه در پاسخ نمی‌آید", async () => {
    const throwing = storeWith(() => {
      throw new Error("postgres://user:LEAK-CANARY@host/db");
    });
    const polluted = storeWith(active("running", goodLoop({ lastFailure: "postgres://user:LEAK-CANARY@host/db", extra: "LEAK-CANARY" })));
    for (const s of [throwing, polluted]) {
      const text = await probeHttpResponse(s, "ready").text();
      expect(text).not.toContain("LEAK-CANARY");
      expect(text).not.toContain("postgres");
    }
  });

  it("هر فراخوانی Response تازه است (بدنه دوباره‌خواندنی؛ بی‌کش)", async () => {
    const store = storeWith({ phase: "disabled" });
    const a = probeHttpResponse(store, "live");
    const b = probeHttpResponse(store, "live");
    expect(a).not.toBe(b);
    expect(await a.json()).toEqual(await b.json());
  });
});
