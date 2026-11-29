/**
 * مهاجرت‌های شِمای ذخیرهٔ نرخ — SQL دست‌نویس (🔴 ناحیهٔ پرریسک: سقفِ نرخِ ورود/پیامک + مهاجرت پایگاه؛ ADR-0099).
 *
 * قواعد (همان الگوی ذخیرهٔ هویتِ PG):
 *  1. مهاجرتِ اعمال‌شده **هرگز ویرایش نمی‌شود**؛ تغییر = مهاجرت تازه (`0002_…`). تست، checksum را قفل کرده است.
 *  2. هر مهاجرت فهرستی از دستورها است و در **یک تراکنش** اجرا می‌شود.
 *  3. `{{schema}}` هنگام اجرا با نامِ نقل‌قول‌شدهٔ شِما (پس از فهرست‌سفید) جایگزین می‌شود. **هیچ `CREATE SCHEMA` اینجا نیست.**
 *  4. قیدها دفاع در عمق‌اند و با مرزبانیِ کد یکی هستند؛ ستونِ کلید `COLLATE "C"` تا مقایسه به locale پایگاه وابسته نباشد.
 *  5. **TRUNCATE جدولِ وضعیت را تریگر می‌بندد**: TRUNCATE = بازنشانیِ همهٔ سقف‌ها برای همهٔ مهاجمان (مالکِ جدول یا ابَرکاربر می‌تواند
 *     تریگر را بردارد؛ `status()` وجودش را می‌سنجد و نوشتن در جلسهٔ ناامن بسته می‌شود).
 *  6. وضعیتِ هر کلید فقط یک عدد (TAT) و یک انقضاست؛ **هیچ ستونِ دیگری (IP خام، زمانِ ساخت) نگه داشته نمی‌شود**. کلید خودش را
 *     فراخوان می‌سازد (`rl1|<rule>|<subject>`)؛ پس IP **در کلید** هست (محدودیتِ README).
 */
import { createHash } from "node:crypto";

export type Migration = Readonly<{ name: string; statements: readonly string[] }>;

const S = "{{schema}}";
const T = `${S}.rate_state`;
const MAX_INT = "9007199254740991";

const m0001: Migration = {
  name: "0001_init",
  statements: [
    `CREATE TABLE ${T} (
       key text COLLATE "C" NOT NULL,
       tat_ms bigint NOT NULL,
       expires_at_ms bigint NOT NULL,
       CONSTRAINT rate_state_pk PRIMARY KEY (key),
       CONSTRAINT rate_state_key_ck CHECK (char_length(key) BETWEEN 1 AND 300),
       CONSTRAINT rate_state_value_ck CHECK (tat_ms >= 0 AND tat_ms <= ${MAX_INT}),
       CONSTRAINT rate_state_expiry_ck CHECK (expires_at_ms >= 0 AND expires_at_ms <= ${MAX_INT})
     )`,
    `CREATE INDEX rate_state_expiry_ix ON ${T} (expires_at_ms)`,
    `CREATE FUNCTION ${S}.rate_forbid_truncate() RETURNS trigger LANGUAGE plpgsql AS $fn$
     BEGIN
       RAISE EXCEPTION 'rate: the rate state table is never truncated' USING ERRCODE = 'integrity_constraint_violation';
     END
     $fn$`,
    `CREATE TRIGGER rate_state_no_truncate BEFORE TRUNCATE ON ${T} FOR EACH STATEMENT EXECUTE FUNCTION ${S}.rate_forbid_truncate()`,
  ],
};

export const MIGRATIONS: readonly Migration[] = [m0001];

/** نام‌های مورد انتظار (برای `status()` و نگهبانِ آمادگی)؛ منبعِ واحدش همین فایل است و آزمون با متنِ مهاجرت تطبیقشان می‌دهد. */
export const EXPECTED_TRIGGERS: readonly string[] = ["rate_state_no_truncate"];
export const EXPECTED_CONSTRAINTS: readonly string[] = ["rate_state_pk", "rate_state_key_ck", "rate_state_value_ck", "rate_state_expiry_ck"];

export function migrationChecksum(m: Migration): string {
  return createHash("sha256").update(m.name).update("\u0000").update(m.statements.join("\u0000")).digest("hex");
}

/** `{{schema}}` ← نامِ نقل‌قول‌شده؛ نام پیش‌تر با `parseSchemaName` سنجیده شده (فقط `[a-z0-9_]`)، پس تزریق ممکن نیست. */
export function renderStatement(statement: string, schema: string): string {
  return statement.split("{{schema}}").join(`"${schema}"`);
}
