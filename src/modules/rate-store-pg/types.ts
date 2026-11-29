/**
 * نوع‌های آداپتور PostgreSQL ذخیرهٔ محدودکنندهٔ نرخ (ADR-0099، برش ۸ از ۸ی identity).
 * این ماژول هرگز اتصال نمی‌سازد و `process.env` نمی‌خواند: `drizzle(pool)` و ساعت از بیرون می‌آیند.
 * **هیچ import از ماژولِ دیگری نیست**: `read`/`swap` یک «پورتِ ساختاری» است و سازگاری‌اش با پورتِ محدودکننده را
 * `tooling/rate-store-pg-contract.pg.test.ts` با `tsc` و با اجرا قفل می‌کند.
 */
import type { SQL } from "drizzle-orm";

/** زیرمجموعهٔ کوچکِ drizzle که لازم داریم (method-syntax تا `NodePgDatabase` و تراکنشش بی‌cast پذیرفته شوند). */
export interface RatePgExecutor {
  execute(query: SQL): PromiseLike<{ rows: Record<string, unknown>[] }>;
}

export type RatePgTransactionConfig = Readonly<{ accessMode?: "read only" | "read write" }>;

export interface RatePgDatabase extends RatePgExecutor {
  transaction<T>(run: (tx: RatePgExecutor) => Promise<T>, config?: RatePgTransactionConfig): Promise<T>;
}

/** ساعتِ تزریقی (میلی‌ثانیهٔ epoch)؛ همان ساعتی که محدودکننده می‌گیرد، تا TAT و انقضا در یک مقیاس بمانند. */
export type RatePgClock = Readonly<{ now: () => number }>;

export type RatePgErrorCode =
  | "INVALID_INPUT" // گزینهٔ ساخت نامعتبر
  | "INVALID_ARGUMENT" // کلید/مقدارِ ورودیِ read/swap/purge شکلِ مجاز ندارد
  | "INVALID_CLOCK" // ساعت عددِ صحیحِ نامنفی نداد
  | "NOT_MIGRATED"
  | "MIGRATION_TAMPERED"
  | "MIGRATION_UNKNOWN"
  | "UNSAFE_SESSION" // قید/تریگر نیست یا جلسه تریگرها را خاموش کرده؛ نوشتن بسته شد
  | "CORRUPT_DATA"
  | "DB_ERROR";

/** پیام همیشه ثابت است؛ هرگز کلید (IP)، مقدار، SQL یا متنِ خطای pg. `pgCode`/`constraint` فقط SQLSTATE و نامِ قیدِ ما هستند. */
export type RatePgError = Readonly<{ code: RatePgErrorCode; message: string; pgCode?: string; constraint?: string }>;

export type RatePgResult<T> = Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; error: RatePgError }>;

export type RatePgStoreOptions = Readonly<{
  clock: RatePgClock;
  /** پیش‌فرض `rate_limit`. **باید از پیش وجود داشته باشد** (این ماژول `CREATE SCHEMA` نمی‌زند). */
  schema?: string;
  /** سقفِ سمتِ پایگاهِ هر عملیات (`statement_timeout` و `lock_timeout`)، ۱۰۰ تا ۶۰٬۰۰۰ میلی‌ثانیه؛ پیش‌فرض ۲۰۰۰. */
  statementTimeoutMs?: number;
}>;

export type RatePgMigrationReport = Readonly<{ applied: readonly string[]; alreadyApplied: readonly string[] }>;

export type RatePgStatus = Readonly<{
  schemaExists: boolean;
  applied: readonly string[];
  pending: readonly string[];
  /** مشکل‌های ثابتِ بی‌داده (قید/تریگرِ نبود یا غیرفعال). */
  problems: readonly string[];
  ready: boolean;
}>;

/**
 * `read`/`swap` همان قراردادِ پورتِ `RateStore`ی محدودکننده‌اند:
 * - `read`: مقدارِ زنده (`expires_at_ms > now`) یا `null`.
 * - `swap`: CASِ اتمیکِ یک‌دستوری؛ `expected===null` یعنی «نبود یا منقضی». باختِ مسابقه ⇒ `false`؛ خطای زیرساخت ⇒ **پرتاب**.
 */
export interface PgRateStore {
  readonly schema: string;
  read(key: string): Promise<number | null>;
  swap(key: string, expected: number | null, next: number, expiresAtMs: number): Promise<boolean>;
  /** ردیف‌های منقضی را (حداکثر `limit`، پیش‌فرض ۱۰۰۰) بدونِ مسدودکردنِ نوشتن‌های زنده پاک می‌کند و شمارشِ پاک‌شده را می‌دهد. */
  purgeExpired(limit?: number): Promise<number>;
  /** مهاجرتِ زیرِ قفل و در یک تراکنش؛ شِما باید وجود داشته باشد. idempotent. */
  migrate(): Promise<RatePgResult<RatePgMigrationReport>>;
  /** فقط‌خواندنی؛ هرگز نمی‌نویسد. */
  status(): Promise<RatePgResult<RatePgStatus>>;
}
