/**
 * قراردادِ حقوقِ نقشِ زمانِ اجرای هویت (ADR-0095) — منبعِ حقیقتِ یگانهٔ «برنامه چه می‌تواند».
 *
 * اشتقاق (نه از حافظه): همان بلوکِ `GRANT`ِ READMEِ آداپتورِ PG هویت که `grants.pg.test.ts` آن را اجرا و کلِ قراردادِ ذخیره را با آن می‌گذراند و
 * کارهای ممنوع را با `42501` می‌بیند. این‌جا نسخهٔ **ایستا** و ساخت‌یافتهٔ همان بلوک است و آزمونِ همارزیِ tooling آن را با خودِ متنِ README
 * (و روی PostgreSQLِ واقعی با کاتالوگِ حقوقِ مؤثر) قفل می‌کند؛ پس این فایل نمی‌تواند بی‌صدا از بلوکِ مستند جدا شود.
 *  - شِما: `USAGE`. `CREATE` هرگز: برنامه DDL نمی‌زند.
 *  - `identity_migration_ledger`: فقط `SELECT` (آمادگی/`status` دفتر را می‌خواند؛ نوشتنِ دفتر کارِ نقشِ مهاجرت است).
 *  - `identity_users`: `SELECT`، `INSERT`. `UPDATE` هرگز (کاربر ویرایش‌ناپذیر است؛ علاوه بر تریگر با نبودنِ حق هم).
 *  - `identity_challenges`: `SELECT`، `INSERT` و `UPDATE` **فقط روی ستون‌های** `attempts`، `status`، `version` (CAS شمارنده/وضعیتِ چالش).
 *    ستون‌های ثابتِ چالش (`phone_key`، `code_mac`، سررسید…) را برنامه هرگز تغییر نمی‌دهد.
 *  - `identity_sessions`: `SELECT`، `INSERT` و `UPDATE` فقط روی `last_seen_at_ms` و `revoked_at_ms` (لمس و ابطال).
 *  - `identity_memberships`: فقط `SELECT`؛ عضویت را مدیریتِ مستأجر (نقشِ مدیر) می‌نویسد، نه برنامه.
 *  - `DELETE`/`TRUNCATE`/`REFERENCES`/`TRIGGER` هرگز و روی هیچ‌جدولی (نگهداشت با نقشِ جدا؛ حذفِ نشست‌ها = خروجِ همه، حذفِ چالش‌ها = بازنشانیِ سقفِ نرخ).
 * حقِ **ستونی** جدا از حقِ جدولی سنجیده می‌شود: `UPDATE (attempts)` نه `UPDATE` روی جدول است و نه با آن یکی.
 */

export const DEFAULT_IDENTITY_SCHEMA = "identity";
export const LEDGER_TABLE = "identity_migration_ledger";
export const USERS_TABLE = "identity_users";
export const CHALLENGES_TABLE = "identity_challenges";
export const SESSIONS_TABLE = "identity_sessions";
export const MEMBERSHIPS_TABLE = "identity_memberships";

export type TableName = typeof LEDGER_TABLE | typeof USERS_TABLE | typeof CHALLENGES_TABLE | typeof SESSIONS_TABLE | typeof MEMBERSHIPS_TABLE;
export type TablePrivilege = "SELECT" | "INSERT" | "UPDATE" | "DELETE" | "TRUNCATE" | "REFERENCES" | "TRIGGER";
/** حق‌هایی که ستونی هم می‌توانند داده شوند (PostgreSQL: SELECT، INSERT، UPDATE، REFERENCES). */
export type ColumnPrivilege = "SELECT" | "INSERT" | "UPDATE" | "REFERENCES";
export type SchemaPrivilege = "USAGE" | "CREATE";

/** همهٔ حق‌های جدولی که روی PostgreSQL ۱۴–۱۶ پرس‌وجو می‌شوند (`MAINTAIN` از ۱۷ است و عمداً بیرون است؛ README). */
export const TABLE_PRIVILEGES: readonly TablePrivilege[] = Object.freeze(["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"]);
export const COLUMN_PRIVILEGES: readonly ColumnPrivilege[] = Object.freeze(["SELECT", "INSERT", "UPDATE", "REFERENCES"]);
export const SCHEMA_PRIVILEGES: readonly SchemaPrivilege[] = Object.freeze(["USAGE", "CREATE"]);

export type TableContract = Readonly<{
  /** حق‌های **جدولی** (همهٔ ستون‌ها). */
  table: readonly TablePrivilege[];
  /** حق‌های **ستونی** افزون بر جدولی: حق → ستون‌ها. غیرِ ذکرشده = هیچ. */
  columns: Readonly<Partial<Record<ColumnPrivilege, readonly string[]>>>;
}>;

const make = (table: TablePrivilege[], columns: Partial<Record<ColumnPrivilege, string[]>> = {}): TableContract =>
  Object.freeze({
    table: Object.freeze(table),
    columns: Object.freeze(Object.fromEntries(Object.entries(columns).map(([k, v]) => [k, Object.freeze(v)]))) as TableContract["columns"],
  });

/** قراردادِ زمانِ اجرا: دقیقاً همین حق‌ها، نه کمتر و نه بیشتر. */
export const RUNTIME_CONTRACT = Object.freeze({
  schema: Object.freeze<readonly SchemaPrivilege[]>(["USAGE"]),
  tables: Object.freeze<Readonly<Record<TableName, TableContract>>>({
    [LEDGER_TABLE]: make(["SELECT"]),
    [USERS_TABLE]: make(["SELECT", "INSERT"]),
    [CHALLENGES_TABLE]: make(["SELECT", "INSERT"], { UPDATE: ["attempts", "status", "version"] }),
    [SESSIONS_TABLE]: make(["SELECT", "INSERT"], { UPDATE: ["last_seen_at_ms", "revoked_at_ms"] }),
    [MEMBERSHIPS_TABLE]: make(["SELECT"]),
  }),
});

export const CONTRACT_TABLES: readonly TableName[] = Object.freeze([LEDGER_TABLE, USERS_TABLE, CHALLENGES_TABLE, SESSIONS_TABLE, MEMBERSHIPS_TABLE]);

/** حقِ‌ستونیِ یک جدول به‌صورت فهرستِ `[حق، ستون‌ها]` به ترتیبِ ثابتِ `COLUMN_PRIVILEGES`. */
export function columnGrantsOf(table: TableName): readonly (readonly [ColumnPrivilege, readonly string[]])[] {
  const cols = RUNTIME_CONTRACT.tables[table].columns;
  const out: (readonly [ColumnPrivilege, readonly string[]])[] = [];
  for (const p of COLUMN_PRIVILEGES) {
    const list = cols[p];
    if (list !== undefined && list.length > 0) out.push([p, list]);
  }
  return out;
}

type Parsed<T> = Readonly<{ ok: true; value: T }> | Readonly<{ ok: false }>;

const SCHEMA_RE = /^[a-z][a-z0-9_]{0,39}$/;
const SCHEMA_RESERVED = new Set(["public", "information_schema"]);

/** همان فهرست‌سفیدِ `parseSchemaName` آداپتور (آزمونِ همارزیِ ۳۰۰۰ نام در tooling). */
export function parseSchema(value: unknown): Parsed<string> {
  if (typeof value !== "string" || !SCHEMA_RE.test(value) || SCHEMA_RESERVED.has(value) || value.startsWith("pg_")) return { ok: false };
  return { ok: true, value };
}

const ROLE_RE = /^[a-z][a-z0-9_]{0,62}$/;
/** نقش‌های رزروشده: pseudo-roleها و `postgres` (ابَرکاربرِ پیش‌فرض)؛ نام همیشه نقل‌قول می‌شود ولی این‌ها هرگز نقشِ زمانِ اجرا نیستند. */
const ROLE_RESERVED = new Set(["public", "postgres", "none", "user", "current_user", "current_role", "session_user"]);

/** نامِ نقش فقط حروفِ کوچکِ لاتین، رقم و `_` (حداکثر ۶۳ نویسه)، نه `pg_*` و نه رزروشده؛ پس نقل‌قول‌کردنِ `"…"` تزریق‌ناپذیر است. */
export function parseRole(value: unknown): Parsed<string> {
  if (typeof value !== "string" || !ROLE_RE.test(value) || ROLE_RESERVED.has(value) || value.startsWith("pg_")) return { ok: false };
  return { ok: true, value };
}
