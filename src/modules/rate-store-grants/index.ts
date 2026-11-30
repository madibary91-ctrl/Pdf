/**
 * رابط عمومی rate-store-grants (ADR-0103): CLIِ رسمیِ حقوقِ نقشِ زمانِ اجرای ذخیرهٔ نرخ — `plan` (بی‌اتصال)، `verify` (فقط‌خواندنی؛
 * سنجشِ حقوقِ مؤثر در برابرِ قرارداد) و `apply` (REVOKE/GRANTِ همگراکننده در یک تراکنش و خواندنِ دوباره)، با کدهای خروجِ بسته و گزارشِ JSONِ بی‌نشت.
 * هر چیز دیگر داخلی است و از بیرون ماژول نباید import شود.
 */
export { runRateStoreGrants } from "./cli";
export { parseGrantsArgs, USAGE as RATE_STORE_GRANTS_USAGE } from "./args";
export { planStatements } from "./plan";
export { GRANTS_EXIT } from "./types";
export { RUNTIME_CONTRACT, CONTRACT_TABLES, DEFAULT_RATE_SCHEMA, parseRole as parseRuntimeRole } from "./contract";
export type {
  ArgsResult,
  GrantsCode,
  GrantsExitCode,
  GrantsInput,
  GrantsOutcome,
  GrantsPhase,
  GrantsPorts,
  GrantsReport,
  GrantsSettings,
  GrantsTimer,
  OpenedGrantsDatabase,
  QueryPort,
  TransactPort,
} from "./types";
