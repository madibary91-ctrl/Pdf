/**
 * رابط عمومی identity-migrate (برش ۳ از ۷ی identity، ADR-0094): CLIِ رسمیِ مهاجرتِ زمانِ استقرارِ شِمای ذخیرهٔ هویت (`identity-store-pg`) — `status` (فقط‌خواندنی) و
 * `up` (با `--create-schema` اختیاری)، با کدهای خروجِ بسته، گزارشِ JSONِ بی‌نشت و مهلتِ کل. هر چیز دیگر داخلی است و از بیرون ماژول نباید import شود.
 */
export { runIdentityMigrate } from "./cli";
export { parseMigrateArgs, USAGE as IDENTITY_MIGRATE_USAGE } from "./args";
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
  IdentityState,
} from "./types";
