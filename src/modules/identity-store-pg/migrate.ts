/**
 * اجرای مهاجرت‌ها، وضعیت و نگهبانِ آمادگی (داخلی). ضمانت‌ها مثل tool-policy-store-pg/settlement:
 *  - همه‌چیز در **یک تراکنش** و زیر قفلِ مشورتیِ ماژولی؛ اجرای هم‌زمانِ دو فرایند امن است. خطا ⇒ هیچ تغییری نمی‌ماند.
 *  - checksumِ مهاجرت‌های اعمال‌شده با کد سنجیده می‌شود؛ پایگاهِ «از آینده» و «حفره» رد می‌شود.
 *  - **شِما ساخته نمی‌شود**: نبودنِ شِما `NOT_MIGRATED` است، نه `CREATE SCHEMA`.
 *  - پس از اعمال، همان تراکنش وجود/اعتبار/فعال‌بودنِ همهٔ قیدها و تریگرها را دوباره می‌خواند؛ ناهمخوان ⇒ برگشتِ کامل.
 */
import { sql, type SQL } from "drizzle-orm";
import { pgError, toPgError } from "./errors";
import { EXPECTED_CONSTRAINTS, EXPECTED_TRIGGERS, MIGRATIONS, migrationChecksum, renderStatement, type Migration } from "./migrations";
import { LEDGER_TABLE, tableRef } from "./naming";
import type { IdentityPgDatabase, IdentityPgExecutor, IdentityPgMigrationReport, IdentityPgResult, IdentityPgStatus } from "./types";

export type LedgerRow = Readonly<{ name: string; checksum: string }>;
type Reconciled = Readonly<{ applied: readonly string[]; pending: readonly string[] }>;

async function readLedger(ex: IdentityPgExecutor, schema: string): Promise<readonly LedgerRow[]> {
  const res = await ex.execute(sql`SELECT name, checksum FROM ${tableRef(schema, LEDGER_TABLE)} ORDER BY name`);
  return res.rows.map((r) => {
    const name = r["name"];
    const checksum = r["checksum"];
    if (typeof name !== "string" || typeof checksum !== "string") throw pgError("MIGRATION_TAMPERED");
    return { name, checksum };
  });
}

/** دفتر را با فهرستِ کد مقایسه می‌کند؛ پرتاب: ناشناخته (پایگاهِ جدیدتر)، checksum ناهمخوان، یا حفره. */
export function reconcile(ledger: readonly LedgerRow[], migrations: readonly Migration[] = MIGRATIONS): Reconciled {
  const known = new Map(migrations.map((m) => [m.name, m]));
  for (const row of ledger) if (!known.has(row.name)) throw pgError("MIGRATION_UNKNOWN");
  const byName = new Map(ledger.map((r) => [r.name, r.checksum]));
  const applied: string[] = [];
  const pending: string[] = [];
  for (const m of migrations) {
    const stored = byName.get(m.name);
    if (stored === undefined) {
      pending.push(m.name);
      continue;
    }
    if (pending.length > 0 || stored !== migrationChecksum(m)) throw pgError("MIGRATION_TAMPERED");
    applied.push(m.name);
  }
  return { applied, pending };
}

async function present(ex: IdentityPgExecutor, query: SQL): Promise<boolean> {
  const found = await ex.execute(query);
  const rows: unknown = (found as { rows?: unknown } | undefined)?.rows;
  if (!Array.isArray(rows)) throw pgError("CORRUPT_DATA");
  return rows.length > 0;
}

const schemaExists = (ex: IdentityPgExecutor, schema: string): Promise<boolean> =>
  present(ex, sql`SELECT 1 AS present FROM pg_catalog.pg_namespace WHERE nspname = ${schema}`);
const ledgerExists = (ex: IdentityPgExecutor, schema: string): Promise<boolean> =>
  present(ex, sql`SELECT 1 AS present WHERE to_regclass(${`${JSON.stringify(schema)}.${LEDGER_TABLE}`}) IS NOT NULL`);

const nameList = (names: readonly string[]): SQL => sql.join(names.map((n) => sql`${n}`), sql`, `);

/** مشکل‌های ثابتِ بی‌داده: قید/تریگرِ نبود، نامعتبر یا غیرفعال. */
export async function guardProblems(ex: IdentityPgExecutor, schema: string): Promise<readonly string[]> {
  const problems: string[] = [];
  const cons = await ex.execute(sql`SELECT c.conname AS name, c.convalidated AS ok
    FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_namespace n ON n.oid = c.connamespace
    WHERE n.nspname = ${schema} AND c.conname IN (${nameList(EXPECTED_CONSTRAINTS)})`);
  const consByName = new Map(cons.rows.map((r) => [String(r["name"]), r["ok"] === true]));
  for (const name of EXPECTED_CONSTRAINTS) {
    const ok = consByName.get(name);
    if (ok === undefined) problems.push(`قید ${name} نیست.`);
    else if (!ok) problems.push(`قید ${name} اعتبارسنجی نشده است.`);
  }
  const trg = await ex.execute(sql`SELECT t.tgname AS name, t.tgenabled AS enabled
    FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class k ON k.oid = t.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid = k.relnamespace
    WHERE n.nspname = ${schema} AND NOT t.tgisinternal AND t.tgname IN (${nameList(EXPECTED_TRIGGERS)})`);
  const trgByName = new Map(trg.rows.map((r) => [String(r["name"]), String(r["enabled"])]));
  for (const name of EXPECTED_TRIGGERS) {
    const enabled = trgByName.get(name);
    if (enabled === undefined) problems.push(`تریگر ${name} نیست.`);
    else if (enabled !== "O") problems.push(`تریگر ${name} فعال نیست.`);
  }
  return problems;
}

/**
 * نگهبانِ آمادگی (هر تراکنش تا یک‌بار موفق شود): شِما، دفتر، checksum، نبودِ مهاجرتِ معلق، قیدها و تریگرها.
 * پرتاب: NOT_MIGRATED | MIGRATION_TAMPERED | MIGRATION_UNKNOWN | UNSAFE_SESSION.
 */
export async function assertReady(ex: IdentityPgExecutor, schema: string): Promise<void> {
  if (!(await schemaExists(ex, schema)) || !(await ledgerExists(ex, schema))) throw pgError("NOT_MIGRATED");
  const status = reconcile(await readLedger(ex, schema));
  if (status.pending.length > 0) throw pgError("NOT_MIGRATED");
  if ((await guardProblems(ex, schema)).length > 0) throw pgError("UNSAFE_SESSION");
}

export async function migrate(db: IdentityPgDatabase, schema: string): Promise<IdentityPgResult<IdentityPgMigrationReport>> {
  try {
    const report = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`identity-store:migrate:${schema}`}, 0))`);
      if (!(await schemaExists(tx, schema))) throw pgError("NOT_MIGRATED");
      await tx.execute(sql`CREATE TABLE IF NOT EXISTS ${tableRef(schema, LEDGER_TABLE)} (
        name text NOT NULL,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT identity_migration_ledger_pk PRIMARY KEY (name)
      )`);
      const status = reconcile(await readLedger(tx, schema));
      for (const m of MIGRATIONS.filter((x) => status.pending.includes(x.name))) {
        for (const statement of m.statements) await tx.execute(sql.raw(renderStatement(statement, schema)));
        await tx.execute(sql`INSERT INTO ${tableRef(schema, LEDGER_TABLE)} (name, checksum) VALUES (${m.name}, ${migrationChecksum(m)})`);
      }
      // راستی‌آزماییِ پس از اعمال در همان تراکنش: ناهمخوان ⇒ همه‌چیز برمی‌گردد.
      await assertReady(tx, schema);
      return Object.freeze({ applied: Object.freeze([...status.pending]), alreadyApplied: Object.freeze([...status.applied]) });
    });
    return { ok: true, value: report };
  } catch (e) {
    return { ok: false, error: toPgError(e).error };
  }
}

export async function status(
  db: IdentityPgDatabase,
  schema: string,
  applyTimeouts: (tx: IdentityPgExecutor) => PromiseLike<unknown>,
): Promise<IdentityPgResult<IdentityPgStatus>> {
  try {
    const value = await db.transaction(
      async (tx): Promise<IdentityPgStatus> => {
        await applyTimeouts(tx);
        if (!(await schemaExists(tx, schema))) return Object.freeze({ schemaExists: false, applied: [], pending: MIGRATIONS.map((m) => m.name), problems: ["شِما نیست."], ready: false });
        if (!(await ledgerExists(tx, schema))) return Object.freeze({ schemaExists: true, applied: [], pending: MIGRATIONS.map((m) => m.name), problems: ["دفتر مهاجرت‌ها نیست."], ready: false });
        const rec = reconcile(await readLedger(tx, schema));
        const problems = rec.pending.length > 0 ? ["مهاجرتِ معلق دارد."] : await guardProblems(tx, schema);
        return Object.freeze({ schemaExists: true, applied: Object.freeze([...rec.applied]), pending: Object.freeze([...rec.pending]), problems: Object.freeze([...problems]), ready: problems.length === 0 });
      },
      { accessMode: "read only" },
    );
    return { ok: true, value };
  } catch (e) {
    return { ok: false, error: toPgError(e).error };
  }
}
