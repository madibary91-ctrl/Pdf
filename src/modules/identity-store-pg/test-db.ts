/**
 * کمک‌تست یکپارچگی با PostgreSQL واقعی برای آداپتور هویت (فقط تست؛ از index صادر نمی‌شود). هر اجرا یک شِمای یک‌بارمصرف
 * (`identity_test_<تصادفی>`) می‌سازد (خودِ تست `CREATE SCHEMA` می‌زند، نه ماژول) و در پایان `DROP SCHEMA … CASCADE` می‌کند؛
 * به `public` یا شِمای واقعی `identity` دست نمی‌زند. بدونِ `KB_TEST_DATABASE_URL`/`DATABASE_URL` تست‌ها رد می‌شوند
 * (دروازهٔ صفر-ردِ CI آن را قرمز می‌کند). بودجهٔ اتصال (ADR-0024): استخر اتصالِ بیکار را زود پس می‌دهد.
 */
import { randomBytes } from "node:crypto";
import { config } from "dotenv";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { describe } from "vitest";
import { createPgIdentityStore } from "./store";
import type { IdentityPgDatabase, IdentityPgStoreOptions, PgIdentityStore } from "./types";

config({ quiet: true });

export const TEST_DB_URL: string | undefined = process.env["KB_TEST_DATABASE_URL"] ?? process.env["DATABASE_URL"];
export const HAS_DB = typeof TEST_DB_URL === "string" && TEST_DB_URL !== "";
export const dbDescribe = HAS_DB ? describe : describe.skip;

export const TEST_POOL_IDLE_MS = 50;
export const newSchemaName = (): string => `identity_test_${randomBytes(5).toString("hex")}`;

export type TestIdentityStore = Readonly<{
  store: PgIdentityStore;
  schema: string;
  db: IdentityPgDatabase;
  pool: Pool;
  /** SQL خام روی همین شِما برای دست‌کاریِ عمدیِ پایگاه (آزمونِ قیدها، تریگرها و خرابی). `{{s}}` ← نامِ نقل‌قول‌شدهٔ شِما. */
  raw(statement: string, params?: readonly unknown[]): Promise<readonly Record<string, unknown>[]>;
  /** نمونهٔ تازه روی همان شِما با استخرِ تازه (ریستارتِ فرایند). */
  reopen(options?: IdentityPgStoreOptions): Promise<Readonly<{ store: PgIdentityStore; close(): Promise<void> }>>;
  dispose(): Promise<void>;
}>;

export async function openPgIdentityStore(
  opts: Readonly<{ poolSize?: number; schema?: string; migrate?: boolean; create?: boolean; store?: IdentityPgStoreOptions }> = {},
): Promise<TestIdentityStore> {
  if (!HAS_DB) throw new Error("پایگاه آزمون تنظیم نشده است (KB_TEST_DATABASE_URL یا DATABASE_URL).");
  const schema = opts.schema ?? newSchemaName();
  const pools: Pool[] = [];
  const open = (storeOptions: IdentityPgStoreOptions = opts.store ?? {}): { pool: Pool; db: IdentityPgDatabase; store: PgIdentityStore } => {
    const pool = new Pool({ connectionString: TEST_DB_URL, max: opts.poolSize ?? 10, idleTimeoutMillis: TEST_POOL_IDLE_MS });
    pools.push(pool);
    const db = drizzle(pool);
    const made = createPgIdentityStore(db, { ...storeOptions, schema });
    if (!made.ok) throw new Error(`createPgIdentityStore failed: ${made.error.code}`);
    return { pool, db, store: made.value };
  };
  const first = open();
  if (opts.create !== false) await first.db.execute(sql`CREATE SCHEMA ${sql.identifier(schema)}`);
  if (opts.migrate !== false) {
    const m = await first.store.migrate();
    if (!m.ok) throw new Error(`migrate failed: ${m.error.code}`);
  }
  const ended = new Set<Pool>();
  const end = async (p: Pool): Promise<void> => {
    if (ended.has(p)) return;
    ended.add(p);
    await p.end();
  };
  return {
    store: first.store,
    schema,
    db: first.db,
    pool: first.pool,
    raw: async (statement, params = []) => (await first.pool.query(statement.split("{{s}}").join(`"${schema}"`), [...params])).rows as Record<string, unknown>[],
    reopen: async (options) => {
      const again = open(options ?? opts.store ?? {});
      return { store: again.store, close: () => end(again.pool) };
    },
    dispose: async () => {
      if (!schema.startsWith("identity_test_")) throw new Error("امتناع از حذف شِمایی که آزمونی نیست.");
      await first.pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      for (const p of pools) await end(p);
    },
  };
}
