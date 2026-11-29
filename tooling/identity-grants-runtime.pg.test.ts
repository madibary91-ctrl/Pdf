/**
 * identity-grants روی PostgreSQL واقعی، درون‌فرایندی (ADR-0095): کفایت، ضرورت و دقتِ قراردادِ حقوقِ نقشِ زمانِ اجرای هویت — **با حقِ ستونی**.
 *  - **کاتالوگ:** هر رابطهٔ شِمای مهاجرت‌شده در قرارداد است و هر ستونِ قراردادِ ستونی واقعاً وجود دارد (جدولِ تازه/ستونِ تغییرنام‌یافته این آزمون را قرمز می‌کند).
 *  - **کفایت:** آداپتورِ واقعیِ identity-store-pg با نقشی که `apply` ساخته همهٔ عملیاتش را انجام می‌دهد و کارهای ممنوع `42501` می‌دهند.
 *  - **ضرورت:** برداشتنِ هر یک از حق‌های قرارداد ⇒ `verify` دقیقاً همان `missing` را می‌گوید و (برای حق‌های دارای عملیاتِ متناظر) عملیاتِ آداپتور با `42501` می‌شکند.
 *  - **دقت:** هر حقِ زیادیِ جدولی/ستونی/شِما، حقِ از راهِ PUBLIC/عضویت، نقشِ خطرناک و مالک دیده می‌شود؛ `apply` آنچه رفتنی است را می‌برد (حقِ ستونی هم) و آنچه نیست `APPLY_FAILED` است.
 *  - **همارزی با README:** نقشی که بلوکِ `GRANT`ِ مستندِ identity-store-pg را گرفته با نقشی که `apply` ساخته در کاتالوگِ حقوقِ مؤثر **یکسان** است و `verify` اولی را ۰ می‌بیند.
 * پورت‌ها همان `tooling/cli/identity-grants-pg.ts` است که CLI اجرا می‌کند. شِماها/نقش‌های یک‌بارمصرفِ `idgr_<تصادفی>`؛ به `public` یا `identity` دست نمی‌زند.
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
import { CONTRACT_TABLES, RUNTIME_CONTRACT, runIdentityGrants, type GrantsOutcome } from "@/modules/identity-grants";
import { createPgIdentityStore, type IdentityPgDatabase, type PgIdentityStore } from "@/modules/identity-store-pg";
import { identityGrantsQuery, identityGrantsTransact, openIdentityGrantsDatabase } from "./cli/identity-grants-pg";

config({ quiet: true });
const DB_URL: string | undefined = process.env["KB_TEST_DATABASE_URL"] ?? process.env["DATABASE_URL"];
const dbDescribe = typeof DB_URL === "string" && DB_URL !== "" ? describe : describe.skip;
const IDLE_MS = 50;
const realTimer = { after: (fn: () => void, ms: number): unknown => setTimeout(fn, ms), cancel: (h: unknown): void => clearTimeout(h as NodeJS.Timeout) };
const hex = (): string => randomBytes(5).toString("hex");
const TABLE_PRIVS = ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"] as const;
const README = readFileSync(join(__dirname, "..", "src", "modules", "identity-store-pg", "README.md"), "utf8");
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

dbDescribe("identity-grants · PostgreSQL واقعی (درون‌فرایندی)", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length > 0) await (cleanups.pop() as () => Promise<void>)();
  });

  async function rig(opts: Readonly<{ migrate?: boolean; createSchema?: boolean }> = {}) {
    const schema = `idgr_${hex()}`;
    const role = `idgr_rt_${hex()}`;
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
        const made = createPgIdentityStore(db, { schema });
        if (!made.ok) throw new Error("store");
        const m = await made.value.migrate();
        if (!m.ok) throw new Error("migrate");
      }
    }
    const run = (cmd: "verify" | "apply", over: Readonly<{ role?: string; env?: Record<string, unknown> }> = {}): Promise<GrantsOutcome> =>
      runIdentityGrants({
        argv: [cmd, `--role=${over.role ?? role}`],
        env: { DATABASE_URL: DB_URL, IDENTITY_PG_SCHEMA: schema, ...over.env },
        ports: { open: () => openIdentityGrantsDatabase(DB_URL, IDLE_MS), query: identityGrantsQuery, transact: identityGrantsTransact, timer: realTimer, write: () => undefined },
      });
    const q = (text: string): Promise<unknown> => admin.query(text.split("{{s}}").join(`"${schema}"`).split("{{r}}").join(`"${role}"`));
    const asApp = (as: string = role): PgIdentityStore => {
      const wrapped: IdentityPgDatabase = {
        execute: (query) => db.execute(query),
        transaction: (fn, cfg) =>
          db.transaction(async (tx) => {
            await tx.execute(sql`SELECT set_config('role', ${as}, true)`);
            return fn(tx);
          }, cfg),
      };
      const made = createPgIdentityStore(wrapped, { schema });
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
    const tables = rels.filter((x) => x.relkind === "r").map((x) => x.relname);
    expect(tables.sort()).toEqual([...CONTRACT_TABLES].sort());
    // جز جدول‌ها فقط دنباله‌های ستونِ هویتِ داخلی (deptype 'i') می‌توانند باشند: برنامه به آن‌ها حقی نمی‌خواهد (INSERT با ستونِ هویت بی‌USAGE کار می‌کند؛ آزمونِ کفایت).
    const others = rels.filter((x) => x.relkind !== "r");
    for (const o of others) {
      expect(o.relkind, o.relname).toBe("S");
      const dep = await r.admin.query("SELECT d.deptype FROM pg_depend d WHERE d.objid = $1::regclass AND d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass", [`"${r.schema}"."${o.relname}"`]);
      expect(dep.rows.map((x: { deptype: string }) => x.deptype), o.relname).toEqual(["i"]);
    }
    expect(others.length).toBeLessThanOrEqual(1);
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
    expect(a.report.findings).toContain("missing:identity_challenges.attempts:UPDATE");
    const b = await r.run("apply");
    expect([b.exitCode, b.report.wrote, b.report.phase, b.report.findings, b.report.closed]).toEqual([0, true, "verify", undefined, true]);
    const c = await r.run("verify");
    expect([c.exitCode, c.report.findings]).toEqual([0, undefined]);
    const d = await r.run("apply");
    expect([d.exitCode, d.report.wrote, d.report.phase]).toEqual([0, undefined, "check"]);
  });

  it("کفایت: آداپتورِ واقعی با نقشِ apply-شده همهٔ عملیات را می‌گذراند؛ کارهای ممنوع 42501 می‌دهند", async () => {
    const r = await rig();
    if (!r.can) return;
    expect((await r.run("apply")).exitCode).toBe(0);
    const app = r.asApp();
    const u = await app.insertUserIfAbsent({ id: "u_g", phone: "+989121110011", createdAt: 5 });
    expect(u).toEqual({ id: "u_g", phone: "+989121110011", createdAt: 5 });
    const c = { id: "c_g", phoneKey: "pk", codeMac: "a".repeat(64), codeLength: 6, createdAt: 1, expiresAt: 9, attempts: 0, maxAttempts: 5, status: "active" as const, version: 1 };
    await app.insertChallenge(c);
    expect(await app.swapChallenge(1, { ...c, attempts: 1, version: 2 })).toBe(true);
    expect(await app.swapChallenge(1, { ...c, attempts: 2, version: 2 })).toBe(false);
    expect(await app.listChallengeTimes("pk", 0)).toEqual([1]);
    const s = { tokenHash: "b".repeat(64), userId: "u_g", createdAt: 1, lastSeenAt: 1, absoluteExpiresAt: 9, revokedAt: null };
    await app.insertSession(s);
    await app.touchSession(s.tokenHash, 4);
    await app.revokeSession(s.tokenHash, 5);
    expect(await app.findSession(s.tokenHash)).toMatchObject({ lastSeenAt: 4, revokedAt: 5 });
    await r.q(`INSERT INTO {{s}}.identity_memberships VALUES ('u_g', 't_1', 'member', true)`);
    expect(await app.findMembership("u_g", "t_1")).toMatchObject({ role: "member", active: true });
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
      `DELETE FROM {{s}}.identity_sessions`,
      `TRUNCATE {{s}}.identity_challenges`,
      `UPDATE {{s}}.identity_challenges SET phone_key = 'zz'`,
      `UPDATE {{s}}.identity_challenges SET code_mac = '${"c".repeat(64)}'`,
      `UPDATE {{s}}.identity_challenges SET expires_at_ms = 99`,
      `UPDATE {{s}}.identity_sessions SET user_id = 'u_x'`,
      `UPDATE {{s}}.identity_sessions SET absolute_expires_at_ms = 99`,
      `UPDATE {{s}}.identity_users SET phone = '+989121110099'`,
      `INSERT INTO {{s}}.identity_memberships VALUES ('u_g', 't_2', 'owner', true)`,
      `UPDATE {{s}}.identity_migration_ledger SET checksum = 'x'`,
      `CREATE TABLE {{s}}.identity_extra (x int)`,
    ]) expect(await denied(st), st).toBe("42501");
    expect(await denied(`SELECT 1 FROM {{s}}.identity_challenges`)).toBeNull();
  });

  it("ضرورت: برداشتنِ هر حقِ قرارداد ⇒ verify همان را missing می‌گوید و عملیاتِ متناظرِ آداپتور با 42501 می‌شکند؛ apply برمی‌گرداند", async () => {
    const r = await rig();
    if (!r.can) return;
    expect((await r.run("apply")).exitCode).toBe(0);
    const app = r.asApp();
    const c = { id: "c_n", phoneKey: "pk", codeMac: "a".repeat(64), codeLength: 6, createdAt: 1, expiresAt: 9, attempts: 0, maxAttempts: 5, status: "active" as const, version: 1 };
    const s = { tokenHash: "d".repeat(64), userId: "u_n", createdAt: 1, lastSeenAt: 1, absoluteExpiresAt: 9, revokedAt: null };
    await r.q(`INSERT INTO {{s}}.identity_users (id, phone, created_at_ms) VALUES ('u_n', '+989121110022', 1)`);
    await r.q(`INSERT INTO {{s}}.identity_challenges (id, phone_key, code_mac, code_length, created_at_ms, expires_at_ms, attempts, max_attempts, status, version) VALUES ('c_n', 'pk', '${c.codeMac}', 6, 1, 9, 0, 5, 'active', 1)`);
    await r.q(`INSERT INTO {{s}}.identity_sessions (token_hash, user_id, created_at_ms, last_seen_at_ms, absolute_expires_at_ms, revoked_at_ms) VALUES ('${s.tokenHash}', 'u_n', 1, 1, 9, NULL)`);
    await r.q(`INSERT INTO {{s}}.identity_memberships VALUES ('u_n', 't_n', 'member', true)`);

    const code = (fn: () => Promise<unknown>): Promise<string | null> =>
      fn().then(
        (v) => (typeof v === "object" && v !== null && (v as { ok?: unknown }).ok === false ? "NOTOK" : null),
        (e: unknown) => (e as { error?: { pgCode?: string } }).error?.pgCode ?? "NOCODE",
      );
    type Case = Readonly<{ revoke: string; finding: string; op?: () => Promise<unknown>; breaks?: string }>;
    const cases: Case[] = [
      { revoke: "SELECT ON TABLE {{s}}.identity_migration_ledger", finding: "missing:identity_migration_ledger:SELECT", op: () => app.status(), breaks: "NOTOK" }, // status() پایگاه را نپرتاب می‌کند؛ ok:false می‌دهد
      { revoke: "SELECT ON TABLE {{s}}.identity_users", finding: "missing:identity_users:SELECT" },
      { revoke: "INSERT ON TABLE {{s}}.identity_users", finding: "missing:identity_users:INSERT", op: () => app.insertUserIfAbsent({ id: `u_${hex()}`, phone: `+9891211${Math.floor(10000 + Math.random() * 89999)}`, createdAt: 1 }) },
      { revoke: "SELECT ON TABLE {{s}}.identity_challenges", finding: "missing:identity_challenges:SELECT", op: () => app.findLatestChallenge("pk") },
      { revoke: "INSERT ON TABLE {{s}}.identity_challenges", finding: "missing:identity_challenges:INSERT", op: () => app.insertChallenge({ ...c, id: `c_${hex()}` }) },
      { revoke: "UPDATE (attempts) ON TABLE {{s}}.identity_challenges", finding: "missing:identity_challenges.attempts:UPDATE", op: () => app.swapChallenge(1, { ...c, attempts: 1, version: 2 }) },
      { revoke: "UPDATE (status) ON TABLE {{s}}.identity_challenges", finding: "missing:identity_challenges.status:UPDATE", op: () => app.swapChallenge(1, { ...c, attempts: 1, version: 2 }) },
      { revoke: "UPDATE (version) ON TABLE {{s}}.identity_challenges", finding: "missing:identity_challenges.version:UPDATE", op: () => app.swapChallenge(1, { ...c, attempts: 1, version: 2 }) },
      { revoke: "SELECT ON TABLE {{s}}.identity_sessions", finding: "missing:identity_sessions:SELECT", op: () => app.findSession(s.tokenHash) },
      { revoke: "INSERT ON TABLE {{s}}.identity_sessions", finding: "missing:identity_sessions:INSERT", op: () => app.insertSession({ ...s, tokenHash: hex().padEnd(64, "e") }) },
      { revoke: "UPDATE (last_seen_at_ms) ON TABLE {{s}}.identity_sessions", finding: "missing:identity_sessions.last_seen_at_ms:UPDATE", op: () => app.touchSession(s.tokenHash, 4) },
      { revoke: "UPDATE (revoked_at_ms) ON TABLE {{s}}.identity_sessions", finding: "missing:identity_sessions.revoked_at_ms:UPDATE", op: () => app.revokeSession(s.tokenHash, 5) },
      { revoke: "SELECT ON TABLE {{s}}.identity_memberships", finding: "missing:identity_memberships:SELECT", op: () => app.findMembership("u_n", "t_n") },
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
    // پوششِ قرارداد: برای هر حقِ جدولیِ قرارداد دقیقاً یک مورد هست (SELECT/INSERT جدول‌ها + ستون‌ها).
    const covered = new Set(cases.map((k) => k.finding));
    for (const t of CONTRACT_TABLES) {
      for (const p of RUNTIME_CONTRACT.tables[t].table) expect(covered.has(`missing:${t}:${p}`), `${t}:${p}`).toBe(true);
      for (const [, list] of Object.entries(RUNTIME_CONTRACT.tables[t].columns)) for (const col of list ?? []) expect(covered.has(`missing:${t}.${col}:UPDATE`), `${t}.${col}`).toBe(true);
    }
  });

  it("دقت: هر حقِ جدولیِ زیادی روی هر جدول (۷ حق) و CREATE روی شِما، تک‌تک دیده می‌شود؛ apply همه را می‌برد", async () => {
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

  it("دقتِ ستونی: UPDATE روی هر ستونِ غیرمجاز (جدول‌به‌جدول، ستون‌به‌ستون) تک‌تک دیده می‌شود؛ حقِ ستونیِ SELECT/INSERT/REFERENCES روی جدولِ فقط‌خواندنی هم؛ apply حقِ ستونی را هم می‌برد", async () => {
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
    expect(checked).toBeGreaterThanOrEqual(20);
    await r.q(`GRANT INSERT (role), REFERENCES (user_id) ON TABLE {{s}}.identity_memberships TO {{r}}`);
    expect((await r.run("verify")).report.findings).toEqual(["excess:identity_memberships.role:INSERT", "excess:identity_memberships.user_id:REFERENCES"]);
    // apply: حقِ ستونیِ زیاد (مستقیم) با REVOKE ALL ON ALL TABLES می‌رود.
    await r.q(`GRANT UPDATE (code_mac, expires_at_ms) ON TABLE {{s}}.identity_challenges TO {{r}}`);
    await r.q(`GRANT UPDATE (user_id) ON TABLE {{s}}.identity_sessions TO {{r}}`);
    const b = await r.run("apply");
    expect([b.exitCode, b.report.wrote, b.report.findings]).toEqual([0, true, undefined]);
    expect(await snapshot(r.admin, r.schema, r.role)).toMatchObject({ [`identity_challenges.code_mac:UPDATE`]: false, [`identity_sessions.user_id:UPDATE`]: false, [`identity_challenges.attempts:UPDATE`]: true });
  });

  it("حقِ از راهِ PUBLIC یا عضویتِ نقشِ دیگر دیده می‌شود و apply آن را نمی‌تواند ببرد ⇒ APPLY_FAILED (۶)", async () => {
    const r = await rig();
    if (!r.can) return;
    expect((await r.run("apply")).exitCode).toBe(0);
    await r.q(`GRANT DELETE ON TABLE {{s}}.identity_sessions TO PUBLIC`);
    try {
      const v = await r.run("verify");
      expect([v.exitCode, v.report.findings]).toEqual([5, ["excess:identity_sessions:DELETE"]]);
      const a = await r.run("apply");
      expect([a.exitCode, a.report.phase, a.report.findings, a.report.wrote]).toEqual([6, "verify", ["excess:identity_sessions:DELETE"], true]);
    } finally {
      await r.q(`REVOKE DELETE ON TABLE {{s}}.identity_sessions FROM PUBLIC`);
    }
    expect((await r.run("verify")).exitCode).toBe(0);

    const grp = await r.makeRole(`idgr_grp_${hex()}`, "NOLOGIN");
    await r.q(`GRANT UPDATE ON TABLE {{s}}.identity_users TO "${grp}"`);
    await r.q(`GRANT "${grp}" TO {{r}}`);
    const m = await r.run("verify");
    expect([m.exitCode, m.report.findings]).toEqual([5, ["excess:identity_users:UPDATE"]]);
    const a2 = await r.run("apply");
    expect([a2.exitCode, a2.report.code]).toEqual([6, "APPLY_FAILED"]);
    await r.q(`REVOKE "${grp}" FROM {{r}}`);
    expect((await r.run("verify")).exitCode).toBe(0);
  });

  it("رابطهٔ ناشناخته با حقِ جدولی یا فقط ستونی (نما/جدولِ اضافه) ⇒ unexpected_relation_access؛ apply آن را می‌برد", async () => {
    const r = await rig();
    if (!r.can) return;
    expect((await r.run("apply")).exitCode).toBe(0);
    await r.q(`CREATE TABLE {{s}}.identity_extra (a int, b int)`);
    expect((await r.run("verify")).exitCode).toBe(0); // بی‌حق ⇒ بی‌یافته
    await r.q(`GRANT SELECT (b) ON TABLE {{s}}.identity_extra TO {{r}}`);
    const v = await r.run("verify");
    expect([v.exitCode, v.report.findings]).toEqual([5, ["unexpected_relation_access"]]);
    expect(JSON.stringify(v.report)).not.toContain("identity_extra");
    const a = await r.run("apply");
    expect([a.exitCode, a.report.wrote]).toEqual([0, true]);
    await r.q(`CREATE VIEW {{s}}.identity_view AS SELECT 1 AS x`);
    await r.q(`GRANT SELECT ON {{s}}.identity_view TO {{r}}`);
    expect((await r.run("verify")).report.findings).toEqual(["unexpected_relation_access"]);
    expect((await r.run("apply")).exitCode).toBe(0);

    // دنبالهٔ ستونِ هویت: حقِ USAGE (nextval) در has_table_privilege نمی‌گنجد؛ ردیفِ SELECTِ دنباله آن را هم تا می‌کند.
    const seq = ((await r.admin.query("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relkind = 'S'", [r.schema])).rows[0] as { relname: string }).relname;
    for (const priv of ["USAGE", "SELECT", "UPDATE"]) {
      await r.q(`GRANT ${priv} ON SEQUENCE {{s}}."${seq}" TO {{r}}`);
      const v = await r.run("verify");
      expect([v.exitCode, v.report.findings], priv).toEqual([5, ["unexpected_relation_access"]]);
      const a = await r.run("apply");
      expect([a.exitCode, a.report.wrote], priv).toEqual([0, true]); // REVOKE ALL ON ALL SEQUENCES
    }
  });

  it("نقشِ ناموجود/خطرناک/مالک ⇒ ROLE_UNUSABLE (۸) و هیچ نوشتنی", async () => {
    const r = await rig();
    if (!r.can) return;
    const none = await r.run("apply", { role: `idgr_none_${hex()}` });
    expect([none.exitCode, none.report.findings]).toEqual([8, ["role_missing"]]);
    for (const [attr, finding] of [["CREATEDB", "role_createdb"], ["CREATEROLE", "role_createrole"], ["BYPASSRLS", "role_bypassrls"], ["REPLICATION", "role_replication"], ["SUPERUSER", "role_superuser"]] as const) {
      const danger = await r.makeRole(`idgr_dg_${hex()}`, `NOLOGIN ${attr}`);
      const out = await r.run("apply", { role: danger });
      expect([out.exitCode, out.report.findings, out.report.wrote], attr).toEqual([8, [finding], undefined]);
      expect((await snapshot(r.admin, r.schema, danger))["identity_users:SELECT"], attr).toBe(attr === "SUPERUSER"); // ابَرکاربر همیشه دارد؛ بقیه چیزی نگرفتند
    }
    await r.q(`ALTER TABLE {{s}}.identity_users OWNER TO {{r}}`);
    const own = await r.run("apply");
    expect([own.exitCode, own.report.findings, own.report.wrote]).toEqual([8, ["owner:identity_users"], undefined]);
    await r.q(`ALTER TABLE {{s}}.identity_users OWNER TO CURRENT_USER`);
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
      await old.q(`ALTER TABLE {{s}}.identity_challenges DROP COLUMN version CASCADE`);
      await old.q(`ALTER TABLE {{s}}.identity_sessions DROP COLUMN revoked_at_ms CASCADE`);
      const o = await old.run("apply");
      expect([o.exitCode, o.report.findings, o.report.wrote]).toEqual([3, ["column_missing:identity_challenges.version", "column_missing:identity_sessions.revoked_at_ms"], undefined]);
      expect((await snapshot(old.admin, old.schema, old.role))["schema:USAGE"]).toBe(false);
    }
  });

  it("همارزی با README: نقشِ بلوکِ GRANTِ مستند ≡ نقشِ apply در کاتالوگِ حقوقِ مؤثر؛ verify اولی را ۰ می‌بیند", async () => {
    const r = await rig();
    if (!r.can) return;
    const readmeRole = await r.makeRole(`idgr_doc_${hex()}`, "NOLOGIN");
    for (const st of README_BLOCK.replace(/\{\{schema\}\}/g, `"${r.schema}"`).replace(/\{\{role\}\}/g, `"${readmeRole}"`).split(";")) if (st.trim() !== "") await r.admin.query(st);
    expect((await r.run("apply")).exitCode).toBe(0);
    const viaReadme = await snapshot(r.admin, r.schema, readmeRole);
    const viaApply = await snapshot(r.admin, r.schema, r.role);
    expect(viaReadme).toEqual(viaApply);
    expect(Object.values(viaApply).filter(Boolean).length).toBeGreaterThan(20); // نقشه خالی نیست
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
