/**
 * نام شِما و ارجاع به جدول‌ها (داخلی). نام شِما تنها «شناسه‌ای» است که در SQL می‌نشیند؛ فهرست‌سفیدِ سخت‌گیرانه دارد و همیشه نقل‌قول می‌شود.
 * همهٔ مقدارهای دیگر پارامتر پیوندی‌اند، نه الحاقِ رشته.
 */
import { sql, type SQL } from "drizzle-orm";
import type { IdentityPgResult } from "./types";

export const IDENTITY_PG_DEFAULT_SCHEMA = "identity";
export const USERS_TABLE = "identity_users";
export const CHALLENGES_TABLE = "identity_challenges";
export const SESSIONS_TABLE = "identity_sessions";
export const MEMBERSHIPS_TABLE = "identity_memberships";
export const LEDGER_TABLE = "identity_migration_ledger";

const SCHEMA_RE = /^[a-z][a-z0-9_]{0,39}$/;
const RESERVED = new Set(["public", "information_schema"]);

export function parseSchemaName(value: unknown): IdentityPgResult<string> {
  if (typeof value !== "string" || !SCHEMA_RE.test(value) || RESERVED.has(value) || value.startsWith("pg_")) {
    return {
      ok: false,
      error: { code: "INVALID_INPUT", message: "نام شِما نامعتبر است؛ فقط حروف کوچک لاتین، عدد و _ (با حرف شروع، حداکثر ۴۰ نویسه) و نه public، information_schema یا pg_*." },
    };
  }
  return { ok: true, value };
}

export type TableName = typeof USERS_TABLE | typeof CHALLENGES_TABLE | typeof SESSIONS_TABLE | typeof MEMBERSHIPS_TABLE | typeof LEDGER_TABLE;

/** `"schema"."table"` با نقل‌قولِ امن. */
export function tableRef(schema: string, table: TableName): SQL {
  return sql`${sql.identifier(schema)}.${sql.identifier(table)}`;
}
