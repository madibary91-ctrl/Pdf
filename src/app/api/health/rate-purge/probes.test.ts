/**
 * مسیرهای پروبِ حلقهٔ نگهداشتِ نرخ (ADR-0106): `/api/health/rate-purge/{live,startup,ready}`. نازک و بی‌کش؛
 * `/api/health`ِ اصلی و پروب‌های تسویه/سیاست دست‌نخورده‌اند و کلیدِ singletonِ جدا دارند.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RATE_PURGE_PROBE_KEY, installProbeSource } from "@/modules/rate-purge-probe";
import { GET as live, dynamic as liveDynamic } from "./live/route";
import { GET as ready, dynamic as readyDynamic } from "./ready/route";
import { GET as startup, dynamic as startupDynamic } from "./startup/route";

const g = globalThis as Record<symbol, unknown>;
afterEach(() => {
  delete g[RATE_PURGE_PROBE_KEY];
});

const loop = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  state: "idle",
  haltReason: null,
  inFlight: false,
  runs: 2,
  consecutiveFailures: 0,
  lastFailure: null,
  lastPgCode: null,
  saturated: false,
  ...over,
});
const install = (snap: unknown): void => void installProbeSource(g, { read: () => snap });

describe("health rate-purge probes · مسیرها", () => {
  it("بدونِ منبع (نه instrumentation اجرا شده نه نصب): live ۲۰۰؛ startup و ready ۵۰۳ با state unknown", async () => {
    expect(live().status).toBe(200);
    expect([startup().status, ready().status]).toEqual([503, 503]);
    expect(await ready().json()).toEqual({ probe: "ready", ok: false, state: "unknown", reason: "NOT_BOOTED", detail: null });
  });

  it("خاموشِ صریح ⇒ هر سه ۲۰۰ با state=disabled", async () => {
    install({ phase: "disabled" });
    expect([live().status, startup().status, ready().status]).toEqual([200, 200, 200]);
    expect(await ready().json()).toMatchObject({ probe: "ready", ok: true, state: "disabled" });
  });

  it("حلقهٔ سالم ⇒ هر سه ۲۰۰ و detail", async () => {
    install({ phase: "active", handle: "running", loop: loop() });
    expect([live().status, startup().status, ready().status]).toEqual([200, 200, 200]);
    expect(await startup().json()).toMatchObject({ probe: "startup", ok: true, state: "running", detail: { runs: 2, consecutiveFailures: 0 } });
  });

  it("حلقهٔ ناسالم ⇒ فقط ready ۵۰۳ (startup و live ۲۰۰) با دلیل و SQLSTATE", async () => {
    install({ phase: "active", handle: "running", loop: loop({ consecutiveFailures: 4, lastFailure: "PURGE_THREW", lastPgCode: "42501" }) });
    expect([live().status, startup().status, ready().status]).toEqual([200, 200, 503]);
    expect(await ready().json()).toMatchObject({ ok: false, reason: "LOOP_FAILING", detail: { lastPgCode: "42501", lastFailure: "PURGE_THREW" } });
  });

  it("پس از خاموشی ready ۵۰۳ است و بی‌کش", () => {
    install({ phase: "active", handle: "stopped", loop: null });
    const r = ready();
    expect(r.status).toBe(503);
    expect(r.headers.get("cache-control")).toBe("no-store");
  });

  it("هر سه مسیر force-dynamic‌اند", () => {
    expect([liveDynamic, startupDynamic, readyDynamic]).toEqual(["force-dynamic", "force-dynamic", "force-dynamic"]);
  });

  it("مسیرها نازک‌اند: فقط probeHttpResponse با globalThis؛ بی‌env/پایگاه/ماژولِ دیگر", () => {
    for (const k of ["live", "startup", "ready"]) {
      const code = readFileSync(join(__dirname, k, "route.ts"), "utf8");
      expect(code).toContain('from "@/modules/rate-purge-probe"');
      expect(code).toContain(`probeHttpResponse(globalThis, "${k}")`);
      expect(code).not.toMatch(/process\.env|@\/db|settlement|tool-policy/);
    }
  });

  it("دقیقاً سه مسیر وجود دارد (مسیرِ تازه باید آگاهانه اضافه شود)", () => {
    expect(readdirSync(__dirname, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()).toEqual(["live", "ready", "startup"]);
  });

  it("پروب‌های سیاست و تسویه مستقل‌اند: منبعِ نرخ پروبِ /api/health/ready تسویه را عوض نمی‌کند", async () => {
    const { GET: settlementReady } = await import("../ready/route");
    install({ phase: "disabled" });
    expect(settlementReady().status).toBe(503); // تسویه میزبانی ندارد
    expect(ready().status).toBe(200);
  });

  it("`/api/health`ی پایه این ماژول را نمی‌شناسد (۵۰۳شدنِ آن تصمیمِ مالک است)", () => {
    expect(readFileSync(join(__dirname, "..", "route.ts"), "utf8")).not.toMatch(/rate-purge/);
  });
});
