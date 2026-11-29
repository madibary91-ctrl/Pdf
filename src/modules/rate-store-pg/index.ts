/**
 * رابط عمومی rate-store-pg (ذخیرهٔ مشترکِ PostgreSQL برای پورتِ `RateStore`ی محدودکننده؛ ADR-0099، برش ۸ از ۸ی identity).
 * هر چیز دیگرِ این پوشه داخلی است و از بیرونِ ماژول نباید import شود. به `src/app` وصل نیست و CLIِ مهاجرت/حقوق برشِ بعد است.
 */
export { createPgRateStore, STORE_LIMITS } from "./store";
export { RATE_PG_DEFAULT_SCHEMA } from "./naming";
export { RatePgFailure } from "./errors";
export type {
  PgRateStore,
  RatePgClock,
  RatePgDatabase,
  RatePgError,
  RatePgErrorCode,
  RatePgExecutor,
  RatePgMigrationReport,
  RatePgResult,
  RatePgStatus,
  RatePgStoreOptions,
} from "./types";
