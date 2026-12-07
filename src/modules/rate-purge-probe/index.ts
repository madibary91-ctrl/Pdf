/**
 * رابط عمومی rate-purge-probe (پروب‌های live/startup/ready برای حلقهٔ نگهداشتِ ذخیرهٔ نرخ؛ ADR-0106؛ کهنگیِ «زنده ولی ساکت»: ADR-0107).
 * هر چیز دیگرِ این پوشه داخلی است و از بیرونِ ماژول نباید import شود. گلوی انتشارِ منبع در `src/instrumentation-rate-purge-probe.ts` است.
 */
export { probeHttpResponse } from "./http";
export { probeRatePurge, isProbeKind, FAILING_THRESHOLD, PROBE_KINDS } from "./evaluate";
export { installProbeSource, removeProbeSource, RATE_PURGE_PROBE_KEY } from "./slot";
export type {
  BootFailureCode,
  Freshness,
  HandleState,
  LoopState,
  LoopView,
  ProbeBody,
  ProbeDetail,
  ProbeKind,
  ProbeReason,
  ProbeResult,
  ProbeSource,
  ProbeState,
  Snapshot,
  Timing,
} from "./types";
