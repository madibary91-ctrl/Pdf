/**
 * رابط عمومی rate-store-purge-bootstrap (اتصالِ حلقهٔ نگهداشتِ ذخیرهٔ نرخ به بوتِ برنامه؛ ADR-0105).
 * هر چیز دیگرِ این پوشه داخلی است و از بیرونِ ماژول نباید import شود. گلوی Node در `src/instrumentation-rate-purge.ts` است.
 */
export { startRatePurgeBootstrap } from "./bootstrap";
export { getRatePurge, RATE_PURGE_STORE_KEY } from "./singleton";
export { parseBootstrapEnv, KNOWN_ENV, ENV_LOOP } from "./env";
export type {
  EnvResult,
  PurgeBootstrapConfig,
  PurgeBootstrapErrorCode,
  PurgeBootstrapEvent,
  PurgeBootstrapOutcome,
  PurgeHandleState,
  PurgeHandleStatus,
  PurgeHandleStopResult,
  PurgeOpenedDatabase,
  PurgeSettings,
  PurgeSignal,
  PurgeSignalSource,
  PurgeStopTrigger,
  RatePurgeHandle,
} from "./types";
