/**
 * طرحِ حقوق و سنجشِ حقوقِ مؤثر (خالص، داخلی؛ ADR-0103).
 *
 * `planStatements` دستورهای **همگراکننده** می‌سازد: ابتدا همهٔ حقِ نقش بر شِما، همهٔ جدول‌ها و دنباله‌های شِما گرفته می‌شود (`REVOKE ALL`)، سپس دقیقاً
 * قراردادِ زمانِ اجرا داده می‌شود. پس اجرای دوباره idempotent است و حقِ زیادیِ باقی‌مانده از اجراهای قبلی/دست‌کاری را هم پاک می‌کند.
 * تنها شناسه‌های اعتبارسنجی‌شده (`[a-z0-9_]`) با نقل‌قول در SQL می‌نشینند؛ هیچ مقدارِ محیطی در دستور نیست.
 *
 * سنجش روی **حقوقِ مؤثر** است (`has_*_privilege` شاملِ PUBLIC، عضویت و مالکیت)، نه روی ACLِ خام: حقی که از PUBLIC یا نقشِ دیگر می‌رسد هم دیده می‌شود.
 * ورودیِ `assess*` پاسخِ ناشناختهٔ پورت است و شکلش سخت‌گیرانه سنجیده می‌شود؛ بدشکل ⇒ `null` (فراخواننده `INTERNAL` می‌دهد، هرگز «خوب» نمی‌شود).
 */
import { COLUMN_PRIVILEGES, CONTRACT_TABLES, RUNTIME_CONTRACT, SCHEMA_PRIVILEGES, TABLE_PRIVILEGES, columnGrantsOf } from "./contract";

const q = (name: string): string => `"${name}"`;

/** سقفِ سمتِ سرورِ اعمال = نیمِ مهلتِ کل (کف ۵۰۰ms): انتظارِ قفل معمولاً **پیش از** مهلتِ کلاینت در سرور برمی‌گردد و بک‌اندِ زامبیِ بعد از مهلت نمی‌ماند. */
export const serverTimeoutMs = (timeoutMs: number): number => Math.max(500, Math.floor(timeoutMs / 2));

export function planStatements(schema: string, role: string, timeoutMs: number): readonly string[] {
  const s = q(schema);
  const t = serverTimeoutMs(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : 60_000);
  const r = q(role);
  const tables = CONTRACT_TABLES.map((t) => `${s}.${q(t)}`);
  const out: string[] = [
    `SET LOCAL lock_timeout = ${t}`,
    `SET LOCAL statement_timeout = ${t}`,
    // یک اجراکنندهٔ هم‌زمان: GRANT/REVOKEِ هم‌زمان روی یک شیء «tuple concurrently updated» می‌دهد.
    `SELECT pg_advisory_xact_lock(hashtextextended('rate-store-grants:apply:${schema}', 0))`,
    `REVOKE ALL ON SCHEMA ${s} FROM ${r}`,
    `REVOKE ALL ON ALL TABLES IN SCHEMA ${s} FROM ${r}`,
    `REVOKE ALL ON ALL SEQUENCES IN SCHEMA ${s} FROM ${r}`,
    `GRANT ${RUNTIME_CONTRACT.schema.join(", ")} ON SCHEMA ${s} TO ${r}`,
  ];
  for (const [i, t] of CONTRACT_TABLES.entries()) {
    const ref = tables[i] as string;
    out.push(`GRANT ${RUNTIME_CONTRACT.tables[t].table.join(", ")} ON TABLE ${ref} TO ${r}`);
    // حقِ ستونی (مثلاً UPDATE فقط روی ستون‌های CAS): جدا از حقِ جدولی و با نامِ ستونِ نقل‌قول‌شده؛ نامِ ستون‌ها ثابتِ قرارداد است، نه ورودی.
    for (const [p, cols] of columnGrantsOf(t)) out.push(`GRANT ${p} (${cols.map(q).join(", ")}) ON TABLE ${ref} TO ${r}`);
  }
  return Object.freeze(out);
}

/** پرس‌وجوی ۱: امتیازهای نقش‌محور. صفر ردیف = نقش نیست. (پیش از پرس‌وجوهای دیگر، چون `has_*_privilege` برای نقشِ ناموجود می‌پرتابد.) */
export const ROLE_SQL = `SELECT r.rolsuper AS super, r.rolcreaterole AS createrole, r.rolcreatedb AS createdb, r.rolbypassrls AS bypassrls, r.rolreplication AS replication
FROM pg_catalog.pg_roles r WHERE r.rolname = $1::name`;

/** پرس‌وجوی ۲ (`$1` نقش، `$2` شِما): حقوقِ مؤثرِ شِما + «مالک/عضوِ مالک». صفر ردیف = شِما نیست. */
export const SCHEMA_SQL = `SELECT p.priv AS privilege, pg_catalog.has_schema_privilege($1::name, n.oid, p.priv) AS granted, pg_catalog.pg_has_role($1::name, n.nspowner, 'USAGE') AS owner
FROM pg_catalog.pg_namespace n CROSS JOIN unnest(ARRAY['USAGE','CREATE']::text[]) AS p(priv)
WHERE n.nspname = $2::name ORDER BY p.priv`;

/**
 * پرس‌وجوی ۳ (`$1` نقش، `$2` شِما): حقوقِ مؤثر روی **همهٔ** رابطه‌های شِما (جدول، نما، دنباله…)، نه فقط جدول‌های شناخته‌شده.
 * دنباله‌ها: حقِ `USAGE` (که `nextval/currval` می‌دهد و در `has_table_privilege` نمی‌گنجد) به ردیفِ `SELECT`ِ دنباله تا می‌شود؛ شِمای ذخیرهٔ نرخ امروز دنباله ندارد، ولی اگر مهاجرتِ آینده (مثلاً ستونِ هویتی) یکی بسازد، برنامه به هیچ حقی رویش نیاز ندارد (آزمونِ PostgreSQLِ واقعی)، پس هر حقی روی آن «دسترسیِ غیرمنتظره» است.
 */
export const RELATIONS_SQL = `SELECT c.relname::text AS relation, c.relkind::text AS kind, p.priv AS privilege,
  CASE WHEN c.relkind = 'S' AND p.priv = 'SELECT'
    THEN pg_catalog.has_table_privilege($1::name, c.oid, p.priv) OR pg_catalog.has_sequence_privilege($1::name, c.oid, 'USAGE')
    ELSE pg_catalog.has_table_privilege($1::name, c.oid, p.priv) END AS granted,
  pg_catalog.pg_has_role($1::name, c.relowner, 'USAGE') AS owner
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']::text[]) AS p(priv)
WHERE n.nspname = $2::name AND c.relkind IN ('r','p','v','m','f','S')
ORDER BY c.relname, p.priv`;

/**
 * پرس‌وجوی ۴ (`$1` نقش، `$2` شِما): حقوقِ **مؤثرِ ستونی** برای هر ستونِ هر رابطهٔ شِما (`has_column_privilege` شاملِ حقِ جدولی، PUBLIC، عضویت و مالکیت).
 * برای دنباله‌ها (`S`) ستون نمی‌پرسد. ستونِ حذف‌شده (`attisdropped`) و ستون‌های سیستمی (`attnum <= 0`) نمی‌آیند.
 */
export const COLUMNS_SQL = `SELECT c.relname::text AS relation, a.attname::text AS "column", p.priv AS privilege,
  pg_catalog.has_column_privilege($1::name, c.oid, a.attnum, p.priv) AS granted
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']::text[]) AS p(priv)
WHERE n.nspname = $2::name AND c.relkind IN ('r','p','v','m','f')
ORDER BY c.relname, a.attnum, p.priv`;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** `{ rows: [...] }` ← پاسخِ ناشناختهٔ پورت؛ شکلِ دیگر ⇒ `null`. */
export function rowsOf(resp: unknown): readonly unknown[] | null {
  if (!isObj(resp)) return null;
  const rows = resp["rows"];
  return Array.isArray(rows) ? rows : null;
}

/** یافته‌های نقش‌محور؛ `[]` = نقشِ امن. `null` = پاسخِ بدشکل. */
export function assessRole(resp: unknown): readonly string[] | null {
  const rows = rowsOf(resp);
  if (rows === null || rows.length > 1) return null;
  if (rows.length === 0) return ["role_missing"];
  const row = rows[0];
  if (!isObj(row)) return null;
  const flags: readonly (readonly [string, string])[] = [
    ["super", "role_superuser"],
    ["createrole", "role_createrole"],
    ["createdb", "role_createdb"],
    ["bypassrls", "role_bypassrls"],
    ["replication", "role_replication"],
  ];
  const out: string[] = [];
  for (const [key, finding] of flags) {
    const v = row[key];
    if (typeof v !== "boolean") return null;
    if (v) out.push(finding);
  }
  return out;
}

export type ObjectAssessment = Readonly<{
  /** شِما/جدول/ستونِ ناموجود (مهاجرت اجرا نشده یا قدیمی است). */
  pending: readonly string[];
  /** مالک/عضوِ مالک (با GRANT درست‌شدنی نیست). */
  owner: readonly string[];
  /** کم/زیاد نسبت به قرارداد. */
  drift: readonly string[];
}>;

const SCHEMA_ONLY_PENDING: ObjectAssessment = Object.freeze({ pending: Object.freeze(["schema_missing"]), owner: Object.freeze([]), drift: Object.freeze([]) });

type Fact = { granted: boolean };
type RelFact = { owner: boolean; kind: string; privs: Map<string, Fact> };
function factsOf(rows: readonly unknown[], valid: ReadonlySet<string>, keyOf: (row: Record<string, unknown>) => string | null): Map<string, RelFact> | null {
  const out = new Map<string, RelFact>();
  for (const row of rows) {
    if (!isObj(row)) return null;
    const key = keyOf(row);
    const priv = row["privilege"];
    const granted = row["granted"];
    const owner = row["owner"];
    if (key === null || typeof priv !== "string" || !valid.has(priv) || typeof granted !== "boolean" || typeof owner !== "boolean") return null;
    const kind = typeof row["kind"] === "string" ? (row["kind"] as string) : "";
    let entry = out.get(key);
    if (entry === undefined) {
      entry = { owner, kind, privs: new Map() };
      out.set(key, entry);
    }
    if (entry.owner !== owner || entry.kind !== kind || entry.privs.has(priv)) return null; // ردیفِ ناسازگار/تکراری
    entry.privs.set(priv, { granted });
  }
  return out;
}

/** رابطه → ستون → حق → مؤثر؛ ترتیبِ درج (attnum) حفظ می‌شود. هر ستون باید دقیقاً چهار حقِ ستونی داشته باشد. */
function columnFactsOf(rows: readonly unknown[], relations: ReadonlyMap<string, RelFact>): Map<string, Map<string, Map<string, boolean>>> | null {
  const valid = new Set<string>(COLUMN_PRIVILEGES);
  const out = new Map<string, Map<string, Map<string, boolean>>>();
  for (const row of rows) {
    if (!isObj(row)) return null;
    const relation = row["relation"];
    const column = row["column"];
    const priv = row["privilege"];
    const granted = row["granted"];
    if (typeof relation !== "string" || relation === "" || typeof column !== "string" || column === "" || typeof priv !== "string" || !valid.has(priv) || typeof granted !== "boolean") return null;
    // ستون برای رابطه‌ای که پرس‌وجوی ۳ ندیده (مسابقه با DDL میانِ دو خواندن) ⇒ بدشکل/ناسازگار؛ بسته می‌شکند و تکرار امن است.
    if (!relations.has(relation)) return null;
    let byColumn = out.get(relation);
    if (byColumn === undefined) {
      byColumn = new Map();
      out.set(relation, byColumn);
    }
    let privs = byColumn.get(column);
    if (privs === undefined) {
      privs = new Map();
      byColumn.set(column, privs);
    }
    if (privs.has(priv)) return null;
    privs.set(priv, granted);
  }
  for (const byColumn of out.values()) for (const privs of byColumn.values()) if (privs.size !== COLUMN_PRIVILEGES.length) return null;
  return out;
}

/** نامِ ستون در گزارش فقط اگر شکلِ شناسهٔ ساده دارد؛ وگرنه `?` (واژگانِ یافته‌ها بسته می‌ماند). */
const colLabel = (name: string): string => (/^[a-z_][a-z0-9_]{0,62}$/.test(name) ? name : "?");

/** سنجشِ شِما (پرس‌وجوی ۲)، رابطه‌ها (۳) و ستون‌ها (۴) در برابرِ قرارداد. `null` = بدشکل. */
export function assessObjects(schemaResp: unknown, relationsResp: unknown, columnsResp: unknown): ObjectAssessment | null {
  const schemaRows = rowsOf(schemaResp);
  const relRows = rowsOf(relationsResp);
  const colRows = rowsOf(columnsResp);
  if (schemaRows === null || relRows === null || colRows === null) return null;
  if (schemaRows.length === 0) return relRows.length === 0 && colRows.length === 0 ? SCHEMA_ONLY_PENDING : null; // شِمای ناموجود با رابطه‌ی موجود ناممکن است

  const schemaFacts = factsOf(schemaRows, new Set<string>(SCHEMA_PRIVILEGES), () => "schema");
  const relFacts = factsOf(relRows, new Set<string>(TABLE_PRIVILEGES), (row) => (typeof row["relation"] === "string" && row["relation"] !== "" ? (row["relation"] as string) : null));
  if (schemaFacts === null || relFacts === null) return null;
  const sc = schemaFacts.get("schema");
  if (sc === undefined || sc.privs.size !== SCHEMA_PRIVILEGES.length) return null;
  for (const e of relFacts.values()) if (e.privs.size !== TABLE_PRIVILEGES.length) return null;
  const colFacts = columnFactsOf(colRows, relFacts);
  if (colFacts === null) return null;

  const pending: string[] = [];
  const owner: string[] = [];
  const drift: string[] = [];
  if (sc.owner) owner.push("owner:schema");
  for (const p of SCHEMA_PRIVILEGES) {
    const want = RUNTIME_CONTRACT.schema.includes(p);
    const have = (sc.privs.get(p) as Fact).granted;
    if (want && !have) drift.push(`missing:schema:${p}`);
    if (!want && have) drift.push(`excess:schema:${p}`);
  }

  for (const t of CONTRACT_TABLES) {
    const e = relFacts.get(t);
    if (e === undefined || e.kind !== "r") {
      pending.push(`relation_missing:${t}`);
      continue;
    }
    const cols = colFacts.get(t) ?? new Map<string, Map<string, boolean>>();
    const contract = RUNTIME_CONTRACT.tables[t];
    // ستونِ مورد نیازِ قرارداد که در جدول نیست ⇒ مهاجرت قدیمی/بدشکل است؛ GRANT رویش می‌شکند، پس «معلق» و بی‌نوشتن.
    let missingColumn = false;
    for (const [, list] of columnGrantsOf(t)) {
      for (const c of list) {
        if (!cols.has(c)) {
          pending.push(`column_missing:${t}.${c}`);
          missingColumn = true;
        }
      }
    }
    if (missingColumn) continue;
    if (e.owner) owner.push(`owner:${t}`);
    for (const p of TABLE_PRIVILEGES) {
      const wantTable = (contract.table as readonly string[]).includes(p);
      const haveTable = (e.privs.get(p) as Fact).granted;
      if (wantTable && !haveTable) {
        drift.push(`missing:${t}:${p}`);
        continue;
      }
      if (!wantTable && haveTable) {
        drift.push(`excess:${t}:${p}`);
        continue;
      }
      if (wantTable || !(COLUMN_PRIVILEGES as readonly string[]).includes(p)) continue; // حقِ جدولیِ برقرار همهٔ ستون‌ها را پوشانده؛ حقوقِ غیرستونی ستون ندارند
      // حقِ جدولی نیست و نباید باشد: ستون‌به‌ستون با قرارداد می‌سنجیم (UPDATE فقط روی ستون‌های فهرست).
      const allowed = (contract.columns[p as keyof typeof contract.columns] ?? []) as readonly string[];
      for (const [name, privs] of cols) {
        const want = allowed.includes(name);
        const have = privs.get(p) as boolean;
        if (want && !have) drift.push(`missing:${t}.${colLabel(name)}:${p}`);
        if (!want && have) drift.push(`excess:${t}.${colLabel(name)}:${p}`);
      }
    }
  }

  const known = new Set<string>(CONTRACT_TABLES);
  for (const [name, e] of relFacts) {
    if (known.has(name)) continue;
    const anyColumn = [...(colFacts.get(name) ?? new Map<string, Map<string, boolean>>()).values()].some((privs) => [...privs.values()].some(Boolean));
    if (e.owner || anyColumn || [...e.privs.values()].some((f) => f.granted)) {
      drift.push("unexpected_relation_access");
      break;
    }
  }
  return Object.freeze({ pending: Object.freeze(pending), owner: Object.freeze(owner), drift: Object.freeze(drift) });
}
