/**
 * ذخیرهٔ درون‌حافظه‌ایِ `RateStore` (ADR-0098) برای آزمون/توسعه/یک نمونهٔ واحد. عملیات همگام‌اند، پس CAS در JSِ تک‌نخ اتمیک است.
 * **شکست‌بسته در ظرفیت:** وقتی `maxKeys` کلیدِ زنده پر است، کلیدِ تازه **پرتاب** می‌کند (محدودکننده ⇒ `unavailable`)؛ هرگز
 * کلیدِ قدیمیِ زنده را بیرون نمی‌اندازد (بیرون‌اندازی = بازنشانیِ سقفِ مهاجمی که کلیدها را سیل می‌کند).
 * چند نمونهٔ سرور ⇒ این ذخیره کافی نیست (هر نمونه شمارندهٔ جدا)؛ ذخیرهٔ مشترک برشِ بعد است.
 */
import type { Clock, RateStore, Result } from "./types";

export const MEMORY_STORE_LIMITS = Object.freeze({ maxKeys: Object.freeze({ default: 10_000, min: 1, max: 1_000_000 }), keyMax: 300 });

type Entry = { value: number; expiresAtMs: number };

export function createMemoryRateStore(config: Readonly<{ clock: Clock; maxKeys?: number }>): Result<RateStore & { size(): number }> {
  const issues: string[] = [];
  const clock = (config as { clock?: Clock } | null)?.clock;
  if (typeof clock !== "object" || clock === null || typeof clock.now !== "function") issues.push("clock: now لازم است");
  const raw = (config as { maxKeys?: unknown } | null)?.maxKeys;
  const L = MEMORY_STORE_LIMITS.maxKeys;
  if (raw !== undefined && !(typeof raw === "number" && Number.isSafeInteger(raw) && raw >= L.min && raw <= L.max)) issues.push(`maxKeys: ${L.min}..${L.max}`);
  if (issues.length > 0 || clock === undefined) return { ok: false, issues: Object.freeze(issues) };
  const maxKeys = (raw as number | undefined) ?? L.default;
  const map = new Map<string, Entry>();

  const live = (key: string): Entry | undefined => {
    const e = map.get(key);
    if (e === undefined) return undefined;
    if (e.expiresAtMs <= clock.now()) {
      map.delete(key);
      return undefined;
    }
    return e;
  };
  const guardKey = (key: unknown): void => {
    if (typeof key !== "string" || key.length === 0 || key.length > MEMORY_STORE_LIMITS.keyMax) throw new RangeError("bad key");
  };

  const store = {
    async read(key: string): Promise<number | null> {
      guardKey(key);
      return live(key)?.value ?? null;
    },
    async swap(key: string, expected: number | null, next: number, expiresAtMs: number): Promise<boolean> {
      guardKey(key);
      if (!Number.isSafeInteger(next) || !Number.isSafeInteger(expiresAtMs)) throw new RangeError("bad value");
      const cur = live(key);
      if ((cur?.value ?? null) !== expected) return false;
      if (cur === undefined && map.size >= maxKeys) {
        for (const k of [...map.keys()]) live(k); // پاک‌سازیِ منقضی‌ها
        if (map.size >= maxKeys) throw new RangeError("full");
      }
      map.set(key, { value: next, expiresAtMs });
      return true;
    },
    size(): number {
      for (const k of [...map.keys()]) live(k);
      return map.size;
    },
  };
  return { ok: true, value: Object.freeze(store) };
}
