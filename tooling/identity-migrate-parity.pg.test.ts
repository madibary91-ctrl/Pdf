/**
 * همارزیِ identity-migrate با identity-store-pg روی PostgreSQL واقعی (ADR-0094؛ در tooling چون به هر دو ماژول فقط از رابطِ عمومی وابسته است):
 *  ۱. شِمایی که CLI می‌سازد با شِمایی که `store.migrate()` مستقیم می‌سازد در کاتالوگ **یکسان** است (ستون‌ها، قیدها، شاخص‌ها، تریگرها، بدنهٔ توابع، دفتر)؛
 *     یعنی CLI هیچ DDLِ جداگانه‌ای نمی‌نویسد و `CREATE SCHEMA` تنها چیزِ اضافهٔ اوست.
 *  ۲. نقشِ برنامه با بلوکِ `GRANT`ِ README (کمترین حقوق) `status` را آماده می‌بیند (خروج ۰) و `up` روی پایگاهِ آماده هیچ نمی‌نویسد (خروج ۰ بی‌DDL)؛
 *     پایگاهِ مهاجرت‌شده با CLI را آداپتورِ برنامه (همان نقش) می‌پذیرد: نگهبانِ آمادگی می‌گذرد و کاربر درج/خوانده می‌شود.
 *  ۳. نقشِ برنامه روی پایگاهِ معلق نمی‌تواند مهاجرت کند (DDL ندارد) ⇒ ۸/۶ و هیچ تغییری، بی‌نشتِ رمز/نام/میزبان.
 * شِماهای یک‌بارمصرفِ `idx_<تصادفی>`؛ بودجهٔ اتصال (ADR-0024): هر استخر زود بیکار را پس می‌دهد و بسته می‌شود.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "dotenv";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterEach, describe, expect, it } from "vitest";
import { runIdentityMigrate } from "@/modules/identity-migrate";
import type { MigrateReport } from "@/modules/identity-migrate";
import { createPgIdentityStore } from "@/modules/identity-store-pg";

config({ quiet: true });
const DB_URL: string | undefined = process.env["KB_TEST_DATABASE_URL"] ?? process.env["DATABASE_URL"];
const dbDescribe = typeof DB_URL === "string" && DB_URL !== "" ? describe : describe.skip;
const IDLE_MS = 50;
const ROOT = join(__dirname, "..");
const README = readFileSync(join(ROOT, "src", "modules", "identity-store-pg", "README.md"), "utf8");
const GRANTS = /```sql\n([\s\S]*?)```/.exec(README)?.[1] as string;
const realTimer = { after: (fn: () => void, ms: number): unknown => setTimeout(fn, ms), cancel: (h: unknown): void => clearTimeout(h as NodeJS.Timeout) };
const createSchema = (db: unknown, schema: string): unknown => (db as { execute(q: ReturnType<typeof sql>): PromiseLike<unknown> }).execute(sql`CREATE SCHEMA IF NOT EXISTS ${sql.identifier(schema)}`);

/** تصویرِ کاتالوگ با حذفِ نامِ شِما (تا دو شِمای متفاوت قابلِ مقایسه شوند). */
async function catalog(admin: Pool, schema: string): Promise<Record<string, unknown[]>> {
  const strip = (v: unknown): unknown => (typeof v === "string" ? v.split(schema).join("<S>") : v);
  const q = async (text: string): Promise<unknown[]> => (await admin.query(text, text.includes("$1") ? [schema] : [])).rows.map((r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, strip(v)])));
  return {
    columns: await q(`SELECT table_name, column_name, data_type, is_nullable, column_default, is_identity FROM information_schema.columns WHERE table_schema = $1 ORDER BY table_name, ordinal_position`),
    constraints: await q(`SELECT c.conrelid::regclass::text AS tbl, c.conname, pg_get_constraintdef(c.oid) AS def, c.convalidated FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = $1 ORDER BY 1, 2`),
    indexes: await q(`SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = $1 ORDER BY 1, 2`),
    triggers: await q(`SELECT t.tgrelid::regclass::text AS tbl, t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) AS def FROM pg_trigger t JOIN pg_class k ON k.oid = t.tgrelid JOIN pg_namespace n ON n.oid = k.relnamespace WHERE n.nspname = $1 AND NOT t.tgisinternal ORDER BY 1, 2`),
    functions: await q(`SELECT p.proname, pg_get_functiondef(p.oid) AS def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = $1 ORDER BY 1`),
    ledger: await q(`SELECT name, checksum FROM "${schema}".identity_migration_ledger ORDER BY name`),
  };
}

dbDescribe("tooling · identity-migrate ≡ identity-store-pg (PostgreSQL)", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length > 0) await (cleanups.pop() as () => Promise<void>)();
  });

  function rig() {
    const admin = new Pool({ connectionString: DB_URL, max: 2, idleTimeoutMillis: IDLE_MS });
    admin.on("error", () => undefined);
    const schemas: string[] = [];
    const roles: string[] = [];
    cleanups.push(async () => {
      try {
        for (const s of schemas) await admin.query(`DROP SCHEMA IF EXISTS "${s}" CASCADE`);
        for (const r of roles) {
          await admin.query(`DROP OWNED BY "${r}"`);
          await admin.query(`DROP ROLE IF EXISTS "${r}"`);
        }
      } finally {
        await admin.end();
      }
    });
    const newSchema = (): string => {
      const s = `idx_${randomBytes(5).toString("hex")}`;
      schemas.push(s);
      return s;
    };
    async function cli(url: string, schema: string, argv: string[]): Promise<{ exitCode: number; report: MigrateReport; lines: string[] }> {
      const pool = new Pool({ connectionString: url, max: 1, idleTimeoutMillis: IDLE_MS, connectionTimeoutMillis: 5_000 });
      pool.on("error", () => undefined);
      const lines: string[] = [];
      const out = await runIdentityMigrate({ argv, env: { DATABASE_URL: url, IDENTITY_PG_SCHEMA: schema }, ports: { open: () => ({ db: drizzle(pool), close: () => pool.end() }), createSchema, timer: realTimer, write: (l: string) => lines.push(l) } });
      return { exitCode: out.exitCode, report: out.report, lines };
    }
    async function appRole(schema: string, withSchema: boolean): Promise<{ role: string; url: string }> {
      const role = `idx_app_${randomBytes(4).toString("hex")}`;
      const pass = randomBytes(8).toString("hex");
      await admin.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${pass}'`);
      roles.push(role);
      const db = (await admin.query("SELECT quote_ident(current_database()) AS d")).rows[0].d as string;
      await admin.query(`GRANT CONNECT ON DATABASE ${db} TO "${role}"`);
      if (withSchema) for (const st of GRANTS.replace(/\{\{schema\}\}/g, `"${schema}"`).replace(/\{\{role\}\}/g, `"${role}"`).split(";")) if (st.trim() !== "") await admin.query(st);
      const u = new URL(DB_URL as string);
      u.username = role;
      u.password = pass;
      return { role, url: u.toString() };
    }
    return { admin, newSchema, cli, appRole };
  }

  it("شِمای ساخته‌شده با CLI در کاتالوگ با `store.migrate()` مستقیم یکسان است (ستون/قید/شاخص/تریگر/تابع/دفتر)", async () => {
    const r = rig();
    const viaCli = r.newSchema();
    const viaStore = r.newSchema();
    const out = await r.cli(DB_URL as string, viaCli, ["up", "--create-schema"]);
    expect(out.exitCode).toBe(0);

    await r.admin.query(`CREATE SCHEMA "${viaStore}"`);
    const pool = new Pool({ connectionString: DB_URL, max: 1, idleTimeoutMillis: IDLE_MS });
    pool.on("error", () => undefined);
    cleanups.push(() => pool.end());
    const made = createPgIdentityStore(drizzle(pool), { schema: viaStore });
    if (!made.ok) throw new Error("store");
    expect((await made.value.migrate()).ok).toBe(true);

    const a = await catalog(r.admin, viaCli);
    const b = await catalog(r.admin, viaStore);
    expect(a["columns"]?.length).toBeGreaterThanOrEqual(25);
    expect(a["triggers"]?.length).toBeGreaterThanOrEqual(7);
    expect(a["functions"]?.length).toBeGreaterThanOrEqual(3);
    expect(a).toEqual(b);
  });

  it("نقشِ برنامه (بلوکِ GRANTِ README): status ⇒ ۰ آماده؛ up روی پایگاهِ آماده ⇒ ۰ و بی‌هیچ نوشتن؛ آداپتور کاربر را درج و می‌خواند", async () => {
    const r = rig();
    const schema = r.newSchema();
    expect((await r.cli(DB_URL as string, schema, ["up", "--create-schema"])).exitCode).toBe(0);
    const { url } = await r.appRole(schema, true);

    const st = await r.cli(url, schema, ["status"]);
    expect([st.exitCode, st.report.state?.ready, st.report.state?.problemCount]).toEqual([0, true, 0]);
    const snapshot = async (): Promise<unknown[]> => (await r.admin.query(`SELECT name, checksum, xmin::text AS x FROM "${schema}".identity_migration_ledger`)).rows;
    const before = await snapshot();
    const up = await r.cli(url, schema, ["up", "--create-schema"]);
    expect([up.exitCode, up.report.phase, up.report.schemaCreated]).toEqual([0, "check", undefined]);
    expect(await snapshot()).toEqual(before);

    const pool = new Pool({ connectionString: url, max: 1, idleTimeoutMillis: IDLE_MS });
    pool.on("error", () => undefined);
    cleanups.push(() => pool.end());
    const made = createPgIdentityStore(drizzle(pool), { schema });
    if (!made.ok) throw new Error("store");
    const user = { id: "u_parity_1", phone: "+989121234567", createdAt: 1_700_000_000_000 };
    expect(await made.value.insertUserIfAbsent(user)).toMatchObject({ id: "u_parity_1" });
    expect(await made.value.findUserByPhone(user.phone)).toMatchObject({ id: "u_parity_1" });
  });

  it("نقشِ برنامه روی پایگاهِ معلق نمی‌تواند مهاجرت کند: up ⇒ ۸ بی‌فلگ و ۶ با فلگ؛ هیچ شِمایی ساخته نمی‌شود و رمز/نام/میزبان درز نمی‌کند", async () => {
    const r = rig();
    const schema = r.newSchema();
    const { url } = await r.appRole(schema, false);
    const a = await r.cli(url, schema, ["up"]);
    expect([a.exitCode, a.report.code]).toEqual([8, "SCHEMA_MISSING"]);
    const b = await r.cli(url, schema, ["up", "--create-schema"]);
    expect([b.exitCode, b.report.phase]).toEqual([6, "schema"]);
    expect((await r.admin.query("SELECT 1 FROM pg_namespace WHERE nspname = $1", [schema])).rowCount).toBe(0);
    const u = new URL(url);
    for (const o of [a, b]) {
      const text = o.lines.join("");
      expect(text).not.toContain(u.password);
      expect(text).not.toContain(u.username);
      expect(text).not.toContain("127.0.0.1");
    }
  });
});
