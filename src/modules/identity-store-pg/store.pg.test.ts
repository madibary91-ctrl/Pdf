/**
 * آزمون‌های PostgreSQL واقعیِ آداپتور هویت (قراردادِ مشترکِ پورت در tooling/identity-store-pg-contract.pg.test.ts و سرتاسریِ سرویس
 * روی PG در tooling/identity-store-pg-service.pg.test.ts است). همه‌جا شِمای یک‌بارمصرف؛ بدونِ پایگاه رد می‌شوند (دروازهٔ صفر-رد قرمزشان می‌کند).
 */
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChallengeRecord, SessionRecord } from "@/modules/identity";
import { IdentityPgFailure } from "./errors";
import { dbDescribe, openPgIdentityStore, type TestIdentityStore } from "./test-db";
import type { IdentityPgDatabase } from "./types";

const H = "a".repeat(64);
const PK = "p".repeat(64);
const MAX = Number.MAX_SAFE_INTEGER;
let seq = 0;
const nid = (p: string): string => `${p}_${(seq += 1)}_${"x".repeat(8)}`;
const hex = (): string => (seq += 1).toString(16).padStart(64, "0");
const chal = (o: Partial<ChallengeRecord> = {}): ChallengeRecord => ({ id: nid("c"), phoneKey: PK, codeMac: H, codeLength: 6, createdAt: 1000, expiresAt: 121_000, attempts: 0, maxAttempts: 5, status: "active", version: 1, ...o });
const sess = (o: Partial<SessionRecord> = {}): SessionRecord => ({ tokenHash: hex(), userId: "u_1", createdAt: 1000, lastSeenAt: 1000, absoluteExpiresAt: 1_000_000, revokedAt: null, ...o });
const isFailure = (e: unknown): e is IdentityPgFailure => e instanceof IdentityPgFailure;
async function failureOf(p: Promise<unknown>): Promise<IdentityPgFailure> {
  try {
    await p;
  } catch (e) {
    if (isFailure(e)) return e;
    throw e;
  }
  throw new Error("expected failure");
}
const pgCodeOf = async (p: Promise<unknown>): Promise<unknown> => {
  try {
    await p;
  } catch (e) {
    return (e as { code?: unknown }).code;
  }
  return null;
};

/** پایگاهِ شمارنده: هر `execute`/`transaction` را می‌شمارد (آزمونِ «پیش از هر رفت‌وبرگشت رد می‌شود»). */
function counting(db: IdentityPgDatabase): { db: IdentityPgDatabase; calls: () => number } {
  let n = 0;
  return {
    calls: () => n,
    db: {
      execute: (q) => {
        n += 1;
        return db.execute(q);
      },
      transaction: (fn, cfg) => {
        n += 1;
        return db.transaction(fn, cfg);
      },
    },
  };
}

dbDescribe("identity-store-pg · مهاجرت، وضعیت و نگهبانِ آمادگی", () => {
  const opened: TestIdentityStore[] = [];
  const open = async (o: Parameters<typeof openPgIdentityStore>[0] = {}): Promise<TestIdentityStore> => {
    const h = await openPgIdentityStore(o);
    opened.push(h);
    return h;
  };
  afterAll(async () => {
    for (const h of opened) await h.dispose();
  });

  it("پس از migrate: status آماده، یک مهاجرتِ اعمال‌شده و بی‌مشکل؛ migrate دوباره idempotent", async () => {
    const h = await open();
    const s = await h.store.status();
    expect(s).toEqual({ ok: true, value: { schemaExists: true, applied: ["0001_init"], pending: [], problems: [], ready: true } });
    const again = await h.store.migrate();
    expect(again).toEqual({ ok: true, value: { applied: [], alreadyApplied: ["0001_init"] } });
  });

  it("migrateِ هم‌زمانِ پنج فرایند: همه موفق، مهاجرت دقیقاً یک‌بار اعمال می‌شود", async () => {
    const h = await open({ migrate: false });
    const stores = await Promise.all([1, 2, 3, 4].map(() => h.reopen()));
    const results = await Promise.all([h.store, ...stores.map((s) => s.store)].map((s) => s.migrate()));
    expect(results.every((r) => r.ok)).toBe(true);
    const applied = results.flatMap((r) => (r.ok ? r.value.applied : []));
    expect(applied).toEqual(["0001_init"]);
    for (const s of stores) await s.close();
  });

  it("شِما نیست: migrate و هر عملیات NOT_MIGRATED؛ شِما ساخته نمی‌شود", async () => {
    const h = await open({ create: false, migrate: false });
    const m = await h.store.migrate();
    expect(m).toMatchObject({ ok: false, error: { code: "NOT_MIGRATED" } });
    expect((await failureOf(h.store.findSession(H))).error.code).toBe("NOT_MIGRATED");
    expect(await h.store.status()).toMatchObject({ ok: true, value: { schemaExists: false, ready: false } });
    const found = await h.pool.query("SELECT 1 FROM pg_namespace WHERE nspname = $1", [h.schema]);
    expect(found.rowCount).toBe(0);
  });

  it("شِما هست ولی مهاجرت‌نشده: status معلق می‌گوید و عملیات NOT_MIGRATED است", async () => {
    const h = await open({ migrate: false });
    expect(await h.store.status()).toMatchObject({ ok: true, value: { schemaExists: true, pending: ["0001_init"], ready: false } });
    expect((await failureOf(h.store.insertUserIfAbsent({ id: "u_x", phone: "+989121234567", createdAt: 1 }))).error.code).toBe("NOT_MIGRATED");
  });

  it("checksumِ دست‌کاری‌شده: عملیات، status و migrate هر سه MIGRATION_TAMPERED", async () => {
    const h = await open();
    await h.raw(`UPDATE {{s}}.identity_migration_ledger SET checksum = 'deadbeef'`);
    const fresh = await h.reopen();
    expect((await failureOf(fresh.store.findSession(H))).error.code).toBe("MIGRATION_TAMPERED");
    expect(await fresh.store.status()).toMatchObject({ ok: false, error: { code: "MIGRATION_TAMPERED" } });
    expect(await fresh.store.migrate()).toMatchObject({ ok: false, error: { code: "MIGRATION_TAMPERED" } });
    await fresh.close();
  });

  it("مهاجرتِ ناشناختهٔ پایگاه (از نسخهٔ جدیدتر) ⇒ MIGRATION_UNKNOWN", async () => {
    const h = await open();
    await h.raw(`INSERT INTO {{s}}.identity_migration_ledger (name, checksum) VALUES ('9999_future', 'x')`);
    const fresh = await h.reopen();
    expect((await failureOf(fresh.store.findSession(H))).error.code).toBe("MIGRATION_UNKNOWN");
    await fresh.close();
  });

  it("تریگرِ حذف‌شده/خاموش: status مشکل می‌گوید و نمونهٔ تازه حتی خواندن را رد می‌کند (UNSAFE_SESSION)", async () => {
    const h = await open();
    await h.raw(`DROP TRIGGER identity_challenges_guard ON {{s}}.identity_challenges`);
    await h.raw(`ALTER TABLE {{s}}.identity_sessions DISABLE TRIGGER identity_sessions_guard`);
    const s = await h.store.status();
    expect(s).toMatchObject({ ok: true, value: { ready: false } });
    const problems = s.ok ? s.value.problems : [];
    expect(problems).toContain("تریگر identity_challenges_guard نیست.");
    expect(problems).toContain("تریگر identity_sessions_guard فعال نیست.");
    const fresh = await h.reopen();
    expect((await failureOf(fresh.store.findSession(H))).error.code).toBe("UNSAFE_SESSION");
    expect((await failureOf(fresh.store.insertChallenge(chal()))).error.code).toBe("UNSAFE_SESSION");
    await fresh.close();
  });

  it("قیدِ حذف‌شده یا اعتبارسنجی‌نشده (NOT VALID) در status دیده می‌شود", async () => {
    const h = await open();
    await h.raw(`ALTER TABLE {{s}}.identity_users DROP CONSTRAINT identity_users_phone_ck`);
    await h.raw(`ALTER TABLE {{s}}.identity_users ADD CONSTRAINT identity_users_phone_ck CHECK (phone ~ '^[+0-9]+$') NOT VALID`);
    await h.raw(`ALTER TABLE {{s}}.identity_sessions DROP CONSTRAINT identity_sessions_time_ck`);
    const s = await h.store.status();
    const problems = s.ok ? s.value.problems : [];
    expect(problems).toContain("قید identity_users_phone_ck اعتبارسنجی نشده است.");
    expect(problems).toContain("قید identity_sessions_time_ck نیست.");
    expect(s).toMatchObject({ ok: true, value: { ready: false } });
  });

  it("نوشتن در جلسهٔ session_replication_role=replica (تریگرها اجرا نمی‌شوند) بسته است؛ خواندن آزاد", async () => {
    const h = await open();
    const replica: IdentityPgDatabase = {
      execute: (q) => h.db.execute(q),
      transaction: (fn, cfg) =>
        h.db.transaction(async (tx) => {
          await tx.execute(sql`SET LOCAL session_replication_role = 'replica'`);
          return fn(tx);
        }, cfg),
    };
    const { createPgIdentityStore } = await import("./store");
    const made = createPgIdentityStore(replica, { schema: h.schema });
    if (!made.ok) throw new Error("setup");
    expect(await made.value.findSession(H)).toBeNull();
    expect((await failureOf(made.value.insertSession(sess()))).error.code).toBe("UNSAFE_SESSION");
    expect((await failureOf(made.value.revokeAllSessions("u_1", 5))).error.code).toBe("UNSAFE_SESSION");
  });

  it("migrate() روی پایگاهِ ناسالم شکست می‌خورد (UNSAFE_SESSION، بی‌اثر) و نمونه دوباره آمادگی را می‌سنجد", async () => {
    const h = await open();
    expect(await h.store.findSession(H)).toBeNull();
    await h.raw(`ALTER TABLE {{s}}.identity_users DISABLE TRIGGER identity_users_immutable`);
    expect(await h.store.findSession(H)).toBeNull(); // نمونه‌ای که یک‌بار آماده دیده شد تا migrate/نمونهٔ تازه همان را می‌ماند (محدودیتِ مستند)
    const m = await h.store.migrate();
    expect(m).toMatchObject({ ok: false, error: { code: "UNSAFE_SESSION" } });
    expect((await failureOf(h.store.findSession(H))).error.code).toBe("UNSAFE_SESSION");
  });
});

dbDescribe("identity-store-pg · ناورداهای خودِ پایگاه (تریگر و CHECK)", () => {
  let h: TestIdentityStore;
  beforeAll(async () => {
    h = await openPgIdentityStore();
  });
  afterAll(async () => {
    await h.dispose();
  });

  const consumed = async (): Promise<ChallengeRecord> => {
    const c = chal({ attempts: 1 });
    await h.store.insertChallenge(c);
    const next = { ...c, status: "consumed" as const, version: 2 };
    expect(await h.store.swapChallenge(1, next)).toBe(true);
    return next;
  };

  it("چالشِ پایانی (consumed) هرگز تغییر نمی‌کند، حتی با SQL خام", async () => {
    const c = await consumed();
    expect(await pgCodeOf(h.raw(`UPDATE {{s}}.identity_challenges SET status = 'active', version = 3 WHERE id = $1`, [c.id]))).toBe("23000");
    expect(await pgCodeOf(h.raw(`UPDATE {{s}}.identity_challenges SET attempts = 2, version = 3 WHERE id = $1`, [c.id]))).toBe("23000");
  });

  it("چالشِ قفل‌شده/باطل هم پایانی است و از مسیرِ پورت رد می‌شود با خطای پایگاه (نه true/false)", async () => {
    const c = chal({ attempts: 4 });
    await h.store.insertChallenge(c);
    const locked = { ...c, attempts: 5, status: "locked" as const, version: 2 };
    expect(await h.store.swapChallenge(1, locked)).toBe(true);
    const f = await failureOf(h.store.swapChallenge(2, { ...locked, status: "active" as const, version: 3 }));
    expect(f.error).toMatchObject({ code: "DB_ERROR", pgCode: "23000" });
    const v = chal();
    await h.store.insertChallenge(v);
    expect(await h.store.swapChallenge(1, { ...v, status: "void" as const, version: 2 })).toBe(true);
    expect((await failureOf(h.store.swapChallenge(2, { ...v, status: "consumed" as const, version: 3 }))).error.pgCode).toBe("23000");
  });

  it("ستون‌های هویتیِ چالش ثابت‌اند و version دقیقاً +۱ و attempts نزولی نیست (SQL خام)", async () => {
    const c = chal({ attempts: 2 });
    await h.store.insertChallenge(c);
    const upd = (set: string): Promise<unknown> => h.raw(`UPDATE {{s}}.identity_challenges SET ${set} WHERE id = $1`, [c.id]);
    for (const set of [
      "phone_key = 'zzz', version = 2",
      `code_mac = '${"b".repeat(64)}', version = 2`,
      "code_length = 7, version = 2",
      "created_at_ms = 5, version = 2",
      "expires_at_ms = 999999999, version = 2",
      "max_attempts = 9, version = 2",
      "id = 'other_id', version = 2",
      "version = 3",
      "version = 1",
      "attempts = 1, version = 2",
    ]) {
      expect(await pgCodeOf(upd(set)), set).toBe("23000");
    }
    expect(await pgCodeOf(upd("attempts = 3, version = 2"))).toBeNull(); // رشدِ مجاز
  });

  it("نشست: ستون‌های هویتی ثابت، ابطال برگشت‌ناپذیر و بی‌مهرِ دوباره؛ last_seen آزاد", async () => {
    const s = sess();
    await h.store.insertSession(s);
    const upd = (set: string): Promise<unknown> => h.raw(`UPDATE {{s}}.identity_sessions SET ${set} WHERE token_hash = $1`, [s.tokenHash]);
    expect(await pgCodeOf(upd("user_id = 'u_2'"))).toBe("23000");
    expect(await pgCodeOf(upd("created_at_ms = 1"))).toBe("23000");
    expect(await pgCodeOf(upd("absolute_expires_at_ms = 5000000"))).toBe("23000");
    expect(await pgCodeOf(upd("last_seen_at_ms = 7"))).toBeNull();
    await h.store.revokeSession(s.tokenHash, 600);
    expect(await pgCodeOf(upd("revoked_at_ms = NULL"))).toBe("23000");
    expect(await pgCodeOf(upd("revoked_at_ms = 700"))).toBe("23000");
    expect(await pgCodeOf(upd("last_seen_at_ms = 9"))).toBeNull();
    const row = (await h.raw(`SELECT revoked_at_ms::text AS r FROM {{s}}.identity_sessions WHERE token_hash = $1`, [s.tokenHash]))[0];
    expect(row).toEqual({ r: "600" });
  });

  it("کاربر ویرایش نمی‌شود؛ هیچ جدولی TRUNCATE نمی‌شود", async () => {
    await h.store.insertUserIfAbsent({ id: nid("u"), phone: "+989129990001", createdAt: 5 });
    expect(await pgCodeOf(h.raw(`UPDATE {{s}}.identity_users SET phone = '+989129990002' WHERE phone = '+989129990001'`))).toBe("23000");
    for (const t of ["users", "challenges", "sessions", "memberships"]) {
      expect(await pgCodeOf(h.raw(`TRUNCATE {{s}}.identity_${t}`)), t).toBe("23000");
    }
  });

  it("CHECKها دادهٔ نامعتبرِ مسیرهای دیگر را رد می‌کنند (۲۳۵۱۴)", async () => {
    const A = "a".repeat(64);
    const bad: ReadonlyArray<readonly [string, string]> = [
      ["users", `('u_1', '09121234567', 1)`],
      ["users", `('bad id', '+989121234567', 1)`],
      ["users", `('u_1', '+989121234567', -1)`],
      ["challenges", `(DEFAULT, 'c1', 'p', '${A}', 6, 1, 2, 0, 5, 'weird', 1)`],
      ["challenges", `(DEFAULT, 'c2', 'p', 'ZZ', 6, 1, 2, 0, 5, 'active', 1)`],
      ["challenges", `(DEFAULT, 'c3', 'p', '${A}', 3, 1, 2, 0, 5, 'active', 1)`],
      ["challenges", `(DEFAULT, 'c4', 'p', '${A}', 6, 1, 2, 6, 5, 'active', 1)`],
      ["challenges", `(DEFAULT, 'c5', 'p', '${A}', 6, 5, 2, 0, 5, 'active', 1)`],
      ["challenges", `(DEFAULT, 'c6', 'p', '${A}', 6, 1, 2, 0, 5, 'active', 0)`],
      ["challenges", `(DEFAULT, 'c7', 'p q', '${A}', 6, 1, 2, 0, 5, 'active', 1)`],
      ["sessions", `('XYZ', 'u_1', 1, 1, 2, NULL)`],
      ["sessions", `('${A}', 'u_1', 5, 5, 2, NULL)`],
      ["sessions", `('${A}', 'u_1', 1, 1, 2, -3)`],
      ["memberships", `('u_1', 't_1', 'bad role', true)`],
      ["memberships", `('u_1', '', 'member', true)`],
    ];
    for (const [t, values] of bad) expect(await pgCodeOf(h.raw(`INSERT INTO {{s}}.identity_${t} VALUES ${values}`)), `${t} ${values}`).toBe("23514");
  });

  it("یکتایی: شمارهٔ تکراری و نشستِ تکراری و چالشِ تکراری رد می‌شوند (۲۳۵۰۵)", async () => {
    await h.store.insertUserIfAbsent({ id: nid("u"), phone: "+989128880001", createdAt: 1 });
    expect(await pgCodeOf(h.raw(`INSERT INTO {{s}}.identity_users VALUES ('u_other', '+989128880001', 1)`))).toBe("23505");
    const s = sess();
    await h.store.insertSession(s);
    const f = await failureOf(h.store.insertSession({ ...s, lastSeenAt: 5 }));
    expect(f.error).toMatchObject({ code: "DB_ERROR", pgCode: "23505" });
    const c = chal();
    await h.store.insertChallenge(c);
    expect((await failureOf(h.store.insertChallenge(c))).error.pgCode).toBe("23505");
  });
});

dbDescribe("identity-store-pg · رفتارِ ذخیره روی PostgreSQL", () => {
  let h: TestIdentityStore;
  beforeAll(async () => {
    h = await openPgIdentityStore({ poolSize: 20 });
  });
  afterAll(async () => {
    await h.dispose();
  });

  it("swapChallenge: نسخهٔ کهنه false؛ ستون ثابتِ ناهمخوان false؛ version غیر +۱ false بی‌رفت‌وبرگشت", async () => {
    const c = chal();
    await h.store.insertChallenge(c);
    expect(await h.store.swapChallenge(7, { ...c, attempts: 1, version: 8 })).toBe(false);
    expect(await h.store.swapChallenge(1, { ...c, codeMac: "c".repeat(64), attempts: 1, version: 2 })).toBe(false);
    expect(await h.store.swapChallenge(1, { ...c, phoneKey: "other", attempts: 1, version: 2 })).toBe(false);
    expect(await h.store.swapChallenge(1, { ...c, expiresAt: c.expiresAt + 1, attempts: 1, version: 2 })).toBe(false);
    const spy = counting(h.db);
    const { createPgIdentityStore } = await import("./store");
    const made = createPgIdentityStore(spy.db, { schema: h.schema });
    if (!made.ok) throw new Error("setup");
    expect(await made.value.swapChallenge(1, { ...c, attempts: 1, version: 3 })).toBe(false);
    expect(await made.value.swapChallenge(1, { ...c, attempts: 1, version: 1 })).toBe(false);
    expect(spy.calls()).toBe(0);
    const row = (await h.raw(`SELECT version::text AS v, attempts FROM {{s}}.identity_challenges WHERE id = $1`, [c.id]))[0];
    expect(row).toEqual({ v: "1", attempts: 0 }); // هیچ‌کدام اعمال نشد
  });

  it("رقابتِ ۲۵ نویسندهٔ هم‌زمان روی یک نسخه: دقیقاً یک برنده و ردیفِ نهایی همان", async () => {
    const c = chal();
    await h.store.insertChallenge(c);
    const results = await Promise.all(Array.from({ length: 25 }, (_, i) => h.store.swapChallenge(1, { ...c, attempts: (i % 5) + 1, version: 2 })));
    expect(results.filter(Boolean)).toHaveLength(1);
    const row = (await h.raw(`SELECT version::text AS v FROM {{s}}.identity_challenges WHERE id = $1`, [c.id]))[0];
    expect(row).toEqual({ v: "2" });
  });

  it("رقابتِ ۲۵ ثبت‌نامِ هم‌زمانِ یک شماره: یک کاربر و همه رکوردِ برنده را می‌گیرند", async () => {
    const phone = "+989127770001";
    const out = await Promise.all(Array.from({ length: 25 }, (_, i) => h.store.insertUserIfAbsent({ id: `u_race_${i}`, phone, createdAt: i })));
    const ids = new Set(out.map((u) => (u as { id: string }).id));
    expect(ids.size).toBe(1);
    expect((await h.raw(`SELECT count(*)::int AS n FROM {{s}}.identity_users WHERE phone = $1`, [phone]))[0]).toEqual({ n: 1 });
    expect(await h.store.findUserByPhone(phone)).toEqual(out[0]);
  });

  it("findLatestChallenge آخرین «درج‌شده» است (نه بزرگ‌ترین createdAt)؛ listChallengeTimes سقفِ ۱۰۰۰ و تازه‌ترین‌ها", async () => {
    const key = "q".repeat(40);
    await h.store.insertChallenge(chal({ phoneKey: key, createdAt: 9000, id: "late_created" }));
    await h.store.insertChallenge(chal({ phoneKey: key, createdAt: 10, id: "later_inserted" }));
    expect(((await h.store.findLatestChallenge(key)) as ChallengeRecord).id).toBe("later_inserted");
    const bulk = "r".repeat(40);
    await h.raw(
      `INSERT INTO {{s}}.identity_challenges (id, phone_key, code_mac, code_length, created_at_ms, expires_at_ms, attempts, max_attempts, status, version)
       SELECT 'bulk_' || n, $1, '${H}', 6, n, n + 10, 0, 5, 'void', 1 FROM generate_series(1, 1005) AS n`,
      [bulk],
    );
    const times = (await h.store.listChallengeTimes(bulk, -5)) as readonly number[];
    expect(times).toHaveLength(1000);
    expect(Math.max(...times)).toBe(1005);
    expect(Math.min(...times)).toBe(6);
  });

  it("زمان‌های نزدیکِ ۲^۵۳−۱ بدونِ از دست رفتنِ دقت رفت‌وبرگشت می‌شوند؛ sinceِ منفی مجاز", async () => {
    const key = "s".repeat(40);
    const c = chal({ phoneKey: key, createdAt: MAX - 5, expiresAt: MAX });
    await h.store.insertChallenge(c);
    expect(await h.store.findLatestChallenge(key)).toEqual(c);
    expect(await h.store.listChallengeTimes(key, MAX - 6)).toEqual([MAX - 5]);
    expect(await h.store.listChallengeTimes(key, MAX - 5)).toEqual([]);
    const s = sess({ createdAt: MAX - 9, lastSeenAt: MAX - 3, absoluteExpiresAt: MAX, revokedAt: MAX - 1 });
    await h.store.insertSession(s);
    expect(await h.store.findSession(s.tokenHash)).toEqual(s);
  });

  it("عضویت: نقشِ ناشناخته و غیرفعال بی‌دست‌کاری برمی‌گردد (تصمیم با authz است)؛ نبودن ⇒ null", async () => {
    await h.raw(`INSERT INTO {{s}}.identity_memberships VALUES ('u_m', 't_a', 'custom.role:x', false), ('u_m', 't_b', 'owner', true)`);
    expect(await h.store.findMembership("u_m", "t_a")).toEqual({ userId: "u_m", tenantId: "t_a", role: "custom.role:x", active: false });
    expect(await h.store.findMembership("u_m", "t_b")).toEqual({ userId: "u_m", tenantId: "t_b", role: "owner", active: true });
    expect(await h.store.findMembership("u_m", "t_c")).toBeNull();
    expect(await h.store.findMembership("u_other", "t_a")).toBeNull();
  });

  it("نشست: revokeAll فقط نشست‌های زندهٔ همان کاربر؛ touch/revoke ناشناخته بی‌اثر", async () => {
    const u = nid("u");
    const a = sess({ userId: u });
    const b = sess({ userId: u });
    const other = sess({ userId: nid("u") });
    for (const s of [a, b, other]) await h.store.insertSession(s);
    await h.store.revokeSession(a.tokenHash, 50);
    expect(await h.store.revokeAllSessions(u, 60)).toBe(1);
    expect(await h.store.revokeAllSessions(u, 70)).toBe(0);
    expect((await h.store.findSession(a.tokenHash)) as SessionRecord).toMatchObject({ revokedAt: 50 });
    expect((await h.store.findSession(b.tokenHash)) as SessionRecord).toMatchObject({ revokedAt: 60 });
    expect((await h.store.findSession(other.tokenHash)) as SessionRecord).toMatchObject({ revokedAt: null });
    await h.store.touchSession("0".repeat(64), 5);
    await h.store.revokeSession("0".repeat(64), 5);
  });

  it("ردیفِ خرابِ پایگاه شکست‌بسته می‌شود (CORRUPT_DATA)، نه رکوردِ حدسی", async () => {
    const x = await openPgIdentityStore();
    try {
      expect(await x.store.findSession(H)).toBeNull(); // نگهبانِ آمادگی همین‌جا یک‌بار می‌گذرد
      await x.raw(`ALTER TABLE {{s}}.identity_sessions DROP CONSTRAINT identity_sessions_time_ck`);
      await x.raw(`ALTER TABLE {{s}}.identity_challenges DROP CONSTRAINT identity_challenges_status_ck`);
      await x.raw(`INSERT INTO {{s}}.identity_sessions VALUES ('${"d".repeat(64)}', 'u_1', 1, -5, 9, NULL)`);
      await x.raw(`INSERT INTO {{s}}.identity_challenges (id, phone_key, code_mac, code_length, created_at_ms, expires_at_ms, attempts, max_attempts, status, version) VALUES ('weird_1', 'wk', '${H}', 6, 1, 2, 0, 5, 'weird', 1)`);
      expect((await failureOf(x.store.findSession("d".repeat(64)))).error.code).toBe("CORRUPT_DATA");
      expect((await failureOf(x.store.findLatestChallenge("wk"))).error.code).toBe("CORRUPT_DATA");
    } finally {
      await x.dispose();
    }
  });

  it("مرزِ ورودی: آرگومان/رکوردِ بدشکل پیش از هر رفت‌وبرگشت INVALID_RECORD است", async () => {
    const spy = counting(h.db);
    const { createPgIdentityStore } = await import("./store");
    const made = createPgIdentityStore(spy.db, { schema: h.schema });
    if (!made.ok) throw new Error("setup");
    const s = made.value;
    const c = chal();
    const badChallenges: unknown[] = [
      null,
      "x",
      [],
      { ...c, id: "" },
      { ...c, id: undefined },
      { ...c, codeLength: 6.5 },
      { ...c, attempts: -1 },
      { ...c, version: Number.NaN },
      { ...c, createdAt: MAX + 2 },
      { ...c, status: "bogus" },
      { ...c, codeMac: 5 },
      Object.create(c), // ویژگی‌های ارثی پذیرفته نمی‌شود
    ];
    for (const bad of badChallenges) expect((await failureOf(s.insertChallenge(bad as ChallengeRecord))).error.code).toBe("INVALID_RECORD");
    const sn = sess();
    for (const bad of [{ ...sn, revokedAt: undefined }, { ...sn, lastSeenAt: 1.5 }, { ...sn, tokenHash: 7 }, { ...sn, userId: "" }, Object.create(sn)]) {
      expect((await failureOf(s.insertSession(bad as unknown as SessionRecord))).error.code).toBe("INVALID_RECORD");
    }
    for (const bad of [{ id: "u", phone: 5, createdAt: 1 }, { id: "u", phone: "+989121234567", createdAt: -1 }, null]) {
      expect((await failureOf(s.insertUserIfAbsent(bad as never))).error.code).toBe("INVALID_RECORD");
    }
    for (const bad of [5, null, undefined, {}]) {
      expect((await failureOf(s.findUserByPhone(bad as never))).error.code).toBe("INVALID_RECORD");
      expect((await failureOf(s.findSession(bad as never))).error.code).toBe("INVALID_RECORD");
      expect((await failureOf(s.findLatestChallenge(bad as never))).error.code).toBe("INVALID_RECORD");
    }
    expect((await failureOf(s.swapChallenge(1.5, c))).error.code).toBe("INVALID_RECORD");
    expect((await failureOf(s.touchSession(H, -1))).error.code).toBe("INVALID_RECORD");
    expect((await failureOf(s.revokeSession(H, Number.NaN))).error.code).toBe("INVALID_RECORD");
    expect((await failureOf(s.revokeAllSessions("u", 1e300))).error.code).toBe("INVALID_RECORD");
    expect((await failureOf(s.listChallengeTimes(PK, 1.5))).error.code).toBe("INVALID_RECORD");
    expect(spy.calls()).toBe(0);
  });

  it("کلیدِ جست‌وجوی بیش‌ازحدِ بلند هرگز مطابقت ندارد و رفت‌وبرگشت نمی‌خورد", async () => {
    const spy = counting(h.db);
    const { createPgIdentityStore } = await import("./store");
    const made = createPgIdentityStore(spy.db, { schema: h.schema });
    if (!made.ok) throw new Error("setup");
    const long = "z".repeat(300);
    expect(await made.value.findSession(long)).toBeNull();
    expect(await made.value.findUserByPhone(long)).toBeNull();
    expect(await made.value.findMembership(long, "t")).toBeNull();
    expect(await made.value.listChallengeTimes(long, 0)).toEqual([]);
    expect(await made.value.revokeAllSessions(long, 5)).toBe(0);
    expect(spy.calls()).toBe(0);
  });

  it("رکوردِ ورودی فقط یک‌بار خوانده می‌شود: getter ای که هر بار مقدارِ دیگر می‌دهد نمی‌تواند سنجش را دور بزند", async () => {
    const c = chal();
    let reads = 0;
    const tricky = { ...c } as Record<string, unknown>;
    Object.defineProperty(tricky, "attempts", { enumerable: true, get: () => ((reads += 1) === 1 ? 0 : 999) });
    await h.store.insertChallenge(tricky as unknown as ChallengeRecord);
    expect(reads).toBe(1);
    expect(((await h.store.findLatestChallenge(c.phoneKey)) as ChallengeRecord).attempts).toBe(0);
  });

  it("خطای پایگاه هرگز شماره/هشِ توکن/SQL را نمی‌تراود (فقط کد و SQLSTATE)", async () => {
    const s = sess();
    await h.store.insertSession(s);
    const f = await failureOf(h.store.insertSession(s));
    const dump = `${f.message}|${f.name}|${f.stack ?? ""}|${JSON.stringify(f.error)}|${String((f as { cause?: unknown }).cause)}`;
    expect(dump).not.toContain(s.tokenHash);
    const shown = `${f.message}|${JSON.stringify(f.error)}`.replace(/identity_sessions_pk/g, "");
    expect(shown).not.toMatch(/INSERT|identity_sessions|\$1|duplicate|values/i);
    expect(f.error).toEqual({ code: "DB_ERROR", message: "خطای پایگاه در ذخیرهٔ هویت.", pgCode: "23505", constraint: "identity_sessions_pk" });
    expect(Object.keys(f)).not.toContain("cause");
  });

  it("سقفِ قفل: ردیفِ قفل‌شده پس از ≈ statementTimeoutMs با 55P03 برمی‌گردد، نه آویزان؛ داده دست‌نخورده", async () => {
    const fast = await h.reopen({ statementTimeoutMs: 200 });
    const s = sess();
    await h.store.insertSession(s);
    const client = await h.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`SELECT 1 FROM "${h.schema}".identity_sessions WHERE token_hash = $1 FOR UPDATE`, [s.tokenHash]);
      const t0 = Date.now();
      const f = await failureOf(fast.store.touchSession(s.tokenHash, 777));
      expect(Date.now() - t0).toBeLessThan(3000);
      expect(f.error.code).toBe("DB_ERROR");
      expect(["55P03", "57014"]).toContain(f.error.pgCode); // lock_timeout یا statement_timeout (هر دو ۲۰۰ms)
    } finally {
      await client.query("ROLLBACK");
      client.release();
      await fast.close();
    }
    expect((await h.store.findSession(s.tokenHash)) as SessionRecord).toMatchObject({ lastSeenAt: 1000 });
  });

  it("سقفِ زمان تراکنشی است: به اتصالِ استخر نشت نمی‌کند", async () => {
    const one = await openPgIdentityStore({ poolSize: 1, store: { statementTimeoutMs: 1234 } });
    try {
      expect(await one.store.findSession(H)).toBeNull();
      expect(await one.store.revokeSession(H, 1)).toBeUndefined();
      const [r] = (await one.pool.query("SHOW statement_timeout")).rows as Array<{ statement_timeout: string }>;
      expect(r?.statement_timeout).toBe("0");
      const [l] = (await one.pool.query("SHOW lock_timeout")).rows as Array<{ lock_timeout: string }>;
      expect(l?.lock_timeout).toBe("0");
    } finally {
      await one.dispose();
    }
  });
});
