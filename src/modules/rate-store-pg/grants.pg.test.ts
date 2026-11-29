/**
 * حقوقِ کمترین‌امتیاز (README § استقرار): بلوکِ ```sql همان‌جا **خوانده و اجرا** می‌شود (مستند و آزمون یکی‌اند) و آداپتور با آن نقش
 * کلِ قراردادِ عملیاتی را می‌گذراند؛ کارهای ممنوع با 42501 رد می‌شوند. نقش NOLOGIN است و فقط با `SET LOCAL ROLE` درون تراکنش می‌نشینیم؛
 * در پایان `DROP OWNED` + `DROP ROLE`.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { createPgRateStore } from "./store";
import { dbDescribe, openPgRateStore, type TestRateStore } from "./test-kit";
import type { PgRateStore, RatePgDatabase } from "./types";

const README = readFileSync(join(__dirname, "README.md"), "utf8");
const block = /```sql\n([\s\S]*?)```/.exec(README)?.[1];

it("README یک بلوکِ sql دارد که هر خطش یک دستورِ GRANT با {{role}} است", () => {
  expect(block).toBeDefined();
  const lines = (block as string).split("\n").filter((l) => l.trim() !== "");
  expect(lines.length).toBeGreaterThanOrEqual(4);
  for (const l of lines) expect(l).toMatch(/^GRANT .* TO \{\{role\}\};$/);
});

dbDescribe("rate-store-pg · نقشِ برنامه با کمترین حقوق", () => {
  let h: TestRateStore;
  let role: string;
  let app: PgRateStore;
  beforeAll(async () => {
    h = await openPgRateStore();
    role = `rate_app_${randomBytes(4).toString("hex")}`;
    await h.pool.query(`CREATE ROLE "${role}" NOLOGIN`);
    for (const st of (block as string).replace(/\{\{schema\}\}/g, `"${h.schema}"`).replace(/\{\{role\}\}/g, `"${role}"`).split(";")) {
      if (st.trim() !== "") await h.pool.query(st);
    }
    const asApp: RatePgDatabase = {
      execute: (q) => h.db.execute(q),
      transaction: (fn, cfg) =>
        h.db.transaction(async (tx) => {
          await tx.execute(sql`SELECT set_config('role', ${role}, true)`);
          return fn(tx);
        }, cfg),
    };
    const made = createPgRateStore(asApp, { clock: h.clock, schema: h.schema });
    if (!made.ok) throw new Error("setup");
    app = made.value;
  });
  afterAll(async () => {
    try {
      await h.pool.query(`DROP OWNED BY "${role}"`);
      await h.pool.query(`DROP ROLE IF EXISTS "${role}"`);
    } finally {
      await h.dispose();
    }
  });

  const asRole = async (statement: string): Promise<void> => {
    const c = await h.pool.connect();
    try {
      await c.query("BEGIN");
      await c.query(`SET LOCAL ROLE "${role}"`);
      await c.query(statement.split("{{s}}").join(`"${h.schema}"`));
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release();
    }
  };

  it("کلِ قراردادِ عملیاتی با همین حقوق کار می‌کند: read، swap (هر دو مسیر)، purgeExpired", async () => {
    const t0 = h.clock.now();
    expect(await app.read("rl1|g|a")).toBeNull();
    expect(await app.swap("rl1|g|a", null, 1, t0 + 10)).toBe(true);
    expect(await app.swap("rl1|g|a", 1, 2, t0 + 10)).toBe(true);
    expect(await app.read("rl1|g|a")).toBe(2);
    h.clock.set(t0 + 20);
    expect(await app.swap("rl1|g|a", null, 3, t0 + 1000)).toBe(true); // ON CONFLICT DO UPDATE (نیازمندِ UPDATE ستونی + SELECT)
    expect(await app.purgeExpired()).toBe(0);
    await app.swap("rl1|g|b", null, 1, t0 + 25);
    h.clock.set(t0 + 30);
    expect(await app.purgeExpired()).toBe(1);
    expect(await app.status()).toMatchObject({ ok: true, value: { ready: true } });
    h.clock.set(t0);
  });

  it.each([
    ["TRUNCATE", `TRUNCATE {{s}}.rate_state`],
    ["UPDATE ستونِ کلید", `UPDATE {{s}}.rate_state SET key = 'z'`],
    ["DROP TABLE", `DROP TABLE {{s}}.rate_state`],
    ["ALTER TABLE", `ALTER TABLE {{s}}.rate_state DISABLE TRIGGER ALL`],
    ["نوشتن در دفتر", `INSERT INTO {{s}}.rate_migration_ledger (name, checksum) VALUES ('x','y')`],
    ["حذفِ دفتر", `DELETE FROM {{s}}.rate_migration_ledger`],
    ["ساختنِ جدول", `CREATE TABLE {{s}}.evil (a int)`],
    ["ساختنِ شِما", `CREATE SCHEMA evil_rate_schema`],
  ])("ممنوع: %s ⇒ 42501", async (_n, statement) => {
    await expect(asRole(statement)).rejects.toMatchObject({ code: "42501" });
  });
});
