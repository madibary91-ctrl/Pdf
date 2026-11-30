/**
 * رابط عمومی rate-store-migrate (ADR-0100): CLIِ رسمیِ مهاجرتِ زمانِ استقرارِ شِمای ذخیرهٔ نرخ (`rate-store-pg`) — `status` (فقط‌خواندنی) و
 * `up` (با `--create-schema` اختیاری)، با کدهای خروجِ بسته، گزارشِ JSONِ بی‌نشت و مهلتِ کل. هر چیز دیگر داخلی است و از بیرون ماژول نباید import شود.
 */
export { runRateStoreMigrate } from "./cli";
export { parseMigrateArgs, USAGE as RATE_STORE_MIGRATE_USAGE } from "./args";
export { MIGRATE_EXIT } from "./types";
export type {
  ArgsResult,
  CreateSchemaPort,
  MigrateCode,
  MigrateExitCode,
  MigrateInput,
  MigrateOutcome,
  MigratePhase,
  MigratePorts,
  MigrateReport,
  MigrateSettings,
  MigrateTimer,
  OpenedMigrateDatabase,
  RateStoreState,
} from "./types";
