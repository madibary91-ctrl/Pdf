import { describe, expect, it } from "vitest";
import { COLUMN_PRIVILEGES, CONTRACT_TABLES, RUNTIME_CONTRACT, TABLE_PRIVILEGES, columnGrantsOf, parseRole, parseSchema } from "./contract";
import { assessObjects, assessRole, planStatements, COLUMNS_SQL, RELATIONS_SQL, ROLE_SQL, SCHEMA_SQL, serverTimeoutMs } from "./plan";
import { CATALOG, columnRows, relationRows, safeRole, schemaRows } from "./test-kit";

describe("identity-grants · قرارداد", () => {
  it("قرارداد دقیقاً همین است (قفلِ کمترین امتیاز): USAGE؛ دفتر و عضویت فقط SELECT؛ کاربر SELECT+INSERT؛ چالش و نشست SELECT+INSERT و UPDATE فقط ستونی", () => {
    expect(RUNTIME_CONTRACT.schema).toEqual(["USAGE"]);
    expect(RUNTIME_CONTRACT.tables).toEqual({
      identity_migration_ledger: { table: ["SELECT"], columns: {} },
      identity_users: { table: ["SELECT", "INSERT"], columns: {} },
      identity_challenges: { table: ["SELECT", "INSERT"], columns: { UPDATE: ["attempts", "status", "version"] } },
      identity_sessions: { table: ["SELECT", "INSERT"], columns: { UPDATE: ["last_seen_at_ms", "revoked_at_ms"] } },
      identity_memberships: { table: ["SELECT"], columns: {} },
    });
    expect([...CONTRACT_TABLES]).toEqual(["identity_migration_ledger", "identity_users", "identity_challenges", "identity_sessions", "identity_memberships"]);
    for (const t of CONTRACT_TABLES) for (const p of ["UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"]) expect(RUNTIME_CONTRACT.tables[t].table, `${t}:${p}`).not.toContain(p);
    // حقِ ستونی فقط UPDATE و فقط روی دو جدول؛ ستونِ ثابت (کلید/MAC/سررسید/مالک) هرگز.
    for (const t of CONTRACT_TABLES) for (const p of COLUMN_PRIVILEGES) if (p !== "UPDATE") expect(RUNTIME_CONTRACT.tables[t].columns[p], `${t}:${p}`).toBeUndefined();
    const updatable = CONTRACT_TABLES.flatMap((t) => (RUNTIME_CONTRACT.tables[t].columns.UPDATE ?? []).map((c) => `${t}.${c}`));
    expect(updatable).toEqual(["identity_challenges.attempts", "identity_challenges.status", "identity_challenges.version", "identity_sessions.last_seen_at_ms", "identity_sessions.revoked_at_ms"]);
    for (const fixed of ["phone_key", "code_mac", "expires_at_ms", "max_attempts", "user_id", "token_hash", "absolute_expires_at_ms", "created_at_ms"]) expect(updatable.join(",")).not.toContain(fixed);
  });

  it("قرارداد و ساختارهایش یخ‌زده‌اند (ویرایشِ زمانِ اجرا ممکن نیست)", () => {
    expect(Object.isFrozen(RUNTIME_CONTRACT)).toBe(true);
    expect(Object.isFrozen(RUNTIME_CONTRACT.tables)).toBe(true);
    for (const t of CONTRACT_TABLES) {
      expect(Object.isFrozen(RUNTIME_CONTRACT.tables[t])).toBe(true);
      expect(Object.isFrozen(RUNTIME_CONTRACT.tables[t].table)).toBe(true);
      expect(Object.isFrozen(RUNTIME_CONTRACT.tables[t].columns)).toBe(true);
    }
    expect(Object.isFrozen(RUNTIME_CONTRACT.tables.identity_sessions.columns.UPDATE)).toBe(true);
  });

  it("columnGrantsOf: ترتیبِ ثابت و فقط حق‌های دارای ستون", () => {
    expect(columnGrantsOf("identity_users")).toEqual([]);
    expect(columnGrantsOf("identity_challenges")).toEqual([["UPDATE", ["attempts", "status", "version"]]]);
    expect(columnGrantsOf("identity_sessions")).toEqual([["UPDATE", ["last_seen_at_ms", "revoked_at_ms"]]]);
  });

  it("parseRole/parseSchema: فهرست‌سفیدِ سخت‌گیرانه", () => {
    expect(parseRole("identity_runtime")).toEqual({ ok: true, value: "identity_runtime" });
    for (const v of [undefined, null, 5, {}, "", "Aa", "a b", "postgres", "public", "pg_monitor", "none", "x".repeat(64)]) expect(parseRole(v).ok, String(v)).toBe(false);
    expect(parseSchema("identity").ok).toBe(true);
    for (const v of [undefined, "public", "information_schema", "pg_temp", "A", "x".repeat(41)]) expect(parseSchema(v).ok, String(v)).toBe(false);
  });
});

describe("identity-grants · planStatements", () => {
  it("فهرستِ دقیق و ترتیبِ ثابت: قفل ← REVOKE ALL (شِما، جدول‌ها، دنباله‌ها) ← GRANTِ جدولی ← GRANTِ ستونی", () => {
    expect(planStatements("id", "rt", 60_000)).toEqual([
      "SET LOCAL lock_timeout = 30000",
      "SET LOCAL statement_timeout = 30000",
      "SELECT pg_advisory_xact_lock(hashtextextended('identity-grants:apply:id', 0))",
      'REVOKE ALL ON SCHEMA "id" FROM "rt"',
      'REVOKE ALL ON ALL TABLES IN SCHEMA "id" FROM "rt"',
      'REVOKE ALL ON ALL SEQUENCES IN SCHEMA "id" FROM "rt"',
      'GRANT USAGE ON SCHEMA "id" TO "rt"',
      'GRANT SELECT ON TABLE "id"."identity_migration_ledger" TO "rt"',
      'GRANT SELECT, INSERT ON TABLE "id"."identity_users" TO "rt"',
      'GRANT SELECT, INSERT ON TABLE "id"."identity_challenges" TO "rt"',
      'GRANT UPDATE ("attempts", "status", "version") ON TABLE "id"."identity_challenges" TO "rt"',
      'GRANT SELECT, INSERT ON TABLE "id"."identity_sessions" TO "rt"',
      'GRANT UPDATE ("last_seen_at_ms", "revoked_at_ms") ON TABLE "id"."identity_sessions" TO "rt"',
      'GRANT SELECT ON TABLE "id"."identity_memberships" TO "rt"',
    ]);
  });

  it("قفلِ مشورتی با نامِ ابزار و شِما کلید می‌خورد و با قفلِ ابزارِ سیاست یکی نیست", () => {
    const lock = (s: string): string => planStatements(s, "rt", 1000)[2] as string;
    expect(lock("a")).not.toBe(lock("b"));
    expect(lock("a")).toContain("identity-grants:apply:a");
    expect(lock("a")).not.toContain("tool-policy");
  });

  it("سقفِ سمتِ سرور: نیمِ مهلت با کفِ ۵۰۰؛ مهلتِ نامعتبر ⇒ پیش‌فرضِ ۶۰٬۰۰۰", () => {
    expect(serverTimeoutMs(60_000)).toBe(30_000);
    expect(serverTimeoutMs(1_000)).toBe(500);
    expect(serverTimeoutMs(1)).toBe(500);
    expect(serverTimeoutMs(600_000)).toBe(300_000);
    expect(planStatements("tp", "rt", 1000)[0]).toBe("SET LOCAL lock_timeout = 500");
    for (const bad of [Number.NaN, -1, 0, 1.5, Infinity]) expect(planStatements("tp", "rt", bad)[0], String(bad)).toBe("SET LOCAL lock_timeout = 30000");
  });

  it("ویژگی: برای ۵۰۰ (شِما، نقش)ِ معتبر، هر دستور از فهرستِ سفیدِ الگوها است؛ هیچ GRANT بیش از قرارداد، CREATE، DROP، ALTER، PUBLIC یا WITH GRANT OPTION نیست", () => {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789_";
    let seed = 7;
    const rnd = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
    const name = (max: number): string => "a" + Array.from({ length: rnd(max) }, () => alphabet[rnd(alphabet.length)]).join("");
    const patterns = [
      /^SET LOCAL (lock|statement)_timeout = \d+$/,
      /^SELECT pg_advisory_xact_lock\(hashtextextended\('identity-grants:apply:[a-z0-9_]+', 0\)\)$/,
      /^REVOKE ALL ON SCHEMA "[a-z0-9_]+" FROM "[a-z0-9_]+"$/,
      /^REVOKE ALL ON ALL (TABLES|SEQUENCES) IN SCHEMA "[a-z0-9_]+" FROM "[a-z0-9_]+"$/,
      /^GRANT USAGE ON SCHEMA "[a-z0-9_]+" TO "[a-z0-9_]+"$/,
      /^GRANT SELECT ON TABLE "[a-z0-9_]+"\."identity_(migration_ledger|memberships)" TO "[a-z0-9_]+"$/,
      /^GRANT SELECT, INSERT ON TABLE "[a-z0-9_]+"\."identity_(users|challenges|sessions)" TO "[a-z0-9_]+"$/,
      /^GRANT UPDATE \("attempts", "status", "version"\) ON TABLE "[a-z0-9_]+"\."identity_challenges" TO "[a-z0-9_]+"$/,
      /^GRANT UPDATE \("last_seen_at_ms", "revoked_at_ms"\) ON TABLE "[a-z0-9_]+"\."identity_sessions" TO "[a-z0-9_]+"$/,
    ];
    let checked = 0;
    for (let i = 0; i < 500; i++) {
      const schema = name(39);
      const role = name(62);
      if (!parseSchema(schema).ok || !parseRole(role).ok) continue;
      const stmts = planStatements(schema, role, 1000 + rnd(599_000));
      expect(stmts).toHaveLength(14);
      for (const s of stmts) {
        expect(patterns.some((p) => p.test(s)), s).toBe(true);
        expect(s).not.toMatch(/\b(CREATE|DROP|ALTER|PUBLIC|OPTION|ALL PRIVILEGES|DELETE|TRUNCATE|REFERENCES|TRIGGER)\b/);
        if (s.startsWith("GRANT")) expect(s).not.toMatch(/ALL\b/);
        // UPDATE فقط به‌صورتِ ستونی (با پرانتزِ نامِ ستون بلافاصله پس از آن)، هرگز جدولی.
        if (/\bUPDATE\b/.test(s) && s.startsWith("GRANT")) expect(s).toMatch(/^GRANT UPDATE \("/);
      }
      expect(stmts.filter((s) => s.startsWith("GRANT UPDATE"))).toHaveLength(2);
      checked++;
    }
    expect(checked).toBeGreaterThan(400);
  });

  it("پرس‌وجوهای سنجش فقط SELECT‌اند، تک‌دستورند و نقش را با ::name می‌گیرند (پارامترِ پیوندی، نه الحاق)", () => {
    for (const text of [ROLE_SQL, SCHEMA_SQL, RELATIONS_SQL, COLUMNS_SQL]) {
      expect(text).toMatch(/^SELECT /);
      expect(text).not.toContain(";");
      expect(text.replace(/'[^']*'/g, "''")).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE|CREATE|DROP|ALTER|GRANT|REVOKE)\b/); // نامِ حق‌ها فقط به‌صورتِ literal
      expect(text).toContain("$1::name");
    }
    expect(SCHEMA_SQL).toContain("$2::name");
    expect(RELATIONS_SQL).toContain("$2::name");
    expect(COLUMNS_SQL).toContain("$2::name");
    expect(ROLE_SQL).not.toContain("$2");
    for (const p of TABLE_PRIVILEGES) expect(RELATIONS_SQL).toContain(`'${p}'`);
    for (const p of COLUMN_PRIVILEGES) expect(COLUMNS_SQL).toContain(`'${p}'`);
    expect(COLUMNS_SQL).toContain("has_column_privilege");
    expect(COLUMNS_SQL).toContain("NOT a.attisdropped");
  });
});

describe("identity-grants · assessRole", () => {
  it("نقشِ امن ⇒ []؛ نبودن ⇒ role_missing؛ هر امتیازِ خطرناک یک یافته", () => {
    expect(assessRole({ rows: [safeRole] })).toEqual([]);
    expect(assessRole({ rows: [] })).toEqual(["role_missing"]);
    expect(assessRole({ rows: [{ ...safeRole, super: true, createdb: true, replication: true }] })).toEqual(["role_superuser", "role_createdb", "role_replication"]);
    for (const [k, f] of [["createrole", "role_createrole"], ["bypassrls", "role_bypassrls"]] as const) expect(assessRole({ rows: [{ ...safeRole, [k]: true }] })).toEqual([f]);
  });

  it("پاسخِ بدشکل ⇒ null (هرگز «امن» نیست)", () => {
    const { super: _s, ...noSuper } = safeRole;
    void _s;
    for (const v of [undefined, null, 5, "x", {}, { rows: "no" }, { rows: [safeRole, safeRole] }, { rows: [5] }, { rows: [null] }, { rows: [noSuper] }, { rows: [{ ...safeRole, super: "f" }] }, { rows: [{ ...safeRole, super: 0 }] }, { rows: [{ ...safeRole, replication: null }] }]) {
      expect(assessRole(v), JSON.stringify(v)).toBeNull();
    }
  });
});

describe("identity-grants · assessObjects", () => {
  const ass = (schema: unknown, rel: unknown, cols: unknown = columnRows()) => assessObjects({ rows: schema }, { rows: rel }, { rows: cols });
  const clean = { pending: [], owner: [], drift: [] };
  const contractTables = (): Record<string, string[]> => Object.fromEntries(CONTRACT_TABLES.map((t) => [t, [...RUNTIME_CONTRACT.tables[t].table]]));

  it("دقیقاً قرارداد ⇒ بی‌یافته", () => {
    expect(ass(schemaRows(), relationRows())).toEqual(clean);
  });

  it("هر حقِ جدولیِ کم ⇒ missing، هر حقِ زیاد ⇒ excess (به ترتیبِ شِما، سپس جدول‌ها)", () => {
    const less = { ...contractTables(), identity_users: ["SELECT"], identity_migration_ledger: [] };
    expect(ass(schemaRows([]), relationRows(less), columnRows({ tableLevel: less }))).toEqual({
      ...clean,
      drift: ["missing:schema:USAGE", "missing:identity_migration_ledger:SELECT", "missing:identity_users:INSERT"],
    });
    const more = { ...contractTables(), identity_users: ["SELECT", "INSERT", "DELETE", "TRIGGER"], identity_memberships: ["SELECT", "TRUNCATE"] };
    expect(ass(schemaRows(["USAGE", "CREATE"]), relationRows(more), columnRows({ tableLevel: more }))).toEqual({
      ...clean,
      drift: ["excess:schema:CREATE", "excess:identity_users:DELETE", "excess:identity_users:TRIGGER", "excess:identity_memberships:TRUNCATE"],
    });
  });

  it("UPDATE جدولی (حتی با حقِ ستونیِ درست) ⇒ excess جدولی، نه ده‌ها یافتهٔ ستونی", () => {
    const t = { ...contractTables(), identity_challenges: ["SELECT", "INSERT", "UPDATE"] };
    expect(ass(schemaRows(), relationRows(t), columnRows({ tableLevel: t }))).toEqual({ ...clean, drift: ["excess:identity_challenges:UPDATE"] });
  });

  it("حقِ ستونیِ کم ⇒ missing:<جدول>.<ستون>:UPDATE؛ هر ستون جدا", () => {
    const cols = columnRows({ colGrants: { identity_challenges: { UPDATE: ["attempts"] }, identity_sessions: { UPDATE: ["revoked_at_ms"] } } });
    expect(ass(schemaRows(), relationRows(), cols)).toEqual({
      ...clean,
      drift: ["missing:identity_challenges.status:UPDATE", "missing:identity_challenges.version:UPDATE", "missing:identity_sessions.last_seen_at_ms:UPDATE"],
    });
  });

  it("حقِ ستونیِ زیاد روی ستونِ ثابت (کلید، MAC، سررسید، مالکِ نشست) ⇒ excess ستونی؛ به ترتیبِ ستون‌های جدول", () => {
    const cols = columnRows({
      colGrants: {
        identity_challenges: { UPDATE: ["attempts", "status", "version", "code_mac", "expires_at_ms"] },
        identity_sessions: { UPDATE: ["last_seen_at_ms", "revoked_at_ms", "user_id"] },
        identity_users: { UPDATE: ["phone"] },
        identity_memberships: { UPDATE: ["role"] },
      },
    });
    expect(ass(schemaRows(), relationRows(), cols)?.drift).toEqual([
      "excess:identity_users.phone:UPDATE",
      "excess:identity_challenges.code_mac:UPDATE",
      "excess:identity_challenges.expires_at_ms:UPDATE",
      "excess:identity_sessions.user_id:UPDATE",
      "excess:identity_memberships.role:UPDATE",
    ]);
  });

  it("حقِ ستونیِ SELECT/INSERT/REFERENCES بدونِ حقِ جدولی هم دیده می‌شود (روی جدولی که نباید)", () => {
    const cols = columnRows({ colGrants: { ...Object.fromEntries(CONTRACT_TABLES.map((t) => [t, RUNTIME_CONTRACT.tables[t].columns])), identity_memberships: { INSERT: ["role"], REFERENCES: ["user_id"] }, identity_migration_ledger: {} } });
    expect(ass(schemaRows(), relationRows(), cols)?.drift).toEqual(["excess:identity_memberships.role:INSERT", "excess:identity_memberships.user_id:REFERENCES"]);
  });

  it("نامِ ستونِ غیرِ شناسهٔ ساده در گزارش `?` می‌شود (واژگانِ یافته‌ها بسته می‌ماند)", () => {
    const catalog = { ...CATALOG, identity_users: ["id", "phone", "created_at_ms", "Weird Col;--"] };
    const cols = columnRows({ catalog, colGrants: { ...Object.fromEntries(CONTRACT_TABLES.map((t) => [t, RUNTIME_CONTRACT.tables[t].columns])), identity_users: { UPDATE: ["Weird Col;--"] } } });
    const res = ass(schemaRows(), relationRows(), cols);
    expect(res?.drift).toEqual(["excess:identity_users.?:UPDATE"]);
    expect(JSON.stringify(res)).not.toContain("Weird");
  });

  it("مالک (شِما یا جدول) جدا از drift گزارش می‌شود", () => {
    expect(ass(schemaRows(["USAGE"], true), relationRows())).toEqual({ ...clean, owner: ["owner:schema"] });
    expect(ass(schemaRows(), relationRows(undefined, { owner: ["identity_sessions"] }))).toEqual({ ...clean, owner: ["owner:identity_sessions"] });
  });

  it("شِمای ناموجود ⇒ pending=schema_missing؛ جدولِ ناموجود/غیرجدول ⇒ relation_missing؛ ستونِ لازم نبود ⇒ column_missing", () => {
    expect(assessObjects({ rows: [] }, { rows: [] }, { rows: [] })).toEqual({ ...clean, pending: ["schema_missing"] });
    const some = { identity_users: ["SELECT", "INSERT"] };
    expect(ass(schemaRows(), relationRows(some), columnRows({ tableLevel: some, catalog: { identity_users: CATALOG.identity_users } }))?.pending).toEqual([
      "relation_missing:identity_migration_ledger",
      "relation_missing:identity_challenges",
      "relation_missing:identity_sessions",
      "relation_missing:identity_memberships",
    ]);
    const asView = relationRows(undefined, { kinds: { identity_users: "v" } });
    expect(ass(schemaRows(), asView)?.pending).toEqual(["relation_missing:identity_users"]);
    const noCol = { ...CATALOG, identity_challenges: CATALOG.identity_challenges.filter((c) => c !== "version"), identity_sessions: CATALOG.identity_sessions.filter((c) => c !== "revoked_at_ms") };
    expect(ass(schemaRows(), relationRows(), columnRows({ catalog: noCol }))?.pending).toEqual(["column_missing:identity_challenges.version", "column_missing:identity_sessions.revoked_at_ms"]);
  });

  it("رابطهٔ ناشناخته: فقط با حق/مالکیت (جدولی یا ستونی) یک یافتهٔ بی‌نام؛ بی‌حق ⇒ هیچ", () => {
    const base = contractTables();
    const catalog = { ...CATALOG, secret_t: ["a", "b"] };
    const colsFor = (secret: Readonly<Record<string, readonly string[]>>, extra: Record<string, string[]> = {}) =>
      columnRows({ catalog, tableLevel: { ...base, ...extra }, colGrants: { ...Object.fromEntries(CONTRACT_TABLES.map((t) => [t, RUNTIME_CONTRACT.tables[t].columns])), secret_t: secret } });
    expect(ass(schemaRows(), relationRows({ ...base, secret_t: [] }), colsFor({}))).toEqual(clean);
    expect(ass(schemaRows(), relationRows({ ...base, secret_t: ["UPDATE"] }), colsFor({}, { secret_t: ["UPDATE"] }))).toEqual({ ...clean, drift: ["unexpected_relation_access"] });
    expect(ass(schemaRows(), relationRows({ ...base, secret_t: ["SELECT"] }), colsFor({}, { secret_t: ["SELECT"] }))).toEqual({ ...clean, drift: ["unexpected_relation_access"] });
    expect(ass(schemaRows(), relationRows({ ...base, secret_t: [] }, { owner: ["secret_t"] }), colsFor({}))).toEqual({ ...clean, drift: ["unexpected_relation_access"] });
    // فقط حقِ ستونی روی یک ستونِ یک نما/جدولِ ناشناخته (حقِ جدولی ندارد) هم دیده می‌شود.
    expect(ass(schemaRows(), relationRows({ ...base, secret_t: [] }), colsFor({ SELECT: ["b"] }))).toEqual({ ...clean, drift: ["unexpected_relation_access"] });
    expect(JSON.stringify(ass(schemaRows(), relationRows({ ...base, secret_t: [] }), colsFor({ SELECT: ["b"] })))).not.toContain("secret_t");
  });

  it("پاسخِ بدشکل ⇒ null: بی‌rows، ردیفِ تکراری/ناقص، حقِ ناشناخته، نوعِ غلط، ستون برای رابطهٔ نادیده، شِمای ناموجود با رابطه/ستونِ موجود", () => {
    const rel = relationRows();
    const sch = schemaRows();
    const cols = columnRows();
    expect(assessObjects(undefined, { rows: rel }, { rows: cols })).toBeNull();
    expect(assessObjects({ rows: sch }, null, { rows: cols })).toBeNull();
    expect(assessObjects({ rows: sch }, { rows: rel }, undefined)).toBeNull();
    expect(assessObjects({ rows: sch }, { rows: rel }, { rows: "x" })).toBeNull();
    expect(ass(sch, rel.slice(1))).toBeNull(); // یک حقِ ازقلم‌افتاده
    expect(ass(sch, [...rel, rel[0]])).toBeNull(); // تکراری
    expect(ass(sch.slice(1), rel)).toBeNull();
    expect(ass([...sch, sch[0]], rel)).toBeNull();
    expect(ass(sch, rel.map((r, i) => (i === 0 ? { ...r, privilege: "MAINTAIN" } : r)))).toBeNull();
    expect(ass(sch, rel.map((r, i) => (i === 0 ? { ...r, granted: "t" } : r)))).toBeNull();
    // ستون‌ها
    expect(ass(sch, rel, cols.slice(1))).toBeNull(); // حقِ ستونیِ ازقلم‌افتاده
    expect(ass(sch, rel, [...cols, cols[0]])).toBeNull(); // تکراری
    expect(ass(sch, rel, cols.map((r, i) => (i === 0 ? { ...r, privilege: "DELETE" } : r)))).toBeNull(); // DELETE ستونی نیست
    expect(ass(sch, rel, cols.map((r, i) => (i === 0 ? { ...r, granted: 1 } : r)))).toBeNull();
    expect(ass(sch, rel, cols.map((r, i) => (i === 0 ? { ...r, column: "" } : r)))).toBeNull();
    expect(ass(sch, rel, cols.map((r, i) => (i === 0 ? { ...r, column: 5 } : r)))).toBeNull();
    expect(ass(sch, rel, [...cols, ...columnRows({ catalog: { ghost_t: ["x"] } })])).toBeNull(); // رابطه‌ای که پرس‌وجوی ۳ ندیده (مسابقه با DDL)
    expect(assessObjects({ rows: [] }, { rows: rel }, { rows: [] })).toBeNull();
    expect(assessObjects({ rows: [] }, { rows: [] }, { rows: cols })).toBeNull();
  });
});
