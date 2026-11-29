/**
 * رابط عمومی identity-grants (ADR-0095؛ برش ۴ از ۷ی identity): CLIِ رسمیِ حقوقِ نقشِ زمانِ اجرای هویت — `plan` (بی‌اتصال)، `verify` (فقط‌خواندنی؛
 * سنجشِ حقوقِ مؤثر در برابرِ قرارداد) و `apply` (REVOKE/GRANTِ همگراکننده در یک تراکنش و خواندنِ دوباره)، با کدهای خروجِ بسته و گزارشِ JSONِ بی‌نشت.
 * هر چیز دیگر داخلی است و از بیرون ماژول نباید import شود.
 */
export { runIdentityGrants } from "./cli";
export { parseGrantsArgs, USAGE as IDENTITY_GRANTS_USAGE } from "./args";
export { planStatements } from "./plan";
export { GRANTS_EXIT } from "./types";
export { RUNTIME_CONTRACT, CONTRACT_TABLES, DEFAULT_IDENTITY_SCHEMA, parseRole as parseRuntimeRole } from "./contract";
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
