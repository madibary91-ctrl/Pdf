/**
 * رابط عمومی identity-store-pg (آداپتور PostgreSQL پورتِ IdentityStore؛ ADR-0093، برش ۲ از ۷ی identity).
 * هر چیز دیگرِ این پوشه داخلی است و از بیرونِ ماژول نباید import شود.
 */
export { createPgIdentityStore, STORE_LIMITS } from "./store";
export { IDENTITY_PG_DEFAULT_SCHEMA } from "./naming";
export { IdentityPgFailure } from "./errors";
export type {
  IdentityPgDatabase,
  IdentityPgError,
  IdentityPgErrorCode,
  IdentityPgExecutor,
  IdentityPgMigrationReport,
  IdentityPgResult,
  IdentityPgStatus,
  IdentityPgStoreOptions,
  PgIdentityStore,
} from "./types";
