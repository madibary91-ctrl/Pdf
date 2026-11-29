/** آزمون‌های بی‌پایگاهِ identity-store-pg (همیشه اجرا می‌شوند): نام‌گذاری، گزینه‌ها، نگاشتِ خطا، دفترِ مهاجرت، مرزبانی. */
import { describe, expect, it } from "vitest";
import { IdentityPgFailure, findPgError, toPgError } from "./errors";
import { EXPECTED_CONSTRAINTS, EXPECTED_TRIGGERS, MIGRATIONS, migrationChecksum, renderStatement } from "./migrations";
import { reconcile } from "./migrate";
import { parseSchemaName } from "./naming";
import { assertChallenge, assertSession, assertUser, challengeFromRow, dbInt, dbOneRow, membershipFromRow, sessionFromRow } from "./rows";
import { STORE_LIMITS, createPgIdentityStore } from "./store";
import * as publicApi from "./index";
import type { IdentityPgDatabase } from "./types";

const fakeDb: IdentityPgDatabase = { execute: () => Promise.reject(new Error("no io")), transaction: () => Promise.reject(new Error("no io")) };
const H = "a".repeat(64);

describe("identity-store-pg · نام شِما", () => {
  it("فقط حروف کوچکِ لاتین/عدد/_ با حرف شروع و حداکثر ۴۰؛ public/information_schema/pg_* رد", () => {
    for (const ok of ["identity", "a", "id_2", "a".repeat(40)]) expect(parseSchemaName(ok)).toEqual({ ok: true, value: ok });
    for (const bad of ["", "Identity", "1id", "id-x", "id x", "a".repeat(41), "public", "information_schema", "pg_catalog", 'x"; DROP', "id.x", 5, null, undefined, {}]) {
      expect(parseSchemaName(bad), String(bad)).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    }
  });
});

describe("identity-store-pg · createPgIdentityStore (بی‌I/O)", () => {
  it("گزینهٔ نامعتبر ⇒ INVALID_INPUT؛ بدون پایگاه/تراکنش رد", () => {
    const bad = (db: unknown, o: unknown): unknown => createPgIdentityStore(db as IdentityPgDatabase, o as never);
    for (const [db, o] of [
      [null, {}],
      [{}, {}],
      [{ execute: () => 1 }, {}],
      [fakeDb, null],
      [fakeDb, { schema: "Bad" }],
      [fakeDb, { statementTimeoutMs: 99 }],
      [fakeDb, { statementTimeoutMs: 60_001 }],
      [fakeDb, { statementTimeoutMs: 1.5 }],
      [fakeDb, { statementTimeoutMs: Number.NaN }],
      [fakeDb, { statementTimeoutMs: "5000" }],
    ] as const) {
      expect(bad(db, o)).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    }
  });

  it("گزینهٔ معتبر: هر دوازده متدِ پورت + schema/migrate/status؛ شیء یخ‌زده و بی‌I/O در ساخت", () => {
    const made = createPgIdentityStore(fakeDb);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(Object.keys(made.value).sort()).toEqual(
      ["findMembership", "findLatestChallenge", "findSession", "findUserByPhone", "insertChallenge", "insertSession", "insertUserIfAbsent", "listChallengeTimes", "migrate", "revokeAllSessions", "revokeSession", "schema", "status", "swapChallenge", "touchSession"].sort(),
    );
    expect(made.value.schema).toBe("identity");
    expect(Object.isFrozen(made.value)).toBe(true);
    expect(createPgIdentityStore(fakeDb, { schema: "idp", statementTimeoutMs: 100 })).toMatchObject({ ok: true, value: { schema: "idp" } });
    expect(Object.isFrozen(STORE_LIMITS)).toBe(true);
  });

  it("رابطِ عمومی فقط همان چیزهای اعلام‌شده را صادر می‌کند (مهاجرت/نام‌گذاری/ردیف‌ها داخلی‌اند)", () => {
    expect(Object.keys(publicApi).sort()).toEqual(["IDENTITY_PG_DEFAULT_SCHEMA", "IdentityPgFailure", "STORE_LIMITS", "createPgIdentityStore"]);
  });

  it("خطای پایگاه هنگام ساخت/بی‌پایگاه: متدهای پورت با IdentityPgFailureِ ثابت می‌پرتابند، نه متنِ اصلی", async () => {
    const leaky: IdentityPgDatabase = {
      execute: () => Promise.reject(new Error("x")),
      transaction: () => Promise.reject(Object.assign(new Error("connect failed (host db, credential SECRETPW) for +989121234567"), { code: "08006" })),
    };
    const made = createPgIdentityStore(leaky);
    if (!made.ok) throw new Error("setup");
    try {
      await made.value.findUserByPhone("+989121234567");
      throw new Error("must throw");
    } catch (e) {
      expect(e).toBeInstanceOf(IdentityPgFailure);
      const f = e as IdentityPgFailure;
      expect(f.error).toEqual({ code: "DB_ERROR", message: "خطای پایگاه در ذخیرهٔ هویت.", pgCode: "08006" });
      expect(`${f.message}${f.stack ?? ""}${JSON.stringify(f.error)}`).not.toMatch(/SECRETPW|989121234567|credential/);
    }
    expect(await made.value.status()).toMatchObject({ ok: false, error: { code: "DB_ERROR", pgCode: "08006" } });
    expect(await made.value.migrate()).toMatchObject({ ok: false, error: { code: "DB_ERROR" } });
  });
});

describe("identity-store-pg · نگاشتِ خطا", () => {
  it("findPgError: SQLSTATE را در زنجیرهٔ cause می‌یابد؛ قیدِ ناایمن را نمی‌پذیرد", () => {
    expect(findPgError({ code: "23505", constraint: "identity_sessions_pk" })).toEqual({ code: "23505", constraint: "identity_sessions_pk" });
    expect(findPgError({ cause: { cause: { code: "55P03" } } })).toEqual({ code: "55P03" });
    expect(findPgError({ code: "ECONNRESET" })).toBeNull();
    expect(findPgError({ code: "23505", constraint: "has space; DROP" })).toEqual({ code: "23505" });
    expect(findPgError(null)).toBeNull();
    expect(findPgError("23505")).toBeNull();
    const loop: { cause?: unknown } = {};
    loop.cause = loop;
    expect(findPgError(loop)).toBeNull(); // چرخه نمی‌چرخد
  });
  it("toPgError: هر استثنا ⇒ پیامِ ثابت؛ IdentityPgFailure بی‌تغییر؛ بی‌کد ⇒ DB_ERROR بی‌pgCode", () => {
    const secret = new Error("SECRET +989121234567 token=" + H);
    const a = toPgError(secret);
    expect(a.error).toEqual({ code: "DB_ERROR", message: "خطای پایگاه در ذخیرهٔ هویت." });
    expect(a.cause).toBeUndefined();
    expect(toPgError(a)).toBe(a);
    expect(toPgError("str").error.code).toBe("DB_ERROR");
    expect(toPgError(undefined).error.code).toBe("DB_ERROR");
  });
});

describe("identity-store-pg · دفترِ مهاجرت", () => {
  const first = MIGRATIONS[0];
  if (first === undefined) throw new Error("no migration");
  const ledger = (n = 1): Array<{ name: string; checksum: string }> => MIGRATIONS.slice(0, n).map((m) => ({ name: m.name, checksum: migrationChecksum(m) }));

  it("دفترِ خالی ⇒ همه معلق؛ دفترِ کامل ⇒ همه اعمال‌شده", () => {
    expect(reconcile([])).toEqual({ applied: [], pending: MIGRATIONS.map((m) => m.name) });
    expect(reconcile(ledger(MIGRATIONS.length))).toEqual({ applied: MIGRATIONS.map((m) => m.name), pending: [] });
  });
  it("مهاجرتِ ناشناخته، checksum ناهمخوان و حفره رد می‌شوند", () => {
    expect(() => reconcile([...ledger(), { name: "9999_future", checksum: "x" }])).toThrowError(IdentityPgFailure);
    expect(() => reconcile([{ name: first.name, checksum: "00" }])).toThrowError(IdentityPgFailure);
    const two = [first, { name: "0002_next", statements: ["SELECT 1"] }];
    expect(() => reconcile([{ name: "0002_next", checksum: migrationChecksum(two[1] as typeof first) }], two)).toThrowError(IdentityPgFailure); // حفره: 0001 نیست ولی 0002 هست
    try {
      reconcile([{ name: first.name, checksum: "00" }]);
    } catch (e) {
      expect((e as IdentityPgFailure).error.code).toBe("MIGRATION_TAMPERED");
    }
  });
  it("checksumِ 0001_init قفل است (مهاجرتِ اعمال‌شده هرگز ویرایش نمی‌شود؛ تغییر = 0002)", () => {
    expect(first.name).toBe("0001_init");
    expect(migrationChecksum(first)).toBe("0fd1fe0c1207d5711124e2bfee445eebe552efd13e6580678db38ed104a2dced");
  });
  it("checksum به نام و ترتیبِ دستورها حساس است", () => {
    expect(migrationChecksum({ ...first, name: "0001_other" })).not.toBe(migrationChecksum(first));
    expect(migrationChecksum({ ...first, statements: [...first.statements].reverse() })).not.toBe(migrationChecksum(first));
  });
  it("نام‌ها یکتا و مرتب‌اند؛ هیچ CREATE SCHEMA/DROP/TRUNCATE/DELETE/نقش یا گرانتی در مهاجرت نیست", () => {
    const names = MIGRATIONS.map((m) => m.name);
    expect(new Set(names).size).toBe(names.length);
    expect([...names].sort()).toEqual(names);
    for (const m of MIGRATIONS) for (const st of m.statements) {
      expect(st).not.toMatch(/CREATE\s+SCHEMA|DROP\s|DELETE\s+FROM|\bGRANT\b|\bREVOKE\b|CREATE\s+ROLE|\bTRUNCATE\s+["{]/i);
      expect(st).not.toMatch(/;\s*$/);
    }
  });
  it("هر قید/تریگرِ نام‌دارِ SQL در فهرستِ مورد انتظار است و برعکس (منبعِ حقیقتِ یگانه)", () => {
    const text = MIGRATIONS.flatMap((m) => m.statements).join("\n");
    const constraints = [...text.matchAll(/CONSTRAINT\s+([a-z0-9_]+)/g)].map((m) => m[1] as string);
    const triggers = [...text.matchAll(/CREATE TRIGGER\s+([a-z0-9_]+)/g)].map((m) => m[1] as string);
    expect([...constraints].sort()).toEqual([...EXPECTED_CONSTRAINTS].sort());
    expect([...triggers].sort()).toEqual([...EXPECTED_TRIGGERS].sort());
    expect(new Set(constraints).size).toBe(constraints.length);
    for (const n of [...constraints, ...triggers]) expect(n.length).toBeLessThanOrEqual(63);
  });
  it("renderStatement همهٔ {{schema}} را با نامِ نقل‌قول‌شده جایگزین می‌کند", () => {
    for (const st of first.statements) {
      const out = renderStatement(st, "idp");
      expect(out).not.toContain("{{");
    }
    expect(renderStatement("CREATE TABLE {{schema}}.t (x int)", "idp")).toBe('CREATE TABLE "idp".t (x int)');
  });
});

describe("identity-store-pg · مرزبانیِ ردیف و رکورد", () => {
  it("dbInt: عددِ صحیحِ امنِ نامنفی (number یا رشتهٔ رقمی) و بقیه CORRUPT_DATA", () => {
    expect(dbInt(0)).toBe(0);
    expect(dbInt("9007199254740991")).toBe(Number.MAX_SAFE_INTEGER);
    for (const bad of ["9007199254740992", "-1", -1, 1.5, "1.5", "", "abc", null, undefined, {}, Number.NaN, "0x10", " 5", "1e3", "12345678901234567"]) {
      expect(() => dbInt(bad), String(bad)).toThrowError(IdentityPgFailure);
    }
  });
  it("dbOneRow: صفر ⇒ null؛ بیش از یکی ⇒ CORRUPT_DATA", () => {
    expect(dbOneRow([])).toBeNull();
    expect(dbOneRow([{ a: 1 }])).toEqual({ a: 1 });
    expect(() => dbOneRow([{ a: 1 }, { a: 2 }])).toThrowError(IdentityPgFailure);
  });
  it("نگاشتِ ردیف: ستون‌های ناهمخوان ⇒ CORRUPT_DATA؛ ردیفِ سالم ⇒ رکوردِ یخ‌زده", () => {
    const row = { id: "c1", phone_key: "p", code_mac: H, code_length: 6, created_at_ms: "10", expires_at_ms: "20", attempts: 1, max_attempts: 5, status: "active", version: "2" };
    const c = challengeFromRow(row);
    expect(c).toEqual({ id: "c1", phoneKey: "p", codeMac: H, codeLength: 6, createdAt: 10, expiresAt: 20, attempts: 1, maxAttempts: 5, status: "active", version: 2 });
    expect(Object.isFrozen(c)).toBe(true);
    expect(() => challengeFromRow({ ...row, status: "weird" })).toThrowError(IdentityPgFailure);
    expect(() => challengeFromRow({ ...row, id: "" })).toThrowError(IdentityPgFailure);
    expect(() => challengeFromRow({ ...row, version: "-1" })).toThrowError(IdentityPgFailure);
    expect(sessionFromRow({ token_hash: H, user_id: "u", created_at_ms: "1", last_seen_at_ms: "2", absolute_expires_at_ms: "3", revoked_at_ms: null }).revokedAt).toBeNull();
    expect(() => sessionFromRow({ token_hash: H, user_id: "u", created_at_ms: "1", last_seen_at_ms: "2", absolute_expires_at_ms: "3", revoked_at_ms: "x" })).toThrowError(IdentityPgFailure);
    expect(() => membershipFromRow({ user_id: "u", tenant_id: "t", role: "r", active: "true" })).toThrowError(IdentityPgFailure);
    expect(membershipFromRow({ user_id: "u", tenant_id: "t", role: "r", active: false })).toEqual({ userId: "u", tenantId: "t", role: "r", active: false });
  });
  it("assert*: رکوردِ ورودیِ سالم کپیِ یخ‌زده می‌شود؛ بدشکل INVALID_RECORD", () => {
    const c = { id: "c", phoneKey: "p", codeMac: H, codeLength: 6, createdAt: 1, expiresAt: 2, attempts: 0, maxAttempts: 5, status: "active", version: 1 } as const;
    const out = assertChallenge(c);
    expect(out).toEqual(c);
    expect(out).not.toBe(c);
    expect(Object.isFrozen(out)).toBe(true);
    expect(() => assertChallenge({ ...c, extra: 1, status: "nope" })).toThrowError(IdentityPgFailure);
    expect(assertChallenge({ ...c, extra: "ignored" } as never)).toEqual(c); // کلیدِ اضافه نوشته نمی‌شود (فقط فهرستِ سفید خوانده می‌شود)
    expect(assertSession({ tokenHash: H, userId: "u", createdAt: 1, lastSeenAt: 1, absoluteExpiresAt: 2, revokedAt: null }).revokedAt).toBeNull();
    expect(() => assertSession({ tokenHash: H, userId: "u", createdAt: 1, lastSeenAt: 1, absoluteExpiresAt: 2 })).toThrowError(IdentityPgFailure);
    expect(assertUser({ id: "u", phone: "+989121234567", createdAt: 0 })).toEqual({ id: "u", phone: "+989121234567", createdAt: 0 });
    expect(() => assertUser({ id: "u", phone: "", createdAt: 0 })).toThrowError(IdentityPgFailure);
    expect(() => assertUser(Object.create({ id: "u", phone: "+989121234567", createdAt: 0 }))).toThrowError(IdentityPgFailure);
  });
});
