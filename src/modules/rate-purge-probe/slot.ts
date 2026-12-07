/**
 * rate-purge-probe — جایگاهِ «منبعِ پروب» روی ظرفِ تزریقی (همان الگوی singletonِ ماژول‌های بوت). ماژول ظرف را نمی‌شناسد (فقط آنچه می‌گیرد).
 * شکست‌بسته: مقدارِ بیگانه زیرِ کلید بازنویسی نمی‌شود؛ هیچ تابعی نمی‌پرتابد.
 */
import type { ProbeSource } from "./types";

export const RATE_PURGE_PROBE_KEY: unique symbol = Symbol.for("legal-platform.rate-purge-probe");

const isStore = (v: unknown): v is Record<symbol, unknown> => (typeof v === "object" || typeof v === "function") && v !== null;
const isSource = (v: unknown): v is ProbeSource => typeof v === "object" && v !== null && typeof (v as { read?: unknown }).read === "function";

export type SlotRead = Readonly<{ kind: "none" }> | Readonly<{ kind: "source"; source: ProbeSource }> | Readonly<{ kind: "foreign" }> | Readonly<{ kind: "bad-store" }>;

export function readSlot(store: unknown): SlotRead {
  try {
    if (!isStore(store)) return { kind: "bad-store" };
    const v = store[RATE_PURGE_PROBE_KEY];
    if (v === undefined) return { kind: "none" };
    return isSource(v) ? { kind: "source", source: v } : { kind: "foreign" };
  } catch {
    return { kind: "bad-store" };
  }
}

/**
 * `true` فقط اگر نوشتن و خواندنِ دوباره همان منبع را داد. منبعِ پیشینِ معتبر (مثلاً بارگذاریِ دوباره) جایگزین می‌شود؛
 * مقدارِ بیگانه یا ظرفِ نامعتبر ⇒ `false` و بی‌نوشتن.
 */
export function installProbeSource(store: unknown, source: unknown): boolean {
  try {
    if (!isSource(source)) return false;
    const cur = readSlot(store);
    if (cur.kind === "bad-store" || cur.kind === "foreign") return false;
    (store as Record<symbol, unknown>)[RATE_PURGE_PROBE_KEY] = source;
    return (store as Record<symbol, unknown>)[RATE_PURGE_PROBE_KEY] === source;
  } catch {
    return false;
  }
}

/** فقط اگر هنوز همان منبع است برمی‌دارد (منبعِ تازه‌تر یا بیگانه را نمی‌زند). */
export function removeProbeSource(store: unknown, source: unknown): void {
  try {
    if (isStore(store) && store[RATE_PURGE_PROBE_KEY] === source) delete store[RATE_PURGE_PROBE_KEY];
  } catch {
    // ظرفِ قفل‌شده: چیزی برای برداشتن نیست.
  }
}
