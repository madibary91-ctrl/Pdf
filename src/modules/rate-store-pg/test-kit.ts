/**
 * کمک‌تست یکپارچگی با PostgreSQL واقعی برای ذخیرهٔ نرخ (فقط تست؛ از index صادر نمی‌شود). هر اجرا یک شِمای یک‌بارمصرف
 * (`rate_test_<تصادفی>`) می‌سازد (خودِ تست `CREATE SCHEMA` می‌زند، نه ماژول) و در پایان `DROP SCHEMA … CASCADE` می‌کند؛
 * به `public` یا شِمای واقعی `rate_limit` دست نمی‌زند. بدونِ `KB_TEST_DATABASE_URL`/`DATABASE_URL` تست‌ها رد می‌شوند
 * (دروازهٔ صفر-ردِ CI آن را قرمز می‌کند). استخر اتصالِ بیکار را زود پس می‌دهد (بودجهٔ اتصال، ADR-0024).
 */
import { randomBytes } from "node:crypto";
import { config } from "dotenv";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { describe } from "vitest";
import { createPgRateStore } from "./store";
import type { PgRateStore, RatePgDatabase, RatePgStoreOptions } from "./types";

config({ quiet: true });

export const TEST_DB_URL: string | undefined = process.env["KB_TEST_DATABASE_URL"] ?? process.env["DATABASE_URL"];
export const HAS_DB = typeof TEST_DB_URL === "string" && TEST_DB_URL !== "";
export const dbDescribe = HAS_DB ? describe : describe.skip;

export const TEST_POOL_IDLE_MS = 50;
export const newSchemaName = (): string => `rate_test_${randomBytes(5).toString("hex")}`;

/** ساعتِ دستیِ آزمون. */
export type TestClock = Readonly<{ now: () => number; set: (ms: number) => void; advance: (ms: number) => void }>;
export function makeClock(start = 1_000_000): TestClock {
  let t = start;
  return { now: () => t, set: (ms) => void (t = ms), advance: (ms) => void (t += ms) };
}

export type TestRateStore = Readonly<{
  store: PgRateStore;
  schema: string;
  clock: TestClock;
  db: RatePgDatabase;
  pool: Pool;
  /** SQL خام روی همین شِما برای دست‌کاریِ عمدیِ پایگاه. `{{s}}` ← نامِ نقل‌قول‌شدهٔ شِما. */
  raw(statement: string, params?: readonly unknown[]): Promise<readonly Record<string, unknown>[]>;
  /** نمونهٔ تازه روی همان شِما با استخرِ تازه (نمونهٔ دومِ سرور یا ریستارتِ فرایند). */
  reopen(options?: Partial<RatePgStoreOptions>): Promise<Readonly<{ store: PgRateStore; close(): Promise<void> }>>;
  dispose(): Promise<void>;
}>;

export async function openPgRateStore(
  opts: Readonly<{ poolSize?: number; schema?: string; migrate?: boolean; create?: boolean; clock?: TestClock; store?: Partial<RatePgStoreOptions> }> = {},
): Promise<TestRateStore> {
  if (!HAS_DB) throw new Error("پایگاه آزمون تنظیم نشده است (KB_TEST_DATABASE_URL یا DATABASE_URL).");
  const schema = opts.schema ?? newSchemaName();
  const clock = opts.clock ?? makeClock();
  const pools: Pool[] = [];
  const open = (storeOptions: Partial<RatePgStoreOptions> = opts.store ?? {}): { pool: Pool; db: RatePgDatabase; store: PgRateStore } => {
    const pool = new Pool({ connectionString: TEST_DB_URL, max: opts.poolSize ?? 10, idleTimeoutMillis: TEST_POOL_IDLE_MS });
    pools.push(pool);
    const db = drizzle(pool);
    const made = createPgRateStore(db, { clock, ...storeOptions, schema });
    if (!made.ok) throw new Error(`createPgRateStore failed: ${made.error.code}`);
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
    clock,
    db: first.db,
    pool: first.pool,
    raw: async (statement, params = []) => (await first.pool.query(statement.split("{{s}}").join(`"${schema}"`), [...params])).rows as Record<string, unknown>[],
    reopen: async (options) => {
      const o = open(options);
      return { store: o.store, close: () => end(o.pool) };
    },
    dispose: async () => {
      try {
        await first.pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally {
        for (const p of pools) await end(p);
      }
    },
  };
}
