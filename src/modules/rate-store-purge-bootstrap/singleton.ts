/**
 * rate-store-purge-bootstrap — singletonِ فرایند روی ظرفِ تزریقی (همان الگوی `tool-policy-host/singleton.ts`). ماژول `globalThis` را نمی‌شناسد.
 * شکست‌بسته: مقدارِ بیگانه زیرِ کلید بازنویسی نمی‌شود؛ هیچ تابعی نمی‌پرتابد.
 */
import type { RatePurgeHandle } from "./types";

export const RATE_PURGE_STORE_KEY: unique symbol = Symbol.for("legal-platform.rate-store-purge");

const isStore = (v: unknown): v is Record<symbol, unknown> => (typeof v === "object" || typeof v === "function") && v !== null;
const isHandle = (v: unknown): v is RatePurgeHandle =>
  typeof v === "object" && v !== null && typeof (v as { status?: unknown }).status === "function" && typeof (v as { stop?: unknown }).stop === "function";

export type SlotRead = Readonly<{ kind: "none" }> | Readonly<{ kind: "handle"; handle: RatePurgeHandle }> | Readonly<{ kind: "foreign" }> | Readonly<{ kind: "bad-store" }>;

export function readSlot(store: unknown): SlotRead {
  try {
    if (!isStore(store)) return { kind: "bad-store" };
    const v = store[RATE_PURGE_STORE_KEY];
    if (v === undefined) return { kind: "none" };
    return isHandle(v) ? { kind: "handle", handle: v } : { kind: "foreign" };
  } catch {
    return { kind: "bad-store" };
  }
}

/** `true` فقط اگر نوشتن و خواندنِ دوباره همان دستگیره را داد. */
export function claimSlot(store: unknown, handle: RatePurgeHandle): boolean {
  try {
    if (!isStore(store)) return false;
    store[RATE_PURGE_STORE_KEY] = handle;
    return store[RATE_PURGE_STORE_KEY] === handle;
  } catch {
    return false;
  }
}

/** فقط اگر هنوز همان دستگیره است پاک می‌کند (دستگیرهٔ تازه‌تر یا بیگانه را نمی‌زند). */
export function releaseSlot(store: unknown, handle: RatePurgeHandle): void {
  try {
    if (isStore(store) && store[RATE_PURGE_STORE_KEY] === handle) delete store[RATE_PURGE_STORE_KEY];
  } catch {
    // ظرفِ قفل‌شده: چیزی برای پاک‌کردن نیست.
  }
}

/** دستگیرهٔ موجودِ این ظرف یا `null` (هرگز نمی‌پرتابد؛ مقدارِ بیگانه ⇒ `null`). */
export function getRatePurge(store: unknown): RatePurgeHandle | null {
  const s = readSlot(store);
  return s.kind === "handle" ? s.handle : null;
}
