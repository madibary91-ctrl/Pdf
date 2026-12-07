/**
 * رابط عمومی rate-store-purge (حلقهٔ نگهداشتِ دوره‌ایِ `purgeExpired` برای ذخیرهٔ نرخ؛ ADR-0104).
 * هر چیز دیگرِ این پوشه داخلی است و از بیرونِ ماژول نباید import شود. به `src/app` وصل نیست.
 */
export { createRatePurgeLoop } from "./loop";
export { PURGE_LIMITS } from "./config";
export type {
  PurgeConfigError,
  PurgeFailureCode,
  PurgeLoopEvent,
  PurgeLoopOptions,
  PurgeOutcome,
  PurgeResult,
  PurgeStartFailureReason,
  PurgeStartResult,
  PurgeState,
  PurgeStatus,
  PurgeStopResult,
  PurgeTimer,
  PurgeableStore,
  RatePurgeLoop,
} from "./types";
