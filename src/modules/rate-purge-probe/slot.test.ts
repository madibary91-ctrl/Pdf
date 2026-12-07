import { describe, expect, it } from "vitest";
import { RATE_PURGE_PROBE_KEY, installProbeSource, readSlot, removeProbeSource } from "./slot";

const src = (): { read: () => unknown } => ({ read: () => ({ phase: "disabled" }) });

describe("rate-purge-probe · جایگاه", () => {
  it("کلید با Symbol.for ثابت است (بسته‌های جدای Next همان ظرف را می‌بینند)", () => {
    expect(RATE_PURGE_PROBE_KEY).toBe(Symbol.for("legal-platform.rate-purge-probe"));
  });

  it("ظرفِ خالی ⇒ none؛ پس از نصب ⇒ source", () => {
    const store: Record<symbol, unknown> = {};
    expect(readSlot(store)).toEqual({ kind: "none" });
    const s = src();
    expect(installProbeSource(store, s)).toBe(true);
    expect(readSlot(store)).toEqual({ kind: "source", source: s });
  });

  it("نصبِ دوباره منبعِ معتبرِ پیشین را جایگزین می‌کند (بارگذاریِ دوباره)", () => {
    const store: Record<symbol, unknown> = {};
    const a = src();
    const b = src();
    installProbeSource(store, a);
    expect(installProbeSource(store, b)).toBe(true);
    expect(store[RATE_PURGE_PROBE_KEY]).toBe(b);
  });

  it.each([["رشته", "x"], ["عدد", 3], ["شیءِ بی‌read", {}], ["read غیرِ تابع", { read: 1 }], ["آرایه", []]])("مقدارِ بیگانه (%s) زیرِ کلید بازنویسی نمی‌شود", (_n, foreign) => {
    const store: Record<symbol, unknown> = { [RATE_PURGE_PROBE_KEY]: foreign };
    expect(readSlot(store)).toEqual({ kind: "foreign" });
    expect(installProbeSource(store, src())).toBe(false);
    expect(store[RATE_PURGE_PROBE_KEY]).toBe(foreign);
  });

  it.each([["null", null], ["undefined", undefined], ["عدد", 1], ["رشته", "s"], ["بولین", true]])("ظرفِ نامعتبر (%s) ⇒ bad-store و نصبِ false", (_n, store) => {
    expect(readSlot(store)).toEqual({ kind: "bad-store" });
    expect(installProbeSource(store, src())).toBe(false);
  });

  it.each([["null", null], ["تابع", () => 1], ["شیءِ بی‌read", {}], ["read غیرِ تابع", { read: "x" }], ["رشته", "s"]])("منبعِ نامعتبر (%s) نصب نمی‌شود", (_n, bad) => {
    const store: Record<symbol, unknown> = {};
    expect(installProbeSource(store, bad)).toBe(false);
    expect(readSlot(store)).toEqual({ kind: "none" });
  });

  it("ظرفِ فریز‌شده ⇒ نصب false و بی‌پرتاب", () => {
    const store = Object.freeze({}) as Record<symbol, unknown>;
    expect(() => installProbeSource(store, src())).not.toThrow();
    expect(installProbeSource(store, src())).toBe(false);
  });

  it("ظرفی که getter می‌پرتاباند ⇒ bad-store و نصبِ false، بی‌پرتاب", () => {
    const store = {} as Record<symbol, unknown>;
    Object.defineProperty(store, RATE_PURGE_PROBE_KEY, {
      get() {
        throw new Error("x");
      },
      configurable: true,
    });
    expect(readSlot(store)).toEqual({ kind: "bad-store" });
    expect(installProbeSource(store, src())).toBe(false);
  });

  it("ظرفی که نوشتن را بی‌صدا نادیده می‌گیرد ⇒ نصب false (خواندنِ دوباره)", () => {
    const store = new Proxy({} as Record<symbol, unknown>, { set: () => true });
    expect(installProbeSource(store, src())).toBe(false);
  });

  it("برداشتن فقط همان منبع را برمی‌دارد", () => {
    const store: Record<symbol, unknown> = {};
    const a = src();
    const b = src();
    installProbeSource(store, a);
    removeProbeSource(store, b);
    expect(store[RATE_PURGE_PROBE_KEY]).toBe(a);
    removeProbeSource(store, a);
    expect(RATE_PURGE_PROBE_KEY in store).toBe(false);
  });

  it("برداشتن روی ظرفِ نامعتبر/قفل‌شده نمی‌پرتابد", () => {
    expect(() => removeProbeSource(null, src())).not.toThrow();
    const locked = Object.freeze({ [RATE_PURGE_PROBE_KEY]: src() });
    expect(() => removeProbeSource(locked, locked[RATE_PURGE_PROBE_KEY])).not.toThrow();
  });
});
