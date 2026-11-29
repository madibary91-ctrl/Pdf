/**
 * نام شِما و ارجاع به جدول‌ها (داخلی). نام شِما تنها «شناسه‌ای» است که در SQL می‌نشیند؛ فهرست‌سفیدِ سخت‌گیرانه دارد و همیشه نقل‌قول می‌شود.
 * همهٔ مقدارهای دیگر (کلید، TAT، انقضا، ساعت) پارامترِ پیوندی‌اند، نه الحاقِ رشته.
 */
import { sql, type SQL } from "drizzle-orm";
import type { RatePgResult } from "./types";

export const RATE_PG_DEFAULT_SCHEMA = "rate_limit";
export const STATE_TABLE = "rate_state";
export const LEDGER_TABLE = "rate_migration_ledger";

const SCHEMA_RE = /^[a-z][a-z0-9_]{0,39}$/;
const RESERVED = new Set(["public", "information_schema"]);

export function parseSchemaName(value: unknown): RatePgResult<string> {
  if (typeof value !== "string" || !SCHEMA_RE.test(value) || RESERVED.has(value) || value.startsWith("pg_")) {
    return {
      ok: false,
      error: { code: "INVALID_INPUT", message: "نام شِما نامعتبر است؛ فقط حروف کوچک لاتین، عدد و _ (با حرف شروع، حداکثر ۴۰ نویسه) و نه public، information_schema یا pg_*." },
    };
  }
  return { ok: true, value };
}

export type TableName = typeof STATE_TABLE | typeof LEDGER_TABLE;

/** `"schema"."table"` با نقل‌قولِ امن. */
export function tableRef(schema: string, table: TableName): SQL {
  return sql`${sql.identifier(schema)}.${sql.identifier(table)}`;
}
