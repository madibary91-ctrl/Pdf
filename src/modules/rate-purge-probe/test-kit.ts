/** ابزار مشترکِ آزمون‌های rate-purge-probe (از index صادر نمی‌شود؛ هیچ ماژولِ دیگری import نمی‌شود). */
import { installProbeSource } from "./slot";

export const goodLoop = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  state: "idle",
  haltReason: null,
  inFlight: false,
  runs: 4,
  batches: 4,
  totalPurged: 17,
  consecutiveFailures: 0,
  lastFailure: null,
  lastPgCode: null,
  saturated: false,
  ...over,
});

export const active = (handle: string, loop: unknown, over: Record<string, unknown> = {}): Record<string, unknown> => ({ phase: "active", handle, loop, ...over });

/** ظرفِ تازه با منبعی که `snapshot` را برمی‌گرداند (تابع ⇒ هر بار خوانده می‌شود). */
export function storeWith(snapshot: unknown | (() => unknown)): Record<symbol, unknown> {
  const store: Record<symbol, unknown> = {};
  const ok = installProbeSource(store, { read: typeof snapshot === "function" ? (snapshot as () => unknown) : () => snapshot });
  if (!ok) throw new Error("install failed");
  return store;
}
