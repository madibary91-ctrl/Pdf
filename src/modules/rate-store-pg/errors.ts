/**
 * نگاشتِ خطا (داخلی). اصل: پیام به فراخواننده/لاگ **هرگز** کلید (که IPِ کلاینت دارد)، مقدار، رشتهٔ اتصال یا SQL را نمی‌آورد؛
 * فقط SQLSTATE و نامِ قید. (خطای خامِ drizzle متنِ کامل کوئری و **پارامترها** را دارد — یعنی IP؛ پس هرگز از این ماژول بیرون نمی‌رود.)
 */
import type { RatePgError, RatePgErrorCode } from "./types";

const FIXED: Readonly<Record<RatePgErrorCode, string>> = Object.freeze({
  INVALID_INPUT: "گزینهٔ ذخیرهٔ نرخ نامعتبر است.",
  INVALID_ARGUMENT: "کلید یا مقدارِ ورودیِ ذخیرهٔ نرخ شکلِ مجاز ندارد.",
  INVALID_CLOCK: "ساعتِ ذخیرهٔ نرخ عددِ صحیحِ نامنفی نداد.",
  NOT_MIGRATED: "پایگاهِ ذخیرهٔ نرخ مهاجرت نشده یا مهاجرتِ معلق دارد.",
  MIGRATION_TAMPERED: "دفتر مهاجرت‌های ذخیرهٔ نرخ با کد نمی‌خواند.",
  MIGRATION_UNKNOWN: "پایگاهِ ذخیرهٔ نرخ از نسخهٔ جدیدتری است؛ برنامه را به‌روز کنید.",
  UNSAFE_SESSION: "نگهبان‌های پایگاهِ ذخیرهٔ نرخ فعال نیستند؛ نوشتن بسته شد.",
  CORRUPT_DATA: "دادهٔ ذخیره‌شدهٔ نرخ شکلِ مجاز ندارد.",
  DB_ERROR: "خطای پایگاه در ذخیرهٔ نرخ.",
});

/** درون یک تراکنش پرتاب می‌شود تا برگردد؛ مرزِ عمومی همیشه پیامِ ثابت می‌دهد. */
export class RatePgFailure extends Error {
  readonly error: RatePgError;
  constructor(error: RatePgError) {
    super(error.code);
    this.name = "RatePgFailure";
    this.error = error;
  }
}

type PgLike = Readonly<{ code: string; constraint?: string }>;

/** خطای pg را می‌یابد؛ drizzle آن را در `cause` می‌پیچد. */
export function findPgError(e: unknown): PgLike | null {
  let cur: unknown = e;
  for (let depth = 0; depth < 6 && typeof cur === "object" && cur !== null; depth++) {
    const rec = cur as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (typeof rec.code === "string" && /^[0-9A-Z]{5}$/.test(rec.code)) {
      return { code: rec.code, ...(typeof rec.constraint === "string" && /^[a-z0-9_]{1,63}$/.test(rec.constraint) ? { constraint: rec.constraint } : {}) };
    }
    cur = rec.cause;
  }
  return null;
}

export const pgError = (code: RatePgErrorCode, extra: Readonly<{ pgCode?: string; constraint?: string }> = {}): RatePgFailure =>
  new RatePgFailure(Object.freeze({ code, message: FIXED[code], ...extra }));

export const invalidArgument = (): RatePgFailure => pgError("INVALID_ARGUMENT");
export const corrupt = (): RatePgFailure => pgError("CORRUPT_DATA");

/** هر استثنایی ⇒ خطای ایمنِ ثابت (هرگز متنِ اصلی). */
export function toPgError(e: unknown): RatePgFailure {
  if (e instanceof RatePgFailure) return e;
  const pg = findPgError(e);
  if (pg === null) return pgError("DB_ERROR");
  return pgError("DB_ERROR", { pgCode: pg.code, ...(pg.constraint !== undefined ? { constraint: pg.constraint } : {}) });
}
