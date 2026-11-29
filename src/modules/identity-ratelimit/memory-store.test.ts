import { describe, expect, it } from "vitest";
import { createMemoryRateStore, MEMORY_STORE_LIMITS } from "./memory-store";

const mk = (maxKeys?: number) => {
  let t = 1_000_000;
  const clock = { now: () => t };
  const r = createMemoryRateStore(maxKeys === undefined ? { clock } : { clock, maxKeys });
  if (!r.ok) throw new Error(r.issues.join("|"));
  return { s: r.value, set: (v: number) => void (t = v) };
};

describe("createMemoryRateStore · پیکربندی", () => {
  const clock = { now: () => 0 };
  it.each([[{}], [{ clock: {} }], [{ clock, maxKeys: 0 }], [{ clock, maxKeys: 1.5 }], [{ clock, maxKeys: 1_000_001 }], [{ clock, maxKeys: "5" }], [null]])("%j ⇒ رد", (cfg) => {
    expect(createMemoryRateStore(cfg as never).ok).toBe(false);
  });
  it("مرزها پذیرفته", () => {
    expect(createMemoryRateStore({ clock, maxKeys: 1 }).ok).toBe(true);
    expect(createMemoryRateStore({ clock, maxKeys: MEMORY_STORE_LIMITS.maxKeys.max }).ok).toBe(true);
  });
});

describe("createMemoryRateStore · قراردادِ RateStore", () => {
  it("read: نبود ⇒ null؛ پس از swap مقدار را می‌دهد", async () => {
    const { s } = mk();
    expect(await s.read("k")).toBeNull();
    expect(await s.swap("k", null, 5, 2_000_000)).toBe(true);
    expect(await s.read("k")).toBe(5);
  });
  it("swap: CAS — expected نادرست ⇒ false و بدون تغییر", async () => {
    const { s } = mk();
    await s.swap("k", null, 5, 2_000_000);
    expect(await s.swap("k", null, 9, 2_000_000)).toBe(false); // expected=null ولی کلید هست
    expect(await s.swap("k", 4, 9, 2_000_000)).toBe(false);
    expect(await s.read("k")).toBe(5);
    expect(await s.swap("k", 5, 9, 2_000_000)).toBe(true);
    expect(await s.read("k")).toBe(9);
  });
  it("swap با expected غیرِ null روی کلیدِ نبود ⇒ false", async () => {
    const { s } = mk();
    expect(await s.swap("k", 0, 1, 2_000_000)).toBe(false);
    expect(await s.read("k")).toBeNull();
  });
  it("انقضا: دقیقاً در expiresAt منقضی (≤)؛ یک میلی‌ثانیه پیش‌تر هنوز زنده", async () => {
    const { s, set } = mk();
    await s.swap("k", null, 5, 1_000_100);
    set(1_000_099);
    expect(await s.read("k")).toBe(5);
    set(1_000_100);
    expect(await s.read("k")).toBeNull();
  });
  it("کلیدِ منقضی مثلِ نبود است: swap با expected=null می‌نویسد", async () => {
    const { s, set } = mk();
    await s.swap("k", null, 5, 1_000_100);
    set(1_000_200);
    expect(await s.swap("k", null, 7, 1_000_900)).toBe(true);
    expect(await s.read("k")).toBe(7);
  });
  it("swap و expected=مقدارِ منقضی (غیرِ null) ⇒ false", async () => {
    const { s, set } = mk();
    await s.swap("k", null, 5, 1_000_100);
    set(1_000_200);
    expect(await s.swap("k", 5, 7, 1_000_900)).toBe(false);
  });
});

describe("createMemoryRateStore · ظرفیت (شکست‌بسته)", () => {
  it("پر ⇒ کلیدِ تازه می‌پرتابد و هیچ کلیدِ زنده بیرون نمی‌افتد", async () => {
    const { s } = mk(2);
    await s.swap("a", null, 1, 9_000_000);
    await s.swap("b", null, 2, 9_000_000);
    await expect(s.swap("c", null, 3, 9_000_000)).rejects.toThrow();
    expect(await s.read("a")).toBe(1);
    expect(await s.read("b")).toBe(2);
    expect(await s.read("c")).toBeNull();
    expect(s.size()).toBe(2);
  });
  it("به‌روزرسانیِ کلیدِ موجود در حالتِ پر مجاز است", async () => {
    const { s } = mk(1);
    await s.swap("a", null, 1, 9_000_000);
    expect(await s.swap("a", 1, 2, 9_000_000)).toBe(true);
  });
  it("منقضی‌ها پیش از رد پاک می‌شوند ⇒ جا باز می‌شود", async () => {
    const { s, set } = mk(2);
    await s.swap("a", null, 1, 1_000_100);
    await s.swap("b", null, 2, 1_000_100);
    set(1_000_100);
    expect(await s.swap("c", null, 3, 2_000_000)).toBe(true);
    expect(s.size()).toBe(1);
  });
  it("باختِ CAS روی کلیدِ تازه در حالتِ پر می‌پرتابد؟ نه — false (مقایسه پیش از ظرفیت)", async () => {
    const { s } = mk(1);
    await s.swap("a", null, 1, 9_000_000);
    expect(await s.swap("zz", 5, 1, 9_000_000)).toBe(false);
  });
});

describe("createMemoryRateStore · ورودیِ بد", () => {
  it.each([[""], ["x".repeat(301)], [5 as never]])("کلیدِ بد %j می‌پرتابد", async (k) => {
    const { s } = mk();
    await expect(s.read(k)).rejects.toThrow();
    await expect(s.swap(k, null, 1, 2_000_000)).rejects.toThrow();
  });
  it("کلیدِ ۳۰۰ نویسه مجاز", async () => {
    const { s } = mk();
    expect(await s.swap("x".repeat(300), null, 1, 2_000_000)).toBe(true);
  });
  it.each([[Number.NaN], [1.5], [Number.POSITIVE_INFINITY]])("مقدارِ بدِ %s می‌پرتابد", async (v) => {
    const { s } = mk();
    await expect(s.swap("k", null, v, 2_000_000)).rejects.toThrow();
    await expect(s.swap("k", null, 1, v)).rejects.toThrow();
  });
  it("کلیدهای prototype (`__proto__`, `constructor`) داده‌ی عادی‌اند", async () => {
    const { s } = mk();
    expect(await s.read("__proto__")).toBeNull();
    expect(await s.swap("constructor", null, 1, 2_000_000)).toBe(true);
    expect(await s.read("constructor")).toBe(1);
  });
});
