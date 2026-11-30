/**
 * نگهبانِ سیم‌کشیِ rate-store-migrate (ADR-0100؛ در tooling چون ماژول نباید node:fs را import کند):
 *  - registry/پرریسک؛ تنها وابستگی `rate-store-pg` است و هیچ ماژولِ دیگری آن را import نمی‌کند؛
 *  - گلوی `tooling/cli/rate-store-migrate.ts` تنها جایی است که `process`/`pg`/drizzle دارد، فقط `DATABASE_URL` را می‌خواند، `.env` را نمی‌خواند و اتصالش تک‌کاناله، نام‌دار و دارای lock_timeout سمتِ سرور است؛
 *  - همارزیِ سیاستِ شِما با آداپتور: برای ۳۰۰۰ مقدارِ تصادفیِ `RATE_PG_SCHEMA`، CLI فقط و فقط وقتی `USAGE` می‌دهد که `createPgRateStore` رد کند
 *    (مهاجرت‌دهنده و برنامه هرگز دو معنای متفاوت از «نامِ شِمای معتبر» ندارند)، و پیش‌فرضِ هر دو `rate_limit` است؛
 *  - مهاجرت‌دهنده و آداپتور یک «ماشین‌آلات» مشترک ندارند: CLI هیچ SQLی ندارد و `CREATE SCHEMA` فقط در گلو و فقط با `sql.identifier` است.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { HIGH_RISK_MODULES } from "./git-discipline";
import { MODULES } from "../src/modules/registry";
import { PgDialect } from "drizzle-orm/pg-core";
import { parseMigrateArgs, ENV_SCHEMA, KNOWN_RATE_PG_ENV } from "../src/modules/rate-store-migrate/args";
import { createRealStore, NO_CLOCK, STATUS_TIMEOUT_MS } from "../src/modules/rate-store-migrate/store";
import { runRateStoreMigrate } from "../src/modules/rate-store-migrate";
import { createPgRateStore, RATE_PG_DEFAULT_SCHEMA, RatePgFailure } from "../src/modules/rate-store-pg";

const ROOT = join(__dirname, "..");
const MOD = join(ROOT, "src", "modules", "rate-store-migrate");
const GLUE = readFileSync(join(ROOT, "tooling", "cli", "rate-store-migrate.ts"), "utf8");
const strip = (c: string): string => c.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
const glue = strip(GLUE);

describe("rate-store-migrate · سیم‌کشی و مرزها", () => {
  it("registry: وابستهٔ تنها به rate-store-pg، غیرخالص، بازبینیِ انسانی، لایهٔ بالاتر از آداپتور، و در فهرست‌های پرریسک", () => {
    const m = MODULES.find((x) => x.name === "rate-store-migrate");
    const store = MODULES.find((x) => x.name === "rate-store-pg");
    expect(m).toMatchObject({ dependsOn: ["rate-store-pg"], pure: false, humanReview: true, status: "planned" });
    expect((m?.layer ?? 0) > (store?.layer ?? 99)).toBe(true);
    expect(HIGH_RISK_MODULES).toContain("rate-store-migrate");
    expect(readFileSync(join(ROOT, "docs", "high-risk-areas.md"), "utf8")).toContain("src/modules/rate-store-migrate/");
  });

  it("وابستگیِ یک‌طرفه: rate-store-pg هرگز rate-store-migrate را import نمی‌کنند و هیچ ماژولِ دیگر یا `src/app` هم نه", () => {
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p, out);
        else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
      }
      return out;
    };
    const offenders = walk(join(ROOT, "src")).filter((f) => !f.startsWith(MOD + sep) && /rate-store-migrate/.test(readFileSync(f, "utf8")) && !f.endsWith("registry.ts"));
    expect(offenders.map((f) => f.slice(ROOT.length + 1))).toEqual([]);
  });

  it("گلو: فقط importهای مجاز؛ فقط DATABASE_URL از process.env؛ بی‌dotenv؛ اتصالِ تک‌کاناله و نام‌دار با lock_timeout سمتِ سرور؛ خروجِ صریح", () => {
    const specs = [...glue.matchAll(/(?:^|\n)\s*import\s+[^;]*?from\s+"([^"]+)"/g)].map((m) => m[1]).sort();
    expect(specs).toEqual(["@/modules/rate-store-migrate", "@/modules/settlement-runtime", "drizzle-orm", "drizzle-orm/node-postgres", "pg"]);
    expect([...glue.matchAll(/process\.env\[?\.?"?([A-Za-z_]*)"?\]?/g)].map((m) => m[1]).filter((v) => v !== "")).toEqual(["DATABASE_URL"]);
    expect(glue).toMatch(/process\.env,/); // env به‌صورت یک‌جا فقط به runRateStoreMigrate می‌رود (که خودش غلط‌یابِ نامِ RATE_PG_* دارد)
    expect(glue).not.toMatch(/dotenv|readFile|console\.|\.query\(/);
    expect(glue).toMatch(/max:\s*1\b/);
    expect(glue).toContain('application_name: "rate-store-migrate"');
    expect(glue).toMatch(/lock_timeout=\$\{SERVER_LOCK_TIMEOUT_MS\}/);
    expect(glue).toMatch(/SERVER_LOCK_TIMEOUT_MS\s*=\s*600_000/);
    expect(glue).toMatch(/pool\.on\("error"/);
    expect(glue).toMatch(/process\.exit\(code\)/);
    expect(glue).toMatch(/CREATE SCHEMA IF NOT EXISTS \$\{sql\.identifier\(schema\)\}/);
    expect((glue.match(/CREATE\s+SCHEMA/gi) ?? []).length).toBe(1);
  });

  it("ماژول: هیچ فایلی (غیرآزمون) به drizzle-orm، pg، node:*، env یا SQL دست نمی‌زند؛ DDL فقط در گلوست", () => {
    const files = readdirSync(MOD).filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts") && n !== "test-kit.ts");
    expect(files.sort()).toEqual(["args.ts", "cli.ts", "deadline.ts", "execute.ts", "exit-codes.ts", "index.ts", "lazy-database.ts", "report.ts", "store.ts", "types.ts"]);
    for (const n of files) {
      const code = strip(readFileSync(join(MOD, n), "utf8"));
      expect(code, n).not.toMatch(/from\s+"(?:drizzle-orm[^"]*|pg|node:[^"]+)"|process\.|CREATE\s+SCHEMA|sql`|\bDROP\b|\bGRANT\b/);
    }
  });

  it("همارزیِ نامِ env و پیش‌فرض: RATE_PG_SCHEMA تنها کلیدِ رزروشده؛ پیش‌فرضِ CLI و آداپتور هر دو rate_limit", () => {
    expect(ENV_SCHEMA).toBe("RATE_PG_SCHEMA");
    expect([...KNOWN_RATE_PG_ENV]).toEqual(["RATE_PG_SCHEMA"]);
    expect(RATE_PG_DEFAULT_SCHEMA).toBe("rate_limit");
    const ok = (extra: Record<string, string>): unknown => parseMigrateArgs(["status"], { DATABASE_URL: "x", ...extra });
    expect(ok({})).toMatchObject({ ok: true, value: { schema: null } });
    expect(ok({ RATE_PG_SCHEMA: "" })).toMatchObject({ ok: true, value: { schema: null } });
    expect(ok({ RATE_PG_SCHEMAA: "x" })).toMatchObject({ ok: false });
    const made = createPgRateStore({ execute: () => Promise.reject(new Error("x")), transaction: () => Promise.reject(new Error("x")) }, { clock: { now: () => 0 } });
    expect(made.ok && made.value.schema).toBe("rate_limit");
  });

  it("سیاستِ نامِ شِما ≡ آداپتور: برای ۳۰۰۰ مقدارِ تصادفی، CLI فقط وقتی USAGE می‌دهد که createPgRateStore رد کند", async () => {
    let seed = 20270106;
    const rnd = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const ALPHA = "abcdefghijklmnopqrstuvwxyzABCXYZ0123456789_-. \"';$é";
    const fixed = ["rate_limit", "identity", "public", "information_schema", "pg_catalog", "pg_x", "a", "A", "1a", "a_b9", "x".repeat(40), "x".repeat(41), "tool_policy", "settlement", "a-b", "a b", "", "ی"];
    const values = [...fixed];
    for (let i = 0; i < 3000 - fixed.length; i++) {
      const len = 1 + Math.floor(rnd() * 44);
      let v = "";
      for (let k = 0; k < len; k++) v += ALPHA[Math.floor(rnd() * ALPHA.length)];
      values.push(v);
    }
    const fakeDb = { execute: () => Promise.reject(new Error("x")), transaction: () => Promise.reject(new Error("x")) };
    let valid = 0;
    let invalid = 0;
    for (const v of values) {
      if (v === "") continue; // خالی = پیش‌فرض (در args سنجیده شد)
      const storeOk = createPgRateStore(fakeDb, { clock: { now: () => 0 }, schema: v }).ok;
      const lines: string[] = [];
      const timer = { after: () => 0, cancel: () => undefined };
      const out = await runRateStoreMigrate({ argv: ["status"], env: { DATABASE_URL: "x", RATE_PG_SCHEMA: v }, ports: { open: () => Promise.reject(new Error("no")), createSchema: () => undefined, timer, write: (l: string) => lines.push(l) } });
      expect(out.exitCode === 2, JSON.stringify(v)).toBe(!storeOk);
      if (!storeOk) {
        invalid++;
        expect(out.report.issues).toEqual(["RATE_PG_SCHEMA نامعتبر است."]);
        expect(lines.join("")).not.toContain(v.length > 3 ? v : "\u0000");
      } else valid++;
    }
    expect(valid).toBeGreaterThan(100);
    expect(invalid).toBeGreaterThan(100);
  });

  it("ساعتِ ابزار می‌پرتابد (NO_CLOCK): هر مسیرِ ساعت‌خوانِ آداپتور شکست‌بسته می‌شود و هرگز ساعتِ ساختگی نمی‌دهد (ADR-0100 تصمیم ۴)", async () => {
    expect(() => NO_CLOCK.now()).toThrow();
    expect(Object.isFrozen(NO_CLOCK)).toBe(true);
    const never = { execute: () => Promise.reject(new Error("db must not be touched")), transaction: () => Promise.reject(new Error("db must not be touched")) };
    const made = createPgRateStore(never, { clock: NO_CLOCK });
    if (!made.ok) throw new Error("store");
    for (const op of [() => made.value.read("rl1|k|v"), () => made.value.swap("rl1|k|v", null, 1, 2), () => made.value.purgeExpired()]) {
      const err = await op().then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(RatePgFailure);
      expect((err as RatePgFailure).error.code).toBe("INVALID_CLOCK");
    }
  });

  it("سقفِ سمتِ پایگاهِ status در مسیرِ ابزار ۳۰ ثانیه است (نه ۲ ثانیهٔ مسیرِ داغ) و به statement_timeout و lock_timeout هر دو می‌رسد", async () => {
    expect(STATUS_TIMEOUT_MS).toBe(30_000);
    const dialect = new PgDialect();
    const seen: { sql: string; params: unknown[] }[] = [];
    const tx = {
      execute: (q: Parameters<PgDialect["sqlToQuery"]>[0]) => {
        const r = dialect.sqlToQuery(q);
        seen.push({ sql: r.sql, params: r.params });
        return Promise.resolve({ rows: [] });
      },
    };
    const db = { execute: tx.execute, transaction: <T>(run: (t: typeof tx) => Promise<T>) => run(tx) };
    const made = createRealStore(db, "rl_x", undefined);
    if (!made.ok) throw new Error("store");
    const st = await made.store.status();
    expect(st).toMatchObject({ ok: true, value: { schemaExists: false, ready: false } });
    expect(seen[0]?.sql).toContain("statement_timeout");
    expect(seen[0]?.sql).toContain("lock_timeout");
    expect(seen[0]?.params).toEqual(["30000", "30000"]);
  });
});
