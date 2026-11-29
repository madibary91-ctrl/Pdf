import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { findPgError, pgError, RatePgFailure, toPgError } from "./errors";
import { reconcile } from "./migrate";
import { EXPECTED_CONSTRAINTS, EXPECTED_TRIGGERS, MIGRATIONS, migrationChecksum, renderStatement } from "./migrations";
import { parseSchemaName, tableRef } from "./naming";
import { createPgRateStore, STORE_LIMITS } from "./store";
import type { RatePgDatabase, RatePgExecutor } from "./types";

const dialect = new PgDialect();
const text = (q: SQL): string => dialect.sqlToQuery(q).sql;

type Call = { sql: string; params: unknown[] };
/** پایگاهِ ساختگی که هر دستور را ثبت می‌کند؛ `handler` پاسخ می‌دهد. */
function fakeDb(handler: (c: Call) => { rows: Record<string, unknown>[] } | Error): { db: RatePgDatabase; calls: Call[]; txConfigs: unknown[] } {
  const calls: Call[] = [];
  const txConfigs: unknown[] = [];
  const exec: RatePgExecutor = {
    execute: async (q) => {
      const r = dialect.sqlToQuery(q);
      const c = { sql: r.sql, params: r.params as unknown[] };
      calls.push(c);
      const out = handler(c);
      if (out instanceof Error) throw out;
      return out;
    },
  };
  const db: RatePgDatabase = { execute: exec.execute, transaction: async (run, cfg) => (txConfigs.push(cfg), run(exec)) };
  return { db, calls, txConfigs };
}
const clock = { now: () => 5_000 };
/** پاسخِ «همه‌چیز آماده» برای نگهبانِ آمادگی + گارد. */
function readyHandler(extra: (c: Call) => { rows: Record<string, unknown>[] } | Error | null): (c: Call) => { rows: Record<string, unknown>[] } | Error {
  return (c) => {
    const e = extra(c);
    if (e !== null) return e;
    if (c.sql.includes("set_config")) return { rows: [{ a: "1", b: "1", role: "origin" }] };
    if (c.sql.includes("pg_namespace WHERE")) return { rows: [{ present: 1 }] };
    if (c.sql.includes("to_regclass")) return { rows: [{ present: 1 }] };
    if (c.sql.includes("migration_ledger")) return { rows: MIGRATIONS.map((m) => ({ name: m.name, checksum: migrationChecksum(m) })) };
    if (c.sql.includes("pg_constraint")) return { rows: EXPECTED_CONSTRAINTS.map((name) => ({ name, ok: true })) };
    if (c.sql.includes("pg_trigger")) return { rows: EXPECTED_TRIGGERS.map((name) => ({ name, enabled: "O" })) };
    return { rows: [] };
  };
}

describe("rate-store-pg · ساخت و گزینه‌ها", () => {
  const { db } = fakeDb(() => ({ rows: [] }));
  it("پیش‌فرض‌ها و ثابت‌ها", () => {
    const r = createPgRateStore(db, { clock });
    expect(r.ok && r.value.schema).toBe("rate_limit");
    expect(STORE_LIMITS).toMatchObject({ keyMax: 300, defaultTimeoutMs: 2000, minTimeoutMs: 100, maxTimeoutMs: 60000 });
  });
  it.each([
    ["clock نبود", { clock: undefined as never }],
    ["clock بدشکل", { clock: {} as never }],
    ["شِمای public", { clock, schema: "public" }],
    ["شِمای pg_", { clock, schema: "pg_x" }],
    ["شِمای حرفِ بزرگ", { clock, schema: "Rate" }],
    ["شِمای تزریق", { clock, schema: 'a"; drop table x; --' }],
    ["شِمای بلند", { clock, schema: "a".repeat(41) }],
    ["مهلت کم", { clock, statementTimeoutMs: 99 }],
    ["مهلت زیاد", { clock, statementTimeoutMs: 60_001 }],
    ["مهلت اعشاری", { clock, statementTimeoutMs: 100.5 }],
  ])("رد: %s", (_n, opts) => {
    const r = createPgRateStore(db, opts);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("INVALID_INPUT");
  });
  it("پایگاه یا گزینهٔ نامعتبر", () => {
    expect(createPgRateStore({} as never, { clock }).ok).toBe(false);
    expect(createPgRateStore(null as never, { clock }).ok).toBe(false);
    expect(createPgRateStore(db, null as never).ok).toBe(false);
  });
  it("شیءِ ساخته‌شده فریز است", () => {
    const r = createPgRateStore(db, { clock });
    expect(r.ok && Object.isFrozen(r.value)).toBe(true);
  });
});

describe("rate-store-pg · مرزبانیِ ورودی (بی‌رفتن به پایگاه)", () => {
  const mk = () => {
    const f = fakeDb(readyHandler(() => null));
    const r = createPgRateStore(f.db, { clock });
    if (!r.ok) throw new Error("setup");
    return { store: r.value, ...f };
  };
  const codeOf = async (p: Promise<unknown>): Promise<string> => {
    try {
      await p;
      return "no-throw";
    } catch (e) {
      return e instanceof RatePgFailure ? e.error.code : "foreign";
    }
  };
  const BAD_KEYS: unknown[] = ["", "a".repeat(301), "a\u0000b", "\ud800", "x\udc00", "\ud83dx", 1, null, undefined, {}, ["k"]];
  it.each(BAD_KEYS.map((k) => [JSON.stringify(k) ?? String(k), k] as const))("کلیدِ بد (%s) ⇒ INVALID_ARGUMENT و بی‌پایگاه", async (_n, k) => {
    const { store, calls } = mk();
    expect(await codeOf(store.read(k as never))).toBe("INVALID_ARGUMENT");
    expect(await codeOf(store.swap(k as never, null, 1, 2))).toBe("INVALID_ARGUMENT");
    expect(calls).toHaveLength(0);
  });
  it("کلیدِ مرزی ۳۰۰ نویسه، یونیکد و جفتِ جانشینِ سالم پذیرفته می‌شود", async () => {
    const { store } = mk();
    expect(await codeOf(store.read("a".repeat(300)))).toBe("no-throw");
    expect(await codeOf(store.read("rl1|otp|v6:۱:😀"))).toBe("no-throw");
  });
  const BAD_NUMS: unknown[] = [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "1", null, undefined, BigInt(1)];
  it.each(BAD_NUMS.map((v) => [String(v), v] as const))("مقدارِ بد (%s) در expected/next/expiresAtMs ⇒ INVALID_ARGUMENT بی‌پایگاه", async (_n, v) => {
    const { store, calls } = mk();
    if (v !== null) expect(await codeOf(store.swap("k", v as never, 1, 2))).toBe("INVALID_ARGUMENT");
    expect(await codeOf(store.swap("k", null, v as never, 2))).toBe("INVALID_ARGUMENT");
    expect(await codeOf(store.swap("k", null, 1, v as never))).toBe("INVALID_ARGUMENT");
    expect(calls).toHaveLength(0);
  });
  it("حدِ مجازِ ۰ و MAX_SAFE_INTEGER پذیرفته می‌شود", async () => {
    const { store } = mk();
    expect(await codeOf(store.swap("k", 0, 0, 0))).toBe("no-throw");
    expect(await codeOf(store.swap("k", Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER))).toBe("no-throw");
  });
  it.each([0, -1, 1.5, 10_001, NaN, "5"])("purgeExpired(%s) رد می‌شود", async (n) => {
    const { store, calls } = mk();
    expect(await codeOf(store.purgeExpired(n as never))).toBe("INVALID_ARGUMENT");
    expect(calls).toHaveLength(0);
  });
  it("ساعتِ نامعتبر یا پرتاب‌کننده ⇒ INVALID_CLOCK بی‌پایگاه", async () => {
    for (const now of [() => -1, () => 1.5, () => NaN, () => "5" as never, () => { throw new Error("pg://u:pw@h"); }]) {
      const f = fakeDb(readyHandler(() => null));
      const r = createPgRateStore(f.db, { clock: { now } });
      if (!r.ok) throw new Error("setup");
      expect(await codeOf(r.value.read("k"))).toBe("INVALID_CLOCK");
      expect(await codeOf(r.value.swap("k", null, 1, 2))).toBe("INVALID_CLOCK");
      expect(await codeOf(r.value.purgeExpired())).toBe("INVALID_CLOCK");
      expect(f.calls).toHaveLength(0);
    }
  });
});

describe("rate-store-pg · شکلِ SQL و پارامترها", () => {
  it("read فقط‌خواندنی است، کلید و ساعت پارامترند و مقدار پیوندی (نه الحاق)", async () => {
    const f = fakeDb(readyHandler((c) => (c.sql.includes("tat_ms::text") ? { rows: [{ tat: "42" }] } : null)));
    const r = createPgRateStore(f.db, { clock, schema: "myrate" });
    if (!r.ok) throw new Error("setup");
    expect(await r.value.read("rl1|otp|v4:1.2.3.4")).toBe(42);
    const q = f.calls.find((c) => c.sql.includes("tat_ms::text"));
    expect(q?.params).toEqual(["rl1|otp|v4:1.2.3.4", "5000"]);
    expect(q?.sql).toContain('"myrate"."rate_state"');
    expect(q?.sql).not.toContain("1.2.3.4");
    expect(f.txConfigs[0]).toEqual({ accessMode: "read only" });
  });
  it("swap(null) INSERT…ON CONFLICT…WHERE منقضی است؛ swap(n) UPDATE شرطیِ TAT و زنده", async () => {
    const f = fakeDb(readyHandler((c) => (c.sql.includes("RETURNING 1 AS won") ? { rows: [{ won: 1 }] } : null)));
    const r = createPgRateStore(f.db, { clock });
    if (!r.ok) throw new Error("setup");
    expect(await r.value.swap("k", null, 10, 20)).toBe(true);
    expect(await r.value.swap("k", 10, 11, 21)).toBe(true);
    const ins = f.calls.find((c) => c.sql.startsWith("INSERT INTO"));
    const upd = f.calls.find((c) => c.sql.startsWith("UPDATE"));
    expect(ins?.sql.replace(/\s+/g, " ")).toContain("ON CONFLICT (key) DO UPDATE SET tat_ms = EXCLUDED.tat_ms, expires_at_ms = EXCLUDED.expires_at_ms WHERE rs.expires_at_ms <= $4::bigint RETURNING 1 AS won");
    expect(ins?.params).toEqual(["k", "10", "20", "5000"]);
    expect(upd?.sql.replace(/\s+/g, " ")).toContain("WHERE key = $3 AND tat_ms = $4::bigint AND expires_at_ms > $5::bigint RETURNING 1 AS won");
    expect(upd?.params).toEqual(["11", "21", "k", "10", "5000"]);
    expect(f.txConfigs.every((c) => (c as { accessMode: string }).accessMode === "read write")).toBe(true);
  });
  it("برد فقط با دقیقاً یک ردیف: صفر ⇒ false؛ بیش از یک یا بدشکل ⇒ پرتابِ CORRUPT_DATA", async () => {
    for (const [rows, expected] of [[[], false], [[{ won: 1 }], true]] as const) {
      const f = fakeDb(readyHandler((c) => (c.sql.includes("RETURNING 1 AS won") ? { rows: [...rows] } : null)));
      const r = createPgRateStore(f.db, { clock });
      if (!r.ok) throw new Error("setup");
      expect(await r.value.swap("k", null, 1, 2)).toBe(expected);
    }
    for (const bad of [[{ won: 1 }, { won: 1 }], undefined as never]) {
      const f = fakeDb(readyHandler((c) => (c.sql.includes("RETURNING 1 AS won") ? ({ rows: bad } as never) : null)));
      const r = createPgRateStore(f.db, { clock });
      if (!r.ok) throw new Error("setup");
      await expect(r.value.swap("k", null, 1, 2)).rejects.toMatchObject({ error: { code: "CORRUPT_DATA" } });
    }
  });
  it.each([["-1"], ["1.5"], ["abc"], [""], ["9007199254740993"], [42 as never], [null as never]])("مقدارِ خوانده‌شدهٔ خراب (%s) ⇒ CORRUPT_DATA، نه عدد", async (v) => {
    const f = fakeDb(readyHandler((c) => (c.sql.includes("tat_ms::text") ? { rows: [{ tat: v }] } : null)));
    const r = createPgRateStore(f.db, { clock });
    if (!r.ok) throw new Error("setup");
    await expect(r.value.read("k")).rejects.toMatchObject({ error: { code: "CORRUPT_DATA" } });
  });
  it("read: دو ردیف ⇒ CORRUPT_DATA؛ ردیفِ خالی ⇒ null", async () => {
    const two = fakeDb(readyHandler((c) => (c.sql.includes("tat_ms::text") ? { rows: [{ tat: "1" }, { tat: "2" }] } : null)));
    const a = createPgRateStore(two.db, { clock });
    if (!a.ok) throw new Error("setup");
    await expect(a.value.read("k")).rejects.toMatchObject({ error: { code: "CORRUPT_DATA" } });
    const none = fakeDb(readyHandler(() => null));
    const b = createPgRateStore(none.db, { clock });
    if (!b.ok) throw new Error("setup");
    expect(await b.value.read("k")).toBeNull();
  });
  it("نوشتن در جلسهٔ ناامن (replica) بسته است ولی خواندن نه", async () => {
    const f = fakeDb(readyHandler((c) => (c.sql.includes("set_config") ? { rows: [{ a: "1", b: "1", role: "replica" }] } : null)));
    const r = createPgRateStore(f.db, { clock });
    if (!r.ok) throw new Error("setup");
    await expect(r.value.swap("k", null, 1, 2)).rejects.toMatchObject({ error: { code: "UNSAFE_SESSION" } });
    expect(f.calls.some((c) => c.sql.startsWith("INSERT"))).toBe(false);
    expect(await r.value.read("k")).toBeNull();
  });
  it("آمادگی یک‌بار موفق می‌شود و بعد تکرار نمی‌شود", async () => {
    const f = fakeDb(readyHandler(() => null));
    const r = createPgRateStore(f.db, { clock });
    if (!r.ok) throw new Error("setup");
    await r.value.read("a");
    const n = f.calls.length;
    await r.value.read("b");
    expect(f.calls.length - n).toBe(2); // فقط گارد + کوئری
  });
  it("آمادگیِ شکست‌خورده کش نمی‌شود (بعد از مهاجرت درست می‌شود)", async () => {
    let migrated = false;
    const f = fakeDb(readyHandler((c) => (!migrated && c.sql.includes("pg_namespace WHERE") ? { rows: [] } : null)));
    const r = createPgRateStore(f.db, { clock });
    if (!r.ok) throw new Error("setup");
    await expect(r.value.read("k")).rejects.toMatchObject({ error: { code: "NOT_MIGRATED" } });
    migrated = true;
    expect(await r.value.read("k")).toBeNull();
  });
});

describe("rate-store-pg · خطا هرگز نشت نمی‌کند", () => {
  const SECRET = "postgres://app:hunter2@db.internal/rate";
  const IP = "203.0.113.77";
  const pgErr = (code: string, constraint?: string): Error => Object.assign(new Error(`insert ... ${IP} ... ${SECRET}`), { code, ...(constraint ? { constraint } : {}) });
  it("خطای pg (حتی در cause) فقط به کدِ ثابت و SQLSTATE تبدیل می‌شود", async () => {
    const f = fakeDb(readyHandler((c) => (c.sql.includes("tat_ms::text") ? new Error("wrap", { cause: pgErr("57014") }) : null)));
    const r = createPgRateStore(f.db, { clock });
    if (!r.ok) throw new Error("setup");
    const e = await r.value.read(`rl1|otp|${IP}`).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(RatePgFailure);
    const s = JSON.stringify({ e, msg: (e as Error).message, error: (e as RatePgFailure).error, stack: (e as Error).stack ?? "" });
    expect(s).not.toContain(SECRET);
    expect(s).not.toContain(IP);
    expect(s).not.toContain("hunter2");
    expect((e as RatePgFailure).error).toMatchObject({ code: "DB_ERROR", pgCode: "57014" });
  });
  it("متنِ آزادِ بدونِ کد ⇒ DB_ERROR بی‌متن؛ نامِ قیدِ غیرِ مجاز نادیده", () => {
    expect(toPgError(new Error(SECRET)).error).toEqual({ code: "DB_ERROR", message: "خطای پایگاه در ذخیرهٔ نرخ." });
    expect(findPgError(pgErr("23514", "evil; DROP"))).toEqual({ code: "23514" });
    expect(findPgError(pgErr("23514", "rate_state_value_ck"))).toEqual({ code: "23514", constraint: "rate_state_value_ck" });
    expect(findPgError(null)).toBeNull();
    expect(findPgError({ code: "toolong1" })).toBeNull();
  });
  it("هر پرتابی (رشته، null، شیءِ بی‌کد) ⇒ RatePgFailure", () => {
    for (const v of ["str", null, undefined, 3, {}, { cause: { cause: { cause: {} } } }]) expect(toPgError(v)).toBeInstanceOf(RatePgFailure);
    const own = pgError("CORRUPT_DATA");
    expect(toPgError(own)).toBe(own);
  });
  it("migrate/status خطا را Result می‌کنند (نمی‌پرتابند) و بی‌نشت", async () => {
    const f = fakeDb(() => pgErr("08006"));
    const r = createPgRateStore(f.db, { clock });
    if (!r.ok) throw new Error("setup");
    for (const out of [await r.value.migrate(), await r.value.status()]) {
      expect(out.ok).toBe(false);
      expect(JSON.stringify(out)).not.toContain("hunter2");
    }
  });
});

describe("rate-store-pg · مهاجرت‌ها", () => {
  it("checksumِ 0001_init قفل است (مهاجرتِ اعمال‌شده ویرایش نمی‌شود)", () => {
    expect(MIGRATIONS.map((m) => m.name)).toEqual(["0001_init"]);
    expect(migrationChecksum(MIGRATIONS[0] as never)).toBe("9febfd0e29818ea400dc268ff89f7e907d2eafd04866e8f4c159e2a68d7ac82e");
  });
  it("هر نامِ قید/تریگرِ مورد انتظار واقعاً در SQLِ مهاجرت تعریف شده و برعکس", () => {
    const all = MIGRATIONS.flatMap((m) => m.statements).join("\n");
    for (const n of [...EXPECTED_CONSTRAINTS, ...EXPECTED_TRIGGERS]) expect(all).toContain(n);
    const defined = [...all.matchAll(/CONSTRAINT (\w+)/g)].map((m) => m[1]);
    expect([...defined].sort()).toEqual([...EXPECTED_CONSTRAINTS].sort());
    const triggers = [...all.matchAll(/CREATE TRIGGER (\w+)/g)].map((m) => m[1]);
    expect(triggers).toEqual([...EXPECTED_TRIGGERS]);
  });
  it("هیچ CREATE SCHEMA/DROP/DELETE/TRUNCATE-اجراکننده‌ای در مهاجرت نیست و هر جدول با {{schema}} می‌آید", () => {
    for (const st of MIGRATIONS.flatMap((m) => m.statements)) {
      expect(st).not.toMatch(/CREATE SCHEMA|DROP |DELETE |GRANT /i);
      for (const m of st.matchAll(/(?:TABLE|INDEX ON|ON|FUNCTION|EXECUTE FUNCTION) (\{\{schema\}\}|"?\w+"?)\.\w+/g)) expect(m[1]).toBe("{{schema}}");
    }
  });
  it("renderStatement نامِ نقل‌قول‌شده می‌گذارد و جایگزینِ ناقص نمی‌ماند", () => {
    const out = MIGRATIONS.flatMap((m) => m.statements.map((s) => renderStatement(s, "s_1")));
    for (const s of out) expect(s).not.toContain("{{");
    expect(out.join("\n")).toContain('"s_1".rate_state');
  });
  it("reconcile: خالی=معلق، کامل=اعمال‌شده، checksum بد/ناشناخته ⇒ پرتاب", () => {
    expect(reconcile([])).toEqual({ applied: [], pending: ["0001_init"] });
    expect(reconcile([{ name: "0001_init", checksum: migrationChecksum(MIGRATIONS[0] as never) }])).toEqual({ applied: ["0001_init"], pending: [] });
    expect(() => reconcile([{ name: "0001_init", checksum: "x" }])).toThrow(RatePgFailure);
    expect(() => reconcile([{ name: "0009_future", checksum: "x" }])).toThrow(RatePgFailure);
    const two = [{ name: "a", statements: ["s"] }, { name: "b", statements: ["t"] }] as const;
    expect(() => reconcile([{ name: "b", checksum: migrationChecksum(two[1]) }], two)).toThrow(RatePgFailure); // حفره
  });
  it("نام شِما: فهرست‌سفید و نقل‌قولِ شناسه", () => {
    expect(parseSchemaName("rate_limit").ok).toBe(true);
    for (const bad of ["", "1a", "a-b", "public", "information_schema", "pg_catalog", 5, null]) expect(parseSchemaName(bad).ok).toBe(false);
    expect(text(tableRef("rate_limit", "rate_state"))).toBe('"rate_limit"."rate_state"');
  });
  it("README: بلوکِ GRANT همهٔ جدول‌ها را دارد و بی‌TRUNCATE/ALL/PUBLIC است", () => {
    const readme = readFileSync(join(__dirname, "README.md"), "utf8");
    const block = /```sql\n([\s\S]*?)```/.exec(readme)?.[1] ?? "";
    expect(block).toContain("rate_state");
    expect(block).toContain("rate_migration_ledger");
    expect(block).not.toMatch(/TRUNCATE|\bALL\b|PUBLIC|WITH GRANT|OWNER|SUPERUSER|CREATE/i);
    expect(block).toContain("UPDATE (tat_ms, expires_at_ms)");
  });
});
