/**
 * حقوقِ کمترین‌امتیاز (README § استقرار): بلوکِ ```sql همان‌جا **خوانده و اجرا** می‌شود (مستند و آزمون یکی‌اند) و آداپتور با آن نقش
 * کلِ قراردادِ عملیاتی را می‌گذراند؛ کارهای ممنوع با 42501 رد می‌شوند. نقش NOLOGIN است و فقط با `SET LOCAL ROLE` درون تراکنش می‌نشینیم
 * (نیازی به رمز/pg_hba نیست)؛ در پایان `DROP OWNED` + `DROP ROLE`.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createPgIdentityStore } from "./store";
import { dbDescribe, openPgIdentityStore, type TestIdentityStore } from "./test-db";
import type { IdentityPgDatabase, PgIdentityStore } from "./types";

const README = readFileSync(join(__dirname, "README.md"), "utf8");
const block = /```sql\n([\s\S]*?)```/.exec(README)?.[1];

it("README یک بلوکِ sql با همهٔ جدول‌ها و بی‌DELETE/TRUNCATE/ALL/PUBLIC دارد", () => {
  expect(block).toBeDefined();
  const b = block as string;
  for (const t of ["identity_migration_ledger", "identity_users", "identity_challenges", "identity_sessions", "identity_memberships"]) expect(b).toContain(t);
  expect(b).not.toMatch(/DELETE|TRUNCATE|\bALL\b|PUBLIC|WITH GRANT|OWNER|SUPERUSER/i);
  expect([...b.matchAll(/\{\{role\}\}/g)].length).toBe(b.split("\n").filter((l) => l.trim() !== "").length);
});

dbDescribe("identity-store-pg · نقشِ برنامه با کمترین حقوق", () => {
  let h: TestIdentityStore;
  let role: string;
  let app: PgIdentityStore;
  beforeAll(async () => {
    h = await openPgIdentityStore();
    role = `identity_app_${randomBytes(4).toString("hex")}`;
    await h.pool.query(`CREATE ROLE "${role}" NOLOGIN`);
    for (const st of (block as string).replace(/\{\{schema\}\}/g, `"${h.schema}"`).replace(/\{\{role\}\}/g, `"${role}"`).split(";")) {
      if (st.trim() !== "") await h.pool.query(st);
    }
    const asApp: IdentityPgDatabase = {
      execute: (q) => h.db.execute(q),
      transaction: (fn, cfg) =>
        h.db.transaction(async (tx) => {
          await tx.execute(sql`SELECT set_config('role', ${role}, true)`);
          return fn(tx);
        }, cfg),
    };
    const made = createPgIdentityStore(asApp, { schema: h.schema });
    if (!made.ok) throw new Error("setup");
    app = made.value;
  });
  afterAll(async () => {
    await h.pool.query(`DROP OWNED BY "${role}"`);
    await h.pool.query(`DROP ROLE "${role}"`);
    await h.dispose();
  });
  const asRole = async (statement: string, params: readonly unknown[] = []): Promise<unknown> => {
    const c = await h.pool.connect();
    try {
      await c.query("BEGIN");
      await c.query(`SET LOCAL ROLE "${role}"`);
      await c.query(statement.split("{{s}}").join(`"${h.schema}"`), [...params]);
      await c.query("COMMIT");
      return null;
    } catch (e) {
      await c.query("ROLLBACK");
      return (e as { code?: string }).code;
    } finally {
      c.release();
    }
  };

  it("کلِ عملیاتِ پورت با نقشِ برنامه کار می‌کند (ورود، CAS، نشست، ابطال، عضویت)", async () => {
    const u = await app.insertUserIfAbsent({ id: "u_app", phone: "+989121110001", createdAt: 5 });
    expect(u).toEqual({ id: "u_app", phone: "+989121110001", createdAt: 5 });
    const c = { id: "c_app", phoneKey: "pk", codeMac: "a".repeat(64), codeLength: 6, createdAt: 1, expiresAt: 9, attempts: 0, maxAttempts: 5, status: "active" as const, version: 1 };
    await app.insertChallenge(c);
    expect(await app.swapChallenge(1, { ...c, attempts: 1, version: 2 })).toBe(true);
    expect(await app.swapChallenge(1, { ...c, attempts: 2, version: 2 })).toBe(false);
    expect(((await app.findLatestChallenge("pk")) as { attempts: number }).attempts).toBe(1);
    expect(await app.listChallengeTimes("pk", 0)).toEqual([1]);
    const s = { tokenHash: "b".repeat(64), userId: "u_app", createdAt: 1, lastSeenAt: 1, absoluteExpiresAt: 9, revokedAt: null };
    await app.insertSession(s);
    await app.touchSession(s.tokenHash, 4);
    await app.revokeSession(s.tokenHash, 5);
    expect(await app.revokeAllSessions("u_app", 6)).toBe(0);
    expect(await app.findSession(s.tokenHash)).toMatchObject({ lastSeenAt: 4, revokedAt: 5 });
    await h.raw(`INSERT INTO {{s}}.identity_memberships VALUES ('u_app', 't_1', 'member', true)`);
    expect(await app.findMembership("u_app", "t_1")).toMatchObject({ role: "member", active: true });
    expect((await app.status()).ok).toBe(true);
  });

  it("کارهای ممنوع با 42501 رد می‌شوند: DELETE، TRUNCATE، ویرایشِ ستون‌های ثابت/کاربر، نوشتنِ عضویت، DDL و برداشتنِ تریگر", async () => {
    const denied: ReadonlyArray<string> = [
      `DELETE FROM {{s}}.identity_sessions`,
      `DELETE FROM {{s}}.identity_challenges`,
      `DELETE FROM {{s}}.identity_users`,
      `TRUNCATE {{s}}.identity_challenges`,
      `UPDATE {{s}}.identity_challenges SET phone_key = 'zz'`,
      `UPDATE {{s}}.identity_challenges SET code_mac = '${"c".repeat(64)}'`,
      `UPDATE {{s}}.identity_challenges SET expires_at_ms = 99`,
      `UPDATE {{s}}.identity_sessions SET user_id = 'u_x'`,
      `UPDATE {{s}}.identity_sessions SET absolute_expires_at_ms = 99`,
      `UPDATE {{s}}.identity_users SET phone = '+989121110009'`,
      `INSERT INTO {{s}}.identity_memberships VALUES ('u_app', 't_2', 'owner', true)`,
      `UPDATE {{s}}.identity_memberships SET role = 'owner'`,
      `UPDATE {{s}}.identity_migration_ledger SET checksum = 'x'`,
      `DROP TRIGGER identity_challenges_guard ON {{s}}.identity_challenges`,
      `ALTER TABLE {{s}}.identity_sessions DISABLE TRIGGER identity_sessions_guard`,
      `CREATE TABLE {{s}}.identity_extra (x int)`,
    ];
    for (const st of denied) expect(await asRole(st), st).toBe("42501");
    expect(await asRole(`SELECT 1 FROM {{s}}.identity_challenges`)).toBeNull(); // خواندنِ مجاز
  });

  it("کنترلِ منفی: با پس‌گرفتنِ یک حق، همان آداپتور با 42501 می‌شکند (پس آزمونِ بالا واقعاً با نقشِ برنامه اجرا شده است)", async () => {
    await h.pool.query(`REVOKE INSERT ON "${h.schema}".identity_sessions FROM "${role}"`);
    const f = await app.insertSession({ tokenHash: "e".repeat(64), userId: "u_app", createdAt: 1, lastSeenAt: 1, absoluteExpiresAt: 9, revokedAt: null }).then(
      () => null,
      (e: unknown) => (e as { error?: { pgCode?: string } }).error?.pgCode,
    );
    expect(f).toBe("42501");
  });
});
