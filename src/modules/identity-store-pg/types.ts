/**
 * نوع‌های آداپتور PostgreSQL ذخیرهٔ هویت (ADR-0093، برش ۲ از ۷ی identity).
 * این ماژول هرگز خودش اتصال نمی‌سازد و `process.env` نمی‌خواند: `drizzle(pool)` از بیرون می‌آید.
 */
import type { SQL } from "drizzle-orm";
import type { IdentityStore } from "@/modules/identity";

/** زیرمجموعهٔ کوچکِ drizzle که لازم داریم (method-syntax تا `NodePgDatabase` و تراکنشش بی‌cast پذیرفته شوند). */
export interface IdentityPgExecutor {
  execute(query: SQL): PromiseLike<{ rows: Record<string, unknown>[] }>;
}

export type IdentityPgTransactionConfig = Readonly<{ accessMode?: "read only" | "read write" }>;

export interface IdentityPgDatabase extends IdentityPgExecutor {
  transaction<T>(run: (tx: IdentityPgExecutor) => Promise<T>, config?: IdentityPgTransactionConfig): Promise<T>;
}

export type IdentityPgErrorCode =
  | "INVALID_INPUT" // نام شِما/گزینه نامعتبر
  | "INVALID_RECORD" // رکورد/آرگومانِ ورودی به ذخیره شکلِ مجاز را ندارد (پیش از هر نوشتن رد می‌شود)
  | "NOT_MIGRATED" // شِما/جدول نیست یا مهاجرت معلق دارد
  | "MIGRATION_TAMPERED" // مهاجرتِ اعمال‌شده با کد نمی‌خواند (checksum) یا حفره دارد
  | "MIGRATION_UNKNOWN" // پایگاه از نسخهٔ جدیدتری است
  | "UNSAFE_SESSION" // نگهبان‌های پایگاه فعال نیستند (تریگر/قید خاموش، session_replication_role)
  | "CORRUPT_DATA" // ردیف یا پاسخی که شکلش با مدل نمی‌خواند
  | "DB_ERROR"; // اتصال/اجرا (جزئیات عمداً نیامده)

/** `message` فارسی، ثابت و بی‌پژواکِ رشتهٔ اتصال، SQL، شماره، کد و توکن است. */
export type IdentityPgError = Readonly<{ code: IdentityPgErrorCode; message: string; pgCode?: string; constraint?: string }>;
export type IdentityPgResult<T> = Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; error: IdentityPgError }>;

export type IdentityPgMigrationReport = Readonly<{ applied: readonly string[]; alreadyApplied: readonly string[] }>;

/** گزارشِ فقط‌خواندنیِ سلامت؛ `problems` رشته‌های ثابتِ بی‌داده‌اند. هیچ شمارشِ ردیفی نمی‌کند (جدول نشست‌ها بزرگ می‌شود). */
export type IdentityPgStatus = Readonly<{
  schemaExists: boolean;
  applied: readonly string[];
  pending: readonly string[];
  problems: readonly string[];
  /** مهاجرت کامل و همهٔ قیدها/تریگرهای مورد انتظار موجود، معتبر و فعال. */
  ready: boolean;
}>;

export type IdentityPgStoreOptions = Readonly<{
  /** پیش‌فرض `identity`. **باید از پیش وجود داشته باشد** (این ماژول `CREATE SCHEMA` نمی‌زند). */
  schema?: string;
  /** سقفِ هر عملیات سمتِ پایگاه (`statement_timeout` و `lock_timeout`)، ۱۰۰ تا ۶۰٬۰۰۰ میلی‌ثانیه؛ پیش‌فرض ۵۰۰۰. */
  statementTimeoutMs?: number;
}>;

/**
 * همان `IdentityStore` است (پورتِ identity)؛ متدهای پورت فقط با پرتابِ `IdentityPgError` (پیامِ ثابت) شکست می‌خورند —
 * ماژولِ identity استثنا را بی‌متن می‌بلعد و شکست‌بسته می‌کند.
 */
export type PgIdentityStore = IdentityStore &
  Readonly<{
    schema: string;
    /** مهاجرتِ زیرِ قفل و در یک تراکنش؛ شِما باید وجود داشته باشد. idempotent. */
    migrate(): Promise<IdentityPgResult<IdentityPgMigrationReport>>;
    /** فقط‌خواندنی: مهاجرت‌ها و وجود/اعتبار/فعال‌بودنِ قیدها و تریگرها. هرگز نمی‌نویسد. */
    status(): Promise<IdentityPgResult<IdentityPgStatus>>;
  }>;
