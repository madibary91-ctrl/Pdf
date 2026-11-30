/**
 * گلوی `registerRatePurge` (ADR-0105): فقط سیم‌کشی. سیاست در `rate-store-purge-bootstrap` آزموده شده؛ این‌جا می‌سنجیم که
 * (۱) بدونِ `RATE_PURGE_LOOP` هیچ پایگاه/حلقه‌ای نیست (رفتارِ امروز)، (۲) ورودی‌های درست به ماژول می‌رسند،
 * (۳) لاگ JSONِ بسته با scope ثابت است.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ start: vi.fn(async (_c: unknown) => ({ status: "disabled" as const })), open: vi.fn() }));
vi.mock("@/modules/rate-store-purge-bootstrap", () => ({ startRatePurgeBootstrap: hoisted.start }));
vi.mock("./instrumentation-shared", () => ({ openSharedDatabase: hoisted.open }));

import { registerRatePurge } from "./instrumentation-rate-purge";

type Cfg = {
  env: unknown;
  store: unknown;
  openDatabase: unknown;
  timer: { after: unknown; cancel: unknown };
  clock: { now: () => number };
  random: () => number;
  signals: { on: unknown; off: unknown };
  log: (e: unknown) => void;
};
const cfg = (): Cfg => hoisted.start.mock.calls[0]![0] as Cfg;

afterEach(() => {
  hoisted.start.mockClear();
  hoisted.open.mockClear();
  vi.restoreAllMocks();
});

describe("instrumentation-rate-purge · سیم‌کشی", () => {
  it("process.env، globalThis و openSharedDatabase را (بی‌فراخوانی) به ماژول می‌دهد", async () => {
    await registerRatePurge();
    expect(hoisted.start).toHaveBeenCalledTimes(1);
    expect(cfg().env).toBe(process.env);
    expect(cfg().store).toBe(globalThis);
    expect(cfg().openDatabase).toBe(hoisted.open);
    expect(hoisted.open).not.toHaveBeenCalled(); // تنبل: فقط ماژول (پس از env=on) صدا می‌زند
  });

  it("زمان‌سنج و منبعِ سیگنالِ واقعیِ Node، ساعتِ Date.now و تصادفِ [0,1)", async () => {
    await registerRatePurge();
    const c = cfg();
    expect(typeof c.timer.after).toBe("function");
    expect(typeof c.timer.cancel).toBe("function");
    expect(typeof c.signals.on).toBe("function");
    expect(typeof c.signals.off).toBe("function");
    const t = c.clock.now();
    expect(Number.isSafeInteger(t)).toBe(true);
    expect(Math.abs(t - Date.now())).toBeLessThan(1000);
    for (let i = 0; i < 50; i++) {
      const r = c.random();
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThan(1);
    }
  });

  it("لاگ یک خطِ JSON با scope=rate-purge است و فیلدهای رویداد را نگه می‌دارد", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await registerRatePurge();
    cfg().log({ type: "purge.started", created: true, signalsAttached: true });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(spy.mock.calls[0]![0] as string)).toEqual({ scope: "rate-purge", type: "purge.started", created: true, signalsAttached: true });
  });

  it("پرتابِ ماژول به بالا می‌رسد (register آن را می‌گیرد؛ این‌جا بلعیده نمی‌شود)", async () => {
    hoisted.start.mockRejectedValueOnce(new Error("x"));
    await expect(registerRatePurge()).rejects.toThrow("x");
  });
});
