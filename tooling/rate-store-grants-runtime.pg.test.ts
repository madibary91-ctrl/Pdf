/**
 * rate-store-grants روی PostgreSQL واقعی، درون‌فرایندی (ADR-0103): کفایت، ضرورت و دقتِ قراردادِ حقوقِ نقشِ زمانِ اجرای ذخیرهٔ نرخ — **با حقِ ستونی**.
 *  - **کاتالوگ:** هر رابطهٔ شِمای مهاجرت‌شده در قرارداد است و هر ستونِ قراردادِ ستونی واقعاً وجود دارد (جدولِ تازه/ستونِ تغییرنام‌یافته این آزمون را قرمز می‌کند).
 *  - **کفایت:** آداپتورِ واقعیِ rate-store-pg با نقشی که `apply` ساخته همهٔ عملیاتش را انجام می‌دهد و کارهای ممنوع `42501` می‌دهند.
 *  - **ضرورت:** برداشتنِ هر یک از حق‌های قرارداد ⇒ `verify` دقیقاً همان `missing` را می‌گوید و (برای حق‌های دارای عملیاتِ متناظر) عملیاتِ آداپتور با `42501` می‌شکند.
 *  - **دقت:** هر حقِ زیادیِ جدولی/ستونی/شِما، حقِ از راهِ PUBLIC/عضویت، نقشِ خطرناک و مالک دیده می‌شود؛ `apply` آنچه رفتنی است را می‌برد (حقِ ستونی هم) و آنچه نیست `APPLY_FAILED` است.
 *  - **همارزی با README:** نقشی که بلوکِ `GRANT`ِ مستندِ rate-store-pg را گرفته با نقشی که `apply` ساخته در کاتالوگِ حقوقِ مؤثر **یکسان** است و `verify` اولی را ۰ می‌بیند.
 * پورت‌ها همان `tooling/cli/rate-store-grants-pg.ts` است که CLI اجرا می‌کند. شِماها/نقش‌های یک‌بارمصرفِ `rtgr_<تصادفی>`؛ به `public` یا `rate_limit` دست نمی‌زند.
 * نقش‌ساختن فقط وقتی ادعا می‌شود که کاربرِ آزمون `CREATE ROLE` دارد (CI: postgres)؛ وگرنه صریحاً بی‌ادعا برمی‌گردد (نه `skip`).
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "dotenv";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { Pool } from "pg";
import { afterEach, describe, expect, it } from "vitest";
import { CONTRACT_TABLES, RUNTIME_CONTRACT, runRateStoreGrants, type GrantsOutcome } from "@/modules/rate-store-grants";
import { createPgRateStore, type PgRateStore, type RatePgDatabase } from "@/modules/rate-store-pg";
import { rateStoreGrantsQuery, rateStoreGrantsTransact, openRateStoreGrantsDatabase } from "./cli/rate-store-grants-pg";

config({ quiet: true });
const DB_URL: string | undefined = process.env["KB_TEST_DATABASE_URL"] ?? process.env["DATABASE_URL"];
const dbDescribe = typeof DB_URL === "string" && DB_URL !== "" ? describe : describe.skip;
const IDLE_MS = 50;
const NOW = 1_000_000;
const realTimer = { after: (fn: () => void, ms: number): unknown => setTimeout(fn, ms), cancel: (h: unknown): void => clearTimeout(h as NodeJS.Timeout) };
const hex = (): string => randomBytes(5).toString("hex");
const TABLE_PRIVS = ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"] as const;
const README = readFileSync(join(__dirname, "..", "src", "modules", "rate-store-pg", "README.md"), "utf8");
const README_BLOCK = /```sql\n([\s\S]*?)```/.exec(README)?.[1] as string;

/** رابطه → حق → مؤثر، برای یک نقش؛ جدولی + ستونی + شِما (نقشه‌ای قابلِ مقایسهٔ ژرف). */
async function snapshot(admin: Pool, schema: string, role: string): Promise<Record<string, boolean>> {
  const out: Record<string, boolean> = {};
  const s = await admin.query("SELECT p AS priv, has_schema_privilege($1::name, $2::name, p) AS g FROM unnest(ARRAY['USAGE','CREATE']) p", [role, schema]);
  for (const r of s.rows as { priv: string; g: boolean }[]) out[`schema:${r.priv}`] = r.g;
  const t = await admin.query(
    `SELECT c.relname AS rel, p AS priv, has_table_privilege($1::name, c.oid, p) AS g FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p WHERE n.nspname = $2::name AND c.relkind = 'r'`,
    [role, schema],
  );
  for (const r of t.rows as { rel: string; priv: string; g: boolean }[]) out[`${r.rel}:${r.priv}`] = r.g;
  const c = await admin.query(
    `SELECT c.relname AS rel, a.attname AS col, p AS priv, has_column_privilege($1::name, c.oid, a.attnum, p) AS g FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) p
     WHERE n.nspname = $2::name AND c.relkind = 'r'`,
    [role, schema],
  );
  for (const r of c.rows as { rel: string; col: string; priv: string; g: boolean }[]) out[`${r.rel}.${r.col}:${r.priv}`] = r.g;
  return out;
}

dbDescribe("rate-store-grants · PostgreSQL واقعی (درون‌فرایندی)", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length > 0) await (cleanups.pop() as () => Promise<void>)();
  });

  async function rig(opts: Readonly<{ migrate?: boolean; createSchema?: boolean }> = {}) {
    const schema = `rtgr_${hex()}`;
    const role = `rtgr_rt_${hex()}`;
    const admin = new Pool({ connectionString: DB_URL, max: 4, idleTimeoutMillis: IDLE_MS });
    const roles: string[] = [role];
    const me = (await admin.query("SELECT rolsuper, rolcreaterole FROM pg_roles WHERE rolname = current_user")).rows[0] as { rolsuper: boolean; rolcreaterole: boolean };
    const can = me.rolsuper || me.rolcreaterole;
    cleanups.push(async () => {
      try {
        await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        for (const r of roles) await admin.query(`DROP ROLE IF EXISTS "${r}"`);
      } finally {
        await admin.end();
      }
    });
    const db = drizzle(admin);
    if (can) {
      await admin.query(`CREATE ROLE "${role}" NOLOGIN`);
      if (opts.createSchema !== false) await admin.query(`CREATE SCHEMA "${schema}"`);
      if (opts.migrate !== false && opts.createSchema !== false) {
        const made = createPgRateStore(db, { schema, clock: { now: () => NOW } });
        if (!made.ok) throw new Error("store");
        const m = await made.value.migrate();
        if (!m.ok) throw new Error("migrate");
      }
    }
    const run = (cmd: "verify" | "apply", over: Readonly<{ role?: string; env?: Record<string, unknown> }> = {}): Promise<GrantsOutcome> =>
      runRateStoreGrants({
        argv: [cmd, `--role=${over.role ?? role}`],
        env: { DATABASE_URL: DB_URL, RATE_PG_SCHEMA: schema, ...over.env },
        ports: { open: () => openRateStoreGrantsDatabase(DB_URL, IDLE_MS), query: rateStoreGrantsQuery, transact: rateStoreGrantsTransact, timer: realTimer, write: () => undefined },
      });
    const q = (text: string): Promise<unknown> => admin.query(text.split("{{s}}").join(`"${schema}"`).split("{{r}}").join(`"${role}"`));
    const asApp = (as: string = role): PgRateStore => {
      const wrapped: RatePgDatabase = {
        execute: (query) => db.execute(query),
        transaction: (fn, cfg) =>
          db.transaction(async (tx) => {
            await tx.execute(sql`SELECT set_config('role', ${as}, true)`);
            return fn(tx);
          }, cfg),
      };
      const made = createPgRateStore(wrapped, { schema, clock: { now: () => NOW } });
      if (!made.ok) throw new Error("store");
      return made.value;
    };
    const makeRole = async (name: string, extra = ""): Promise<string> => {
      roles.push(name);
      await admin.query(`CREATE ROLE "${name}" ${extra}`);
      return name;
    };
    return { schema, role, admin, db, can, run, q, asApp, makeRole };
  }

  it("کاتالوگ: هر رابطهٔ شِمای مهاجرت‌شده در قرارداد است (بی‌نما/دنباله) و هر ستونِ قراردادِ ستونی وجود دارد", async () => {
    const r = await rig();
    if (!r.can) return;
    const rels = (await r.admin.query("SELECT c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relkind IN ('r','p','v','m','f','S')", [r.schema])).rows as { relname: string; relkind: string }[];
    expect(rels.filter((x) => x.relkind === "r").map((x) => x.relname).sort()).toEqual([...CONTRACT_TABLES].sort());
    // شِمای ذخیرهٔ نرخ دنباله/نما ندارد (هیچ ستونِ هویتی نیست)؛ اگر مهاجرتِ آینده یکی بسازد این آزمون باید آگاهانه به‌روز شود.
    expect(rels.filter((x) => x.relkind !== "r")).toEqual([]);
    for (const t of CONTRACT_TABLES) {
      const cols = new Set(((await r.admin.query("SELECT attname FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped", [`"${r.schema}"."${t}"`])).rows as { attname: string }[]).map((x) => x.attname));
      for (const list of Object.values(RUNTIME_CONTRACT.tables[t].columns)) for (const c of list ?? []) expect(cols.has(c), `${t}.${c}`).toBe(true);
    }
  });

  it("چرخه: verify ⇒ DRIFT، apply ⇒ ۰ با wrote، verify ⇒ ۰، apply دوباره ⇒ ۰ بی‌نوشتن", async () => {
    const r = await rig();
    if (!r.can) return;
    const a = await r.run("verify");
    expect([a.exitCode, a.report.code]).toEqual([5, "DRIFT"]);
    expect(a.report.findings).toContain("missing:rate_state.tat_ms:UPDATE");
    expect(a.report.findings).toContain("missing:rate_state:DELETE");
    const b = await r.run("apply");
    expect([b.exitCode, b.report.wrote, b.report.phase, b.report.findings, b.report.closed]).toEqual([0, true, "verify", undefined, true]);
    const c = await r.run("verify");
    expect([c.exitCode, c.report.findings]).toEqual([0, undefined]);
    const d = await r.run("apply");
    expect([d.exitCode, d.report.wrote, d.report.phase]).toEqual([0, undefined, "check"]);
  });

  it("کفایت: آداپتورِ واقعی با نقشِ apply-شده همهٔ عملیات را می‌گذراند (read، swap هر دو مسیر، purgeExpired، status)؛ کارهای ممنوع 42501 می‌دهند", async () => {
    const r = await rig();
    if (!r.can) return;
    expect((await r.run("apply")).exitCode).toBe(0);
    const app = r.asApp();
    expect(await app.read("rl1|g|a")).toBeNull();
    expect(await app.swap("rl1|g|a", null, 1, NOW + 10_000)).toBe(true);
    expect(await app.swap("rl1|g|a", 1, 2, NOW + 10_000)).toBe(true);
    expect(await app.read("rl1|g|a")).toBe(2);
    expect(await app.swap("rl1|g|a", 1, 3, NOW + 10_000)).toBe(false); // باخت ≠ خطا
    await r.q(`INSERT INTO {{s}}.rate_state (key, tat_ms, expires_at_ms) VALUES ('rl1|g|old', 5, ${NOW - 1})`);
    expect(await app.swap("rl1|g|old", null, 7, NOW + 10_000)).toBe(true); // ON CONFLICT DO UPDATE روی ردیفِ منقضی (نیازمندِ UPDATE ستونی + SELECT)
    await r.q(`INSERT INTO {{s}}.rate_state (key, tat_ms, expires_at_ms) VALUES ('rl1|g|dead', 5, ${NOW - 1})`);
    expect(await app.purgeExpired()).toBe(1); // DELETE فقط برای نگهداشت
    expect(await app.read("rl1|g|dead")).toBeNull();
    expect(await app.read("rl1|g|a")).toBe(2); // ردیفِ زنده دست‌نخورده
    expect((await app.status()).ok).toBe(true);

    const denied = async (st: string): Promise<string | null> => {
      const client = await r.admin.connect();
      try {
        await client.query("BEGIN");
        await client.query(`SET LOCAL ROLE "${r.role}"`);
        await client.query(st.split("{{s}}").join(`"${r.schema}"`));
        await client.query("COMMIT");
        return null;
      } catch (e) {
        await client.query("ROLLBACK");
        return (e as { code?: string }).code ?? "NOCODE";
      } finally {
        client.release();
      }
    };
    for (const st of [
      `TRUNCATE {{s}}.rate_state`, // TRUNCATE = بازنشانیِ سقفِ همهٔ مهاجمان (علاوه بر تریگر، حق هم نیست)
      `UPDATE {{s}}.rate_state SET key = 'zz'`,
      `UPDATE {{s}}.rate_state SET key = 'y' WHERE key = 'nope'`, // حتی بی‌ردیف: حق سنجیده می‌شود
      `DROP TABLE {{s}}.rate_state`,
      `ALTER TABLE {{s}}.rate_state DISABLE TRIGGER ALL`,
      `DELETE FROM {{s}}.rate_migration_ledger`,
      `INSERT INTO {{s}}.rate_migration_ledger (name, checksum) VALUES ('x', 'y')`,
      `UPDATE {{s}}.rate_migration_ledger SET checksum = 'x'`,
      `CREATE TABLE {{s}}.rate_extra (x int)`,
    ]) expect(await denied(st), st).toBe("42501");
    expect(await denied(`SELECT 1 FROM {{s}}.rate_state`)).toBeNull();
    expect(await denied(`DELETE FROM {{s}}.rate_state WHERE expires_at_ms < 0`)).toBeNull(); // حذفِ وضعیتِ نرخ مجاز است
  });

  it("ضرورت: برداشتنِ هر حقِ قرارداد ⇒ verify همان را missing می‌گوید و عملیاتِ متناظرِ آداپتور با 42501 می‌شکند؛ apply برمی‌گرداند", async () => {
    const r = await rig();
    if (!r.can) return;
    expect((await r.run("apply")).exitCode).toBe(0);
    const app = r.asApp();
    const live = NOW + 1_000_000;
    const reset = (): Promise<unknown> => r.q(`INSERT INTO {{s}}.rate_state (key, tat_ms, expires_at_ms) VALUES ('rl1|n|a', 1, ${live}) ON CONFLICT (key) DO UPDATE SET tat_ms = 1, expires_at_ms = ${live}`);
    await reset();
    const code = (fn: () => Promise<unknown>): Promise<string | null> =>
      fn().then(
        (v) => (typeof v === "object" && v !== null && (v as { ok?: unknown }).ok === false ? "NOTOK" : null),
        (e: unknown) => (e as { error?: { pgCode?: string } }).error?.pgCode ?? "NOCODE",
      );
    const swapOp = async (): Promise<unknown> => {
      await reset();
      return app.swap("rl1|n|a", 1, 2, live);
    };
    type Case = Readonly<{ revoke: string; finding: string; op?: () => Promise<unknown>; breaks?: string }>;
    const cases: Case[] = [
      { revoke: "SELECT ON TABLE {{s}}.rate_migration_ledger", finding: "missing:rate_migration_ledger:SELECT", op: () => app.status(), breaks: "NOTOK" }, // status() پایگاه را نپرتاب می‌کند؛ ok:false می‌دهد
      { revoke: "SELECT ON TABLE {{s}}.rate_state", finding: "missing:rate_state:SELECT", op: () => app.read("rl1|n|a") },
      { revoke: "INSERT ON TABLE {{s}}.rate_state", finding: "missing:rate_state:INSERT", op: () => app.swap(`rl1|n|${hex()}`, null, 1, live) },
      { revoke: "DELETE ON TABLE {{s}}.rate_state", finding: "missing:rate_state:DELETE", op: () => app.purgeExpired() },
      { revoke: "UPDATE (tat_ms) ON TABLE {{s}}.rate_state", finding: "missing:rate_state.tat_ms:UPDATE", op: swapOp },
      { revoke: "UPDATE (expires_at_ms) ON TABLE {{s}}.rate_state", finding: "missing:rate_state.expires_at_ms:UPDATE", op: swapOp },
    ];
    // برداشتنِ هر حق (جدولی/ستونی)، یکی‌یکی: دقیقاً یک یافته؛ با نبودنِ حق عملیات می‌شکند؛ بازگرداندن با apply.
    for (const k of cases) {
      await r.q(`REVOKE ${k.revoke} FROM {{r}}`);
      const v = await r.run("verify");
      expect([v.exitCode, v.report.findings], k.revoke).toEqual([5, [k.finding]]);
      if (k.op !== undefined) expect(await code(k.op), k.revoke).toBe(k.breaks ?? "42501");
      const a = await r.run("apply");
      expect([a.exitCode, a.report.wrote], k.revoke).toEqual([0, true]);
      if (k.op !== undefined) expect(await code(k.op), `${k.revoke} پس از apply`).toBeNull();
    }
    // پوششِ قرارداد: برای هر حقِ جدولیِ قرارداد و هر ستونِ UPDATE دقیقاً یک مورد هست.
    const covered = new Set(cases.map((k) => k.finding));
    for (const t of CONTRACT_TABLES) {
      for (const p of RUNTIME_CONTRACT.tables[t].table) expect(covered.has(`missing:${t}:${p}`), `${t}:${p}`).toBe(true);
      for (const [, list] of Object.entries(RUNTIME_CONTRACT.tables[t].columns)) for (const col of list ?? []) expect(covered.has(`missing:${t}.${col}:UPDATE`), `${t}.${col}`).toBe(true);
    }
  });

  it("دقت: هر حقِ جدولیِ زیادی روی هر جدول (۷ حق) و CREATE روی شِما، تک‌تک دیده می‌شود (TRUNCATE روی rate_state هم)؛ apply همه را می‌برد", async () => {
    const r = await rig();
    if (!r.can) return;
    expect((await r.run("apply")).exitCode).toBe(0);
    const extras: string[] = [];
    for (const t of CONTRACT_TABLES) {
      for (const p of TABLE_PRIVS) {
        if ((RUNTIME_CONTRACT.tables[t].table as readonly string[]).includes(p)) continue;
        await r.q(`GRANT ${p} ON TABLE {{s}}.${t} TO {{r}}`);
        const v = await r.run("verify");
        expect([v.exitCode, v.report.findings], `${t}:${p}`).toEqual([5, [`excess:${t}:${p}`]]);
        extras.push(`${t}:${p}`);
        await r.q(`REVOKE ${p} ON TABLE {{s}}.${t} FROM {{r}}`);
        // REVOKE UPDATE ON TABLE حقِ ستونیِ همهٔ ستون‌ها را هم می‌برد (رفتارِ PostgreSQL)؛ حقِ ستونیِ قرارداد را برمی‌گردانیم تا حالتِ پایه دست‌نخورده بماند.
        for (const list of Object.values(RUNTIME_CONTRACT.tables[t].columns)) await r.q(`GRANT UPDATE (${(list ?? []).map((c) => `"${c}"`).join(", ")}) ON TABLE {{s}}.${t} TO {{r}}`);
      }
    }
    expect(extras.length).toBe(CONTRACT_TABLES.length * TABLE_PRIVS.length - CONTRACT_TABLES.reduce((n, t) => n + RUNTIME_CONTRACT.tables[t].table.length, 0));
    expect(extras).toContain("rate_state:TRUNCATE");
    expect(extras).toContain("rate_migration_ledger:DELETE"); // DELETE فقط روی rate_state مجاز است، نه روی دفتر
    await r.q(`GRANT CREATE ON SCHEMA {{s}} TO {{r}}`);
    expect((await r.run("verify")).report.findings).toEqual(["excess:schema:CREATE"]);
    // همه با هم، سپس یک apply
    for (const t of CONTRACT_TABLES) await r.q(`GRANT ALL ON TABLE {{s}}.${t} TO {{r}}`);
    const all = await r.run("verify");
    expect(all.exitCode).toBe(5);
    const b = await r.run("apply");
    expect([b.exitCode, b.report.wrote, b.report.findings]).toEqual([0, true, undefined]);
    expect((await r.run("verify")).exitCode).toBe(0);
  });

  it("دقتِ ستونی: UPDATE روی ستونِ key و هر ستونِ دفتر تک‌تک دیده می‌شود؛ حقِ ستونیِ INSERT/REFERENCES روی جدولِ فقط‌خواندنی هم؛ apply حقِ ستونی را هم می‌برد", async () => {
    const r = await rig();
    if (!r.can) return;
    expect((await r.run("apply")).exitCode).toBe(0);
    let checked = 0;
    for (const t of CONTRACT_TABLES) {
      const cols = ((await r.admin.query("SELECT attname FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum", [`"${r.schema}"."${t}"`])).rows as { attname: string }[]).map((x) => x.attname);
      const allowed = (RUNTIME_CONTRACT.tables[t].columns.UPDATE ?? []) as readonly string[];
      for (const c of cols) {
        if (allowed.includes(c)) continue;
        await r.q(`GRANT UPDATE ("${c}") ON TABLE {{s}}.${t} TO {{r}}`);
        const v = await r.run("verify");
        expect([v.exitCode, v.report.findings], `${t}.${c}`).toEqual([5, [`excess:${t}.${c}:UPDATE`]]);
        await r.q(`REVOKE UPDATE ("${c}") ON TABLE {{s}}.${t} FROM {{r}}`);
        checked++;
      }
    }
    expect(checked).toBe(4); // rate_state.key + سه ستونِ دفتر
    await r.q(`GRANT INSERT (name), REFERENCES (checksum) ON TABLE {{s}}.rate_migration_ledger TO {{r}}`);
    expect((await r.run("verify")).report.findings).toEqual(["excess:rate_migration_ledger.name:INSERT", "excess:rate_migration_ledger.checksum:REFERENCES"]);
    // apply: حقِ ستونیِ زیاد (مستقیم) با REVOKE ALL ON ALL TABLES می‌رود.
    await r.q(`GRANT UPDATE (key) ON TABLE {{s}}.rate_state TO {{r}}`);
    await r.q(`GRANT UPDATE (checksum) ON TABLE {{s}}.rate_migration_ledger TO {{r}}`);
    const b = await r.run("apply");
    expect([b.exitCode, b.report.wrote, b.report.findings]).toEqual([0, true, undefined]);
    expect(await snapshot(r.admin, r.schema, r.role)).toMatchObject({ "rate_state.key:UPDATE": false, "rate_migration_ledger.checksum:UPDATE": false, "rate_state.tat_ms:UPDATE": true, "rate_state.expires_at_ms:UPDATE": true });
  });

  it("حقِ از راهِ PUBLIC یا عضویتِ نقشِ دیگر دیده می‌شود و apply آن را نمی‌تواند ببرد ⇒ APPLY_FAILED (۶)", async () => {
    const r = await rig();
    if (!r.can) return;
    expect((await r.run("apply")).exitCode).toBe(0);
    await r.q(`GRANT TRUNCATE ON TABLE {{s}}.rate_state TO PUBLIC`);
    try {
      const v = await r.run("verify");
      expect([v.exitCode, v.report.findings]).toEqual([5, ["excess:rate_state:TRUNCATE"]]);
      const a = await r.run("apply");
      expect([a.exitCode, a.report.phase, a.report.findings, a.report.wrote]).toEqual([6, "verify", ["excess:rate_state:TRUNCATE"], true]);
    } finally {
      await r.q(`REVOKE TRUNCATE ON TABLE {{s}}.rate_state FROM PUBLIC`);
    }
    expect((await r.run("verify")).exitCode).toBe(0);

    const grp = await r.makeRole(`rtgr_grp_${hex()}`, "NOLOGIN");
    await r.q(`GRANT UPDATE ON TABLE {{s}}.rate_migration_ledger TO "${grp}"`);
    await r.q(`GRANT "${grp}" TO {{r}}`);
    const m = await r.run("verify");
    expect([m.exitCode, m.report.findings]).toEqual([5, ["excess:rate_migration_ledger:UPDATE"]]);
    const a2 = await r.run("apply");
    expect([a2.exitCode, a2.report.code]).toEqual([6, "APPLY_FAILED"]);
    await r.q(`REVOKE "${grp}" FROM {{r}}`);
    expect((await r.run("verify")).exitCode).toBe(0);
  });

  it("رابطهٔ ناشناخته با حقِ جدولی یا فقط ستونی (نما/جدول/دنبالهٔ اضافه) ⇒ unexpected_relation_access؛ apply آن را می‌برد", async () => {
    const r = await rig();
    if (!r.can) return;
    expect((await r.run("apply")).exitCode).toBe(0);
    await r.q(`CREATE TABLE {{s}}.rate_extra (a int, b int)`);
    expect((await r.run("verify")).exitCode).toBe(0); // بی‌حق ⇒ بی‌یافته
    await r.q(`GRANT SELECT (b) ON TABLE {{s}}.rate_extra TO {{r}}`);
    const v = await r.run("verify");
    expect([v.exitCode, v.report.findings]).toEqual([5, ["unexpected_relation_access"]]);
    expect(JSON.stringify(v.report)).not.toContain("rate_extra");
    const a = await r.run("apply");
    expect([a.exitCode, a.report.wrote]).toEqual([0, true]);
    await r.q(`CREATE VIEW {{s}}.rate_view AS SELECT 1 AS x`);
    await r.q(`GRANT SELECT ON {{s}}.rate_view TO {{r}}`);
    expect((await r.run("verify")).report.findings).toEqual(["unexpected_relation_access"]);
    expect((await r.run("apply")).exitCode).toBe(0);

    // دنباله: حقِ USAGE (nextval) در has_table_privilege نمی‌گنجد؛ ردیفِ SELECTِ دنباله آن را هم تا می‌کند.
    await r.q(`CREATE SEQUENCE {{s}}.rate_seq`);
    for (const priv of ["USAGE", "SELECT", "UPDATE"]) {
      await r.q(`GRANT ${priv} ON SEQUENCE {{s}}.rate_seq TO {{r}}`);
      const sv = await r.run("verify");
      expect([sv.exitCode, sv.report.findings], priv).toEqual([5, ["unexpected_relation_access"]]);
      const sa = await r.run("apply");
      expect([sa.exitCode, sa.report.wrote], priv).toEqual([0, true]); // REVOKE ALL ON ALL SEQUENCES
    }
  });

  it("نقشِ ناموجود/خطرناک/مالک ⇒ ROLE_UNUSABLE (۸) و هیچ نوشتنی", async () => {
    const r = await rig();
    if (!r.can) return;
    const none = await r.run("apply", { role: `rtgr_none_${hex()}` });
    expect([none.exitCode, none.report.findings]).toEqual([8, ["role_missing"]]);
    for (const [attr, finding] of [["CREATEDB", "role_createdb"], ["CREATEROLE", "role_createrole"], ["BYPASSRLS", "role_bypassrls"], ["REPLICATION", "role_replication"], ["SUPERUSER", "role_superuser"]] as const) {
      const danger = await r.makeRole(`rtgr_dg_${hex()}`, `NOLOGIN ${attr}`);
      const out = await r.run("apply", { role: danger });
      expect([out.exitCode, out.report.findings, out.report.wrote], attr).toEqual([8, [finding], undefined]);
      expect((await snapshot(r.admin, r.schema, danger))["rate_state:SELECT"], attr).toBe(attr === "SUPERUSER"); // ابَرکاربر همیشه دارد؛ بقیه چیزی نگرفتند
    }
    await r.q(`ALTER TABLE {{s}}.rate_state OWNER TO {{r}}`);
    const own = await r.run("apply");
    expect([own.exitCode, own.report.findings, own.report.wrote]).toEqual([8, ["owner:rate_state"], undefined]);
    await r.q(`ALTER TABLE {{s}}.rate_state OWNER TO CURRENT_USER`);
    await r.q(`ALTER SCHEMA {{s}} OWNER TO {{r}}`);
    const so = await r.run("verify");
    expect([so.exitCode, so.report.findings]).toEqual([8, ["owner:schema"]]);
    await r.q(`ALTER SCHEMA {{s}} OWNER TO CURRENT_USER`);
  });

  it("معلق (۳) و بی‌نوشتن: شِمای ناموجود، شِمای بی‌مهاجرت، و ستونِ لازمِ قرارداد که در جدول نیست", async () => {
    const noSchema = await rig({ createSchema: false });
    if (noSchema.can) {
      const o = await noSchema.run("apply");
      expect([o.exitCode, o.report.findings, o.report.wrote]).toEqual([3, ["schema_missing"], undefined]);
    }
    const bare = await rig({ migrate: false });
    if (bare.can) {
      const o = await bare.run("apply");
      expect([o.exitCode, o.report.findings, o.report.wrote]).toEqual([3, CONTRACT_TABLES.map((t) => `relation_missing:${t}`), undefined]);
      expect((await snapshot(bare.admin, bare.schema, bare.role))["schema:USAGE"]).toBe(false);
    }
    const old = await rig();
    if (old.can) {
      await old.q(`ALTER TABLE {{s}}.rate_state DROP COLUMN tat_ms CASCADE`);
      await old.q(`ALTER TABLE {{s}}.rate_state DROP COLUMN expires_at_ms CASCADE`);
      const o = await old.run("apply");
      expect([o.exitCode, o.report.findings, o.report.wrote]).toEqual([3, ["column_missing:rate_state.tat_ms", "column_missing:rate_state.expires_at_ms"], undefined]);
      expect((await snapshot(old.admin, old.schema, old.role))["schema:USAGE"]).toBe(false);
    }
  });

  it("همارزی با README: نقشِ بلوکِ GRANTِ مستند ≡ نقشِ apply در کاتالوگِ حقوقِ مؤثر؛ verify اولی را ۰ می‌بیند", async () => {
    const r = await rig();
    if (!r.can) return;
    const readmeRole = await r.makeRole(`rtgr_doc_${hex()}`, "NOLOGIN");
    for (const st of README_BLOCK.replace(/\{\{schema\}\}/g, `"${r.schema}"`).replace(/\{\{role\}\}/g, `"${readmeRole}"`).split(";")) if (st.trim() !== "") await r.admin.query(st);
    expect((await r.run("apply")).exitCode).toBe(0);
    const viaReadme = await snapshot(r.admin, r.schema, readmeRole);
    const viaApply = await snapshot(r.admin, r.schema, r.role);
    expect(viaReadme).toEqual(viaApply);
    expect(Object.values(viaApply).filter(Boolean).length).toBe(16); // نقشه خالی نیست: USAGE (۱) + دفتر (۱+۳) + وضعیت (۳ جدولی + ۹ ستونیِ مؤثر SELECT/INSERT + ۲ UPDATE)
    const v = await r.run("verify", { role: readmeRole });
    expect([v.exitCode, v.report.findings]).toEqual([0, undefined]);
  });

  it("دو apply هم‌زمان روی یک شِما و نقش: هر دو ۰ (قفلِ مشورتی؛ بی‌«tuple concurrently updated»)", async () => {
    const r = await rig();
    if (!r.can) return;
    const [a, b] = await Promise.all([r.run("apply"), r.run("apply")]);
    expect([a.exitCode, b.exitCode]).toEqual([0, 0]);
    expect((await r.run("verify")).exitCode).toBe(0);
  });
});
