/**
 * نگاشتِ خطا (داخلی). اصل: پیام به فراخواننده/لاگ **هرگز** شماره، کد، توکن، رکورد، رشتهٔ اتصال یا SQL را نمی‌آورد؛ فقط SQLSTATE و نامِ قید.
 * (خطای خامِ drizzle متنِ کامل کوئری و **پارامترها** را دارد — یعنی شمارهٔ تلفن و هشِ توکن؛ پس هرگز از این ماژول بیرون نمی‌رود.)
 */
import type { IdentityPgError, IdentityPgErrorCode } from "./types";

const FIXED: Readonly<Record<IdentityPgErrorCode, string>> = Object.freeze({
  INVALID_INPUT: "گزینهٔ ذخیرهٔ هویت نامعتبر است.",
  INVALID_RECORD: "رکورد یا آرگومانِ ورودیِ ذخیرهٔ هویت شکلِ مجاز ندارد.",
  NOT_MIGRATED: "پایگاهِ هویت مهاجرت نشده یا مهاجرتِ معلق دارد.",
  MIGRATION_TAMPERED: "دفتر مهاجرت‌های هویت با کد نمی‌خواند.",
  MIGRATION_UNKNOWN: "پایگاهِ هویت از نسخهٔ جدیدتری است؛ برنامه را به‌روز کنید.",
  UNSAFE_SESSION: "نگهبان‌های پایگاهِ هویت فعال نیستند؛ نوشتن بسته شد.",
  CORRUPT_DATA: "دادهٔ ذخیره‌شدهٔ هویت شکلِ مجاز ندارد.",
  DB_ERROR: "خطای پایگاه در ذخیرهٔ هویت.",
});

/** درون یک تراکنش پرتاب می‌شود تا برگردد؛ مرزِ عمومی همیشه پیامِ ثابت می‌دهد. */
export class IdentityPgFailure extends Error {
  readonly error: IdentityPgError;
  constructor(error: IdentityPgError) {
    super(error.code);
    this.name = "IdentityPgFailure";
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

export const pgError = (code: IdentityPgErrorCode, extra: Readonly<{ pgCode?: string; constraint?: string }> = {}): IdentityPgFailure =>
  new IdentityPgFailure(Object.freeze({ code, message: FIXED[code], ...extra }));

export const invalidRecord = (): IdentityPgFailure => pgError("INVALID_RECORD");
export const corrupt = (): IdentityPgFailure => pgError("CORRUPT_DATA");

/** هر استثنایی ⇒ خطای ایمنِ ثابت (هرگز متنِ اصلی). */
export function toPgError(e: unknown): IdentityPgFailure {
  if (e instanceof IdentityPgFailure) return e;
  const pg = findPgError(e);
  if (pg === null) return pgError("DB_ERROR");
  return pgError("DB_ERROR", { pgCode: pg.code, ...(pg.constraint !== undefined ? { constraint: pg.constraint } : {}) });
}
