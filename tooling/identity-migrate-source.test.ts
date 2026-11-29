/**
 * نگهبانِ سیم‌کشیِ identity-migrate (ADR-0094؛ در tooling چون ماژول نباید node:fs را import کند):
 *  - registry/پرریسک؛ تنها وابستگی `identity-store-pg` است و هیچ ماژولِ دیگری آن را import نمی‌کند؛
 *  - گلوی `tooling/cli/identity-migrate.ts` تنها جایی است که `process`/`pg`/drizzle دارد، فقط `DATABASE_URL` را می‌خواند، `.env` را نمی‌خواند و اتصالش تک‌کاناله، نام‌دار و دارای lock_timeout سمتِ سرور است؛
 *  - همارزیِ سیاستِ شِما با آداپتور: برای ۳۰۰۰ مقدارِ تصادفیِ `IDENTITY_PG_SCHEMA`، CLI فقط و فقط وقتی `USAGE` می‌دهد که `createPgIdentityStore` رد کند
 *    (مهاجرت‌دهنده و برنامه هرگز دو معنای متفاوت از «نامِ شِمای معتبر» ندارند)، و پیش‌فرضِ هر دو `identity` است؛
 *  - مهاجرت‌دهنده و آداپتور یک «ماشین‌آلات» مشترک ندارند: CLI هیچ SQLی ندارد و `CREATE SCHEMA` فقط در گلو و فقط با `sql.identifier` است.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { HIGH_RISK_MODULES } from "./git-discipline";
import { MODULES } from "../src/modules/registry";
import { parseMigrateArgs, ENV_SCHEMA, KNOWN_IDENTITY_PG_ENV } from "../src/modules/identity-migrate/args";
import { runIdentityMigrate } from "../src/modules/identity-migrate";
import { createPgIdentityStore, IDENTITY_PG_DEFAULT_SCHEMA } from "../src/modules/identity-store-pg";

const ROOT = join(__dirname, "..");
const MOD = join(ROOT, "src", "modules", "identity-migrate");
const GLUE = readFileSync(join(ROOT, "tooling", "cli", "identity-migrate.ts"), "utf8");
const strip = (c: string): string => c.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
const glue = strip(GLUE);

describe("identity-migrate · سیم‌کشی و مرزها", () => {
  it("registry: وابستهٔ تنها به identity-store-pg، غیرخالص، بازبینیِ انسانی، لایهٔ بالاتر از آداپتور، و در فهرست‌های پرریسک", () => {
    const m = MODULES.find((x) => x.name === "identity-migrate");
    const store = MODULES.find((x) => x.name === "identity-store-pg");
    expect(m).toMatchObject({ dependsOn: ["identity-store-pg"], pure: false, humanReview: true, status: "planned" });
    expect((m?.layer ?? 0) > (store?.layer ?? 99)).toBe(true);
    expect(HIGH_RISK_MODULES).toContain("identity-migrate");
    expect(readFileSync(join(ROOT, "docs", "high-risk-areas.md"), "utf8")).toContain("src/modules/identity-migrate/");
  });

  it("وابستگیِ یک‌طرفه: identity و identity-store-pg هرگز identity-migrate را import نمی‌کنند و هیچ ماژولِ دیگر یا `src/app` هم نه", () => {
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p, out);
        else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
      }
      return out;
    };
    const offenders = walk(join(ROOT, "src")).filter((f) => !f.startsWith(MOD + sep) && /identity-migrate/.test(readFileSync(f, "utf8")) && !f.endsWith("registry.ts"));
    expect(offenders.map((f) => f.slice(ROOT.length + 1))).toEqual([]);
  });

  it("گلو: فقط importهای مجاز؛ فقط DATABASE_URL از process.env؛ بی‌dotenv؛ اتصالِ تک‌کاناله و نام‌دار با lock_timeout سمتِ سرور؛ خروجِ صریح", () => {
    const specs = [...glue.matchAll(/(?:^|\n)\s*import\s+[^;]*?from\s+"([^"]+)"/g)].map((m) => m[1]).sort();
    expect(specs).toEqual(["@/modules/identity-migrate", "@/modules/settlement-runtime", "drizzle-orm", "drizzle-orm/node-postgres", "pg"]);
    expect([...glue.matchAll(/process\.env\[?\.?"?([A-Za-z_]*)"?\]?/g)].map((m) => m[1]).filter((v) => v !== "")).toEqual(["DATABASE_URL"]);
    expect(glue).toMatch(/process\.env,/); // env به‌صورت یک‌جا فقط به runIdentityMigrate می‌رود (که خودش غلط‌یابِ نامِ IDENTITY_PG_* دارد)
    expect(glue).not.toMatch(/dotenv|readFile|console\.|\.query\(/);
    expect(glue).toMatch(/max:\s*1\b/);
    expect(glue).toContain('application_name: "identity-migrate"');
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

  it("همارزیِ نامِ env و پیش‌فرض: IDENTITY_PG_SCHEMA تنها کلیدِ رزروشده؛ پیش‌فرضِ CLI و آداپتور هر دو identity", () => {
    expect(ENV_SCHEMA).toBe("IDENTITY_PG_SCHEMA");
    expect([...KNOWN_IDENTITY_PG_ENV]).toEqual(["IDENTITY_PG_SCHEMA"]);
    expect(IDENTITY_PG_DEFAULT_SCHEMA).toBe("identity");
    const ok = (extra: Record<string, string>): unknown => parseMigrateArgs(["status"], { DATABASE_URL: "x", ...extra });
    expect(ok({})).toMatchObject({ ok: true, value: { schema: null } });
    expect(ok({ IDENTITY_PG_SCHEMA: "" })).toMatchObject({ ok: true, value: { schema: null } });
    expect(ok({ IDENTITY_PG_SCHEMAA: "x" })).toMatchObject({ ok: false });
    const made = createPgIdentityStore({ execute: () => Promise.reject(new Error("x")), transaction: () => Promise.reject(new Error("x")) }, {});
    expect(made.ok && made.value.schema).toBe("identity");
  });

  it("سیاستِ نامِ شِما ≡ آداپتور: برای ۳۰۰۰ مقدارِ تصادفی، CLI فقط وقتی USAGE می‌دهد که createPgIdentityStore رد کند", async () => {
    let seed = 20270106;
    const rnd = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const ALPHA = "abcdefghijklmnopqrstuvwxyzABCXYZ0123456789_-. \"';$é";
    const fixed = ["identity", "public", "information_schema", "pg_catalog", "pg_x", "a", "A", "1a", "a_b9", "x".repeat(40), "x".repeat(41), "tool_policy", "settlement", "a-b", "a b", "", "ی"];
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
      const storeOk = createPgIdentityStore(fakeDb, { schema: v }).ok;
      const lines: string[] = [];
      const timer = { after: () => 0, cancel: () => undefined };
      const out = await runIdentityMigrate({ argv: ["status"], env: { DATABASE_URL: "x", IDENTITY_PG_SCHEMA: v }, ports: { open: () => Promise.reject(new Error("no")), createSchema: () => undefined, timer, write: (l: string) => lines.push(l) } });
      expect(out.exitCode === 2, JSON.stringify(v)).toBe(!storeOk);
      if (!storeOk) {
        invalid++;
        expect(out.report.issues).toEqual(["IDENTITY_PG_SCHEMA نامعتبر است."]);
        expect(lines.join("")).not.toContain(v.length > 3 ? v : "\u0000");
      } else valid++;
    }
    expect(valid).toBeGreaterThan(100);
    expect(invalid).toBeGreaterThan(100);
  });
});
