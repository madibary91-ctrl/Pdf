/**
 * ثبتِ حلقهٔ نگهداشتِ نرخ در `register()` (ADR-0105): پس از تسویه و سیاست، مستقل از آن‌ها؛ شکستش هرگز بوتِ سرور را نمی‌شکند؛
 * در لبه و در ساختِ تولید اجرا نمی‌شود. (آزمون‌های موجودِ `instrumentation*.test.ts` دست‌نخورده‌اند.)
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  order: [] as string[],
  registerToolPolicy: vi.fn(async () => undefined),
  registerRatePurge: vi.fn(async () => undefined),
}));
vi.mock("./instrumentation-node", () => ({
  registerSettlement: async () => {
    hoisted.order.push("settlement");
  },
}));
vi.mock("./instrumentation-policy", () => ({
  registerToolPolicy: async () => {
    hoisted.order.push("policy");
    await hoisted.registerToolPolicy();
  },
}));
vi.mock("./instrumentation-rate-purge", () => ({
  registerRatePurge: async () => {
    hoisted.order.push("rate-purge");
    await hoisted.registerRatePurge();
  },
}));

import { register } from "./instrumentation";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  hoisted.order.length = 0;
  hoisted.registerToolPolicy.mockReset();
  hoisted.registerToolPolicy.mockImplementation(async () => undefined);
  hoisted.registerRatePurge.mockReset();
  hoisted.registerRatePurge.mockImplementation(async () => undefined);
});

describe("instrumentation · register · حلقهٔ نگهداشتِ نرخ", () => {
  it("در nodejs: تسویه، سیاست، سپس حلقهٔ نرخ (هر کدام یک بار)", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PHASE", "phase-production-server");
    await register();
    expect(hoisted.order).toEqual(["settlement", "policy", "rate-purge"]);
  });

  it.each(["edge", "", "browser"])("در runtime «%s» هیچ‌کدام اجرا نمی‌شود", async (rt) => {
    vi.stubEnv("NEXT_RUNTIME", rt);
    await register();
    expect(hoisted.order).toEqual([]);
  });

  it("در فازِ ساختِ تولید هیچ‌کدام اجرا نمی‌شود (next build پایگاه باز نمی‌کند)", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    await register();
    expect(hoisted.order).toEqual([]);
  });

  it("پرتابِ حلقهٔ نرخ register را نمی‌شکند و فقط یک خطِ ثابتِ بی‌متنِ خطا لاگ می‌شود", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PHASE", "phase-production-server");
    hoisted.registerRatePurge.mockRejectedValue(new Error("LEAK-CANARY-rate-purge"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(register()).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]).toEqual([JSON.stringify({ scope: "rate-purge", type: "register.crashed" })]);
    expect(JSON.stringify(spy.mock.calls)).not.toContain("LEAK-CANARY");
  });

  it("پرتابِ سیاست مانعِ حلقهٔ نرخ نمی‌شود (و برعکس)", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NEXT_PHASE", "phase-production-server");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    hoisted.registerToolPolicy.mockRejectedValue(new Error("x"));
    await register();
    expect(hoisted.order).toEqual(["settlement", "policy", "rate-purge"]);
  });
});
