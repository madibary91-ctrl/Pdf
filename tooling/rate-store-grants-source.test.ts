/**
 * سیم‌کشی و همارزیِ rate-store-grants (ADR-0103؛ در tooling چون ماژول نباید node:fs را import کند):
 *  - registry/پرریسک؛ بی‌وابستگی؛ هیچ ماژول/`src/app` آن را import نمی‌کند؛
 *  - گلو (`tooling/cli/rate-store-grants*.ts`): importهای مجاز، فقط `DATABASE_URL` از env، بی‌dotenv، اتصالِ تک‌کاناله و نام‌دار، پرس‌وجو فقط‌خواندنی؛
 *  - **قرارداد ≡ بلوکِ `GRANT`ِ مستندِ rate-store-pg** (ایستا: تجزیهٔ متنِ README)؛ نام‌ها/شِمای پیش‌فرض ≡ آداپتور؛ فهرست‌سفیدِ شِما ≡ `createPgRateStore`؛
 *    سیاستِ env ≡ `rate-store-migrate` (۲۰۰۰ محیطِ تصادفی)؛ شمارِ `CREATE TABLE`ِ آداپتور ≡ جدول‌های قرارداد؛
 *  - راهنمای `docs/runbooks/rate-store-grants.md` با کد می‌خواند (کدهای خروج، اسکریپت، env، فلگ، ترتیبِ گام‌ها، قرارداد).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { HIGH_RISK_MODULES } from "./git-discipline";
import { MODULES } from "../src/modules/registry";
import { GRANTS_EXIT, parseGrantsArgs, runRateStoreGrants } from "../src/modules/rate-store-grants";
import { CONTRACT_TABLES, DEFAULT_RATE_SCHEMA, LEDGER_TABLE, RUNTIME_CONTRACT, STATE_TABLE, parseSchema } from "../src/modules/rate-store-grants/contract";
import { MAX_TIMEOUT_MS, MIN_TIMEOUT_MS, KNOWN_RATE_PG_ENV, ENV_SCHEMA } from "../src/modules/rate-store-grants/args";
import { parseMigrateArgs } from "../src/modules/rate-store-migrate";
import { createPgRateStore, RATE_PG_DEFAULT_SCHEMA, type RatePgDatabase } from "../src/modules/rate-store-pg";

const ROOT = join(__dirname, "..");
const MOD = join(ROOT, "src", "modules", "rate-store-grants");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const strip = (c: string): string => c.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
const GLUE = strip(read("tooling/cli/rate-store-grants.ts"));
const GLUE_PG = strip(read("tooling/cli/rate-store-grants-pg.ts"));
const README = read("src/modules/rate-store-pg/README.md");
const BLOCK = /```sql\n([\s\S]*?)```/.exec(README)?.[1] as string;
const DOC = read("docs/runbooks/rate-store-grants.md");

let seed = 4242;
const rnd = (n: number): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
};
const pick = <T>(xs: readonly T[]): T => xs[rnd(xs.length)] as T;

describe("rate-store-grants · سیم‌کشی و مرزها", () => {
  it("registry: بی‌وابستگی، غیرخالص، بازبینیِ انسانی، لایهٔ ۵؛ و در فهرست‌های پرریسک", () => {
    const m = MODULES.find((x) => x.name === "rate-store-grants");
    expect(m).toMatchObject({ dependsOn: [], pure: false, humanReview: true, layer: 5, status: "planned" });
    expect(HIGH_RISK_MODULES).toContain("rate-store-grants");
    expect(read("docs/high-risk-areas.md")).toContain("src/modules/rate-store-grants/");
  });

  it("وابستگیِ یک‌طرفه: هیچ فایلی بیرون از ماژول (جز registry) rate-store-grants را import نمی‌کند؛ ماژول هم به ماژولِ دیگری import نمی‌دهد", () => {
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p, out);
        else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
      }
      return out;
    };
    const offenders = walk(join(ROOT, "src")).filter((f) => !f.startsWith(MOD + sep) && /rate-store-grants/.test(readFileSync(f, "utf8")) && !f.endsWith("registry.ts"));
    expect(offenders.map((f) => f.slice(ROOT.length + 1))).toEqual([]);
    for (const f of walk(MOD).filter((x) => !x.endsWith(".test.ts"))) expect(readFileSync(f, "utf8"), f).not.toMatch(/from\s+["']@\/|from\s+["']\.\.\//);
  });

  it("گلو: فقط importهای مجاز؛ فقط DATABASE_URL از process.env؛ بی‌dotenv؛ خروجِ صریح؛ هیچ SQL در گلوی CLI", () => {
    const specs = [...GLUE.matchAll(/(?:^|\n)\s*import\s+[^;]*?from\s+"([^"]+)"/g)].map((m) => m[1]).sort();
    expect(specs).toEqual(["./rate-store-grants-pg", "@/modules/rate-store-grants", "@/modules/settlement-runtime"]);
    expect([...GLUE.matchAll(/process\.env\[?\.?"?([A-Za-z_]*)"?\]?/g)].map((m) => m[1]).filter((v) => v !== "")).toEqual(["DATABASE_URL"]);
    expect(GLUE).not.toMatch(/dotenv|readFile|\.env\b.*read/);
    expect(GLUE).toMatch(/process\.exit\(code\)/);
    expect(GLUE).not.toMatch(/\b(GRANT|REVOKE|SELECT|CREATE)\b/);
  });

  it("پورت‌های pg: استخرِ تک‌کاناله و نام‌دار با lock/statement_timeout سمتِ سرور؛ پرس‌وجو در BEGIN READ ONLY؛ transact همه‌یا‌هیچ؛ بی‌dotenv و بی‌process", () => {
    expect(GLUE_PG).toMatch(/max:\s*1/);
    expect(GLUE_PG).toContain('application_name: "rate-store-grants"');
    expect(GLUE_PG).toMatch(/lock_timeout=\$\{SERVER_TIMEOUT_MS\}/);
    expect(GLUE_PG).toMatch(/statement_timeout=\$\{SERVER_TIMEOUT_MS\}/);
    expect(GLUE_PG).toContain('"BEGIN READ ONLY"');
    expect(GLUE_PG).toMatch(/"ROLLBACK"/);
    expect(GLUE_PG).not.toMatch(/dotenv|process\./);
    expect([...GLUE_PG.matchAll(/(?:^|\n)\s*import\s+[^;]*?from\s+"([^"]+)"/g)].map((m) => m[1])).toEqual(["pg"]);
  });
});

describe("rate-store-grants · همارزی با rate-store-pg (ایستا)", () => {
  it("قرارداد ≡ بلوکِ GRANTِ README: همان حق‌های جدولی و ستونی روی همان جدول‌ها (تجزیهٔ متن)", () => {
    const table: Record<string, string[]> = {};
    const columns: Record<string, Record<string, string[]>> = {};
    const schema: string[] = [];
    for (const raw of BLOCK.split(";")) {
      const line = raw.trim();
      if (line === "") continue;
      let m = /^GRANT ([A-Z, ]+) ON SCHEMA \{\{schema\}\} TO \{\{role\}\}$/.exec(line);
      if (m !== null) {
        schema.push(...(m[1] as string).split(",").map((x) => x.trim()));
        continue;
      }
      m = /^GRANT ([A-Z]+) \(([a-z_, ]+)\) ON \{\{schema\}\}\.([a-z_]+) TO \{\{role\}\}$/.exec(line);
      if (m !== null) {
        ((columns[m[3] as string] ??= {})[m[1] as string] ??= []).push(...(m[2] as string).split(",").map((x) => x.trim()));
        continue;
      }
      m = /^GRANT ([A-Z, ]+) ON \{\{schema\}\}\.([a-z_]+) TO \{\{role\}\}$/.exec(line);
      expect(m, `سطرِ ناشناختهٔ بلوکِ GRANT: ${line}`).not.toBeNull();
      (table[m?.[2] as string] ??= []).push(...(m?.[1] as string).split(",").map((x) => x.trim()));
    }
    expect(schema).toEqual([...RUNTIME_CONTRACT.schema]);
    expect(Object.keys(table).sort()).toEqual([...CONTRACT_TABLES].sort());
    for (const t of CONTRACT_TABLES) {
      expect(table[t], t).toEqual([...RUNTIME_CONTRACT.tables[t].table]);
      expect(columns[t] ?? {}, t).toEqual(Object.fromEntries(Object.entries(RUNTIME_CONTRACT.tables[t].columns).map(([k, v]) => [k, [...(v ?? [])]])));
    }
  });

  it("نام‌ها و شِمای پیش‌فرض دقیقاً همان‌هایی است که آداپتور دارد", () => {
    const naming = read("src/modules/rate-store-pg/naming.ts");
    expect(naming).toContain(`export const RATE_PG_DEFAULT_SCHEMA = "${DEFAULT_RATE_SCHEMA}";`);
    for (const [name, value] of [["STATE_TABLE", STATE_TABLE], ["LEDGER_TABLE", LEDGER_TABLE]]) expect(naming).toContain(`export const ${name} = "${value}";`);
    expect(RATE_PG_DEFAULT_SCHEMA).toBe(DEFAULT_RATE_SCHEMA);
    expect(naming).toContain("SCHEMA_RE = /^[a-z][a-z0-9_]{0,39}$/");
    expect(naming).toContain('RESERVED = new Set(["public", "information_schema"])');
  });

  it("هر جدولِ ساخته‌شده در مهاجرت‌ها و مهاجرت‌دهنده در قرارداد است (۱ + ۱ CREATE TABLE)؛ نه نما، نه دنبالهٔ صریح", () => {
    const migrations = read("src/modules/rate-store-pg/migrations.ts");
    const migrate = read("src/modules/rate-store-pg/migrate.ts");
    expect(migrations.match(/CREATE TABLE/g)).toHaveLength(1);
    expect(migrate.match(/CREATE TABLE/g)).toHaveLength(1);
    for (const kw of ["CREATE SEQUENCE", "CREATE VIEW", "CREATE MATERIALIZED", "CREATE FOREIGN"]) {
      expect(migrations, kw).not.toContain(kw);
      expect(migrate, kw).not.toContain(kw);
    }
    for (const t of CONTRACT_TABLES) expect(migrations + migrate, t).toContain(t);
    expect(CONTRACT_TABLES).toHaveLength(2);
  });

  it("فهرست‌سفیدِ شِما با createPgRateStore برای ۳۰۰۰ نامِ تصادفی و مرزی یکی است", () => {
    const stub = { execute: () => { throw new Error("no db"); }, transaction: () => { throw new Error("no db"); } } as unknown as RatePgDatabase;
    const alphabet = "abcdefghijklmnopqrstuvwxyzABCZ0123456789_-. $\"'ن;";
    const names = ["", "public", "information_schema", "pg_x", "pg_", "rate_limit", "a", "A", "_a", "1a", "a".repeat(40), "a".repeat(41), "a-b", "a b", "rate_test_ab12cd34ef"];
    for (let i = 0; i < 3000; i++) names.push(Array.from({ length: rnd(45) }, () => alphabet[rnd(alphabet.length)]).join(""));
    let accepted = 0;
    for (const name of names) {
      const store = createPgRateStore(stub, { schema: name, clock: { now: () => 0 } });
      const mine = parseSchema(name);
      expect(mine.ok, JSON.stringify(name)).toBe(store.ok);
      if (store.ok && mine.ok) {
        expect(mine.value).toBe(store.value.schema);
        accepted++;
      }
    }
    expect(accepted).toBeGreaterThan(5);
  });
});

describe("rate-store-grants · همارزی سیاستِ env با rate-store-migrate", () => {
  it("نامِ env همان است و مجموعهٔ کلیدهای شناخته‌شده تک‌عضوی (پیشوندِ RATE_PG_ رزرو)", () => {
    expect(ENV_SCHEMA).toBe("RATE_PG_SCHEMA");
    expect(KNOWN_RATE_PG_ENV).toEqual(["RATE_PG_SCHEMA"]);
  });

  it("۲۰۰۰ محیطِ تصادفی: پذیرش و شِمای نتیجه با rate-store-migrate یکی است (به‌جز اعتبارسنجیِ شِما که اینجا زودتر و در پارس است)", () => {
    const typos = ["RATE_PG_SCHEMAA", "RATE_PG_", "RATE_PG_schema", "RATE_PG_X", "RATE_PGSCHEMA", "RATE_SCHEMA", "OTHER", "PATH"];
    const schemaValues: unknown[] = [undefined, "", "rate_limit", "my_schema", "public", "pg_x", "Upper", 5, null, "a-b", "a".repeat(41)];
    const urlValues: unknown[] = [undefined, "", "postgres://x", 7];
    let okCount = 0;
    for (let i = 0; i < 2000; i++) {
      const env: Record<string, unknown> = {};
      const u = pick(urlValues);
      if (u !== undefined) env["DATABASE_URL"] = u;
      const s = pick(schemaValues);
      if (s !== undefined) env[ENV_SCHEMA] = s;
      if (rnd(3) === 0) env[pick(typos)] = "v";
      const m = parseMigrateArgs(["status"], env);
      const g = parseGrantsArgs(["verify", "--role=rate_runtime"], env);
      // rate-store-migrate شِما را در آرگومان نمی‌سنجد (آداپتور بعداً رد می‌کند)؛ این CLI زودتر و در پارس با همان فهرست‌سفید (تست‌شده در بالا).
      const schemaOk = m.ok && m.value.command !== "help" ? m.value.schema === null || parseSchema(m.value.schema).ok : false;
      expect(g.ok, JSON.stringify(env)).toBe(m.ok && schemaOk);
      if (g.ok && m.ok && m.value.command !== "help" && g.value.command !== "help") {
        expect(g.value.schema).toBe(m.value.schema);
        okCount++;
      }
    }
    expect(okCount).toBeGreaterThan(100);
  });
});

describe("tooling · راهنمای rate-store-grants ≡ کد", () => {
  it("جدولِ کدهای خروج دقیقاً همان GRANTS_EXIT است (عدد ↔ نام، بی‌کمبود و بی‌اضافه)", () => {
    const rows = [...DOC.matchAll(/^\| (\d) \| `([A-Z_]+)` \|/gm)].map((m) => [Number(m[1]), m[2]]);
    expect(rows).toEqual(Object.entries(GRANTS_EXIT).map(([name, code]) => [code, name]));
  });

  it("اسکریپت، env و فلگ‌ها: فرمانِ مستند همان اسکریپتِ package.json است", () => {
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts["rate-store:grants"]).toBe("node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tooling/cli/register.mjs tooling/cli/rate-store-grants.ts");
    expect(existsSync(join(ROOT, "tooling", "cli", "rate-store-grants.ts"))).toBe(true);
    for (const cmd of ["plan", "verify", "apply"]) expect(DOC).toContain(`npm run rate-store:grants -- ${cmd} --role=rate_runtime`);
    expect(DOC).toContain(ENV_SCHEMA);
    expect(DOC).toContain("DATABASE_URL");
    expect(DOC).toContain("--timeout-ms=120000");
    expect(MIN_TIMEOUT_MS).toBeLessThanOrEqual(120_000);
    expect(MAX_TIMEOUT_MS).toBeGreaterThanOrEqual(120_000);
  });

  it("ترتیبِ گام‌ها: migrate ← plan ← verify(۵) ← apply ← verify(۰) ← status با نقشِ برنامه ← برنامه", () => {
    const marks = ["rate-store:migrate up --create-schema", "-- plan --role", "-- verify --role=rate_runtime   # نقشِ تازه", "-- apply --role", "-- verify --role=rate_runtime   # دروازه", "<نقشِ برنامه> npm run rate-store:migrate -- status", "برنامه را راه بیندازید"].map((s) => DOC.indexOf(s));
    expect(marks.every((i) => i >= 0), JSON.stringify(marks)).toBe(true);
    expect([...marks].sort((a, b) => a - b)).toEqual(marks);
  });

  it("جدولِ قرارداد در راهنما با RUNTIME_CONTRACT یکی است (هر جدول، حقِ جدولی و حقِ ستونی)", () => {
    for (const t of CONTRACT_TABLES) {
      expect(DOC, t).toContain(t);
      for (const list of Object.values(RUNTIME_CONTRACT.tables[t].columns)) expect(DOC, t).toContain(`UPDATE (${(list ?? []).join(", ")})`);
    }
    expect(DOC).toContain("`USAGE` (هرگز `CREATE`)");
  });

  it("مسیرهای ارجاع‌شده وجود دارند؛ هیچ رمز/رشتهٔ اتصالِ واقعی در سند نیست و `.env` خوانده‌نشدن ذکر شده", () => {
    for (const p of ["tooling/rate-store-grants-source.test.ts", "tooling/rate-store-grants-runtime.pg.test.ts", "tooling/rate-store-grants-process.pg.test.ts", "docs/runbooks/rate-store-migrate.md", "docs/adr/0103-rate-store-grants.md"]) {
      expect(DOC, p).toContain(p.startsWith("docs/adr/") ? "ADR-0103" : p);
      expect(existsSync(join(ROOT, p)), p).toBe(true);
    }
    expect(DOC).not.toMatch(/postgres(ql)?:\/\/[^\s]*:[^\s@]+@/);
    expect(DOC).toContain("فایلِ `.env` خوانده نمی‌شود");
  });

  it("خروجِ CLI برای help/plan سازگار با راهنما: plan بی‌اتصال ۱۰ دستور و همان نامِ ابزار", async () => {
    const lines: string[] = [];
    const out = await runRateStoreGrants({ argv: ["plan", "--role=rate_runtime"], env: {}, ports: { open: () => { throw new Error("no"); }, query: () => { throw new Error("no"); }, transact: () => { throw new Error("no"); }, timer: { after: () => 0, cancel: () => undefined }, write: (l: string) => lines.push(l) } });
    expect([out.exitCode, out.report.tool, out.report.statements?.length]).toEqual([0, "rate-store-grants", 10]);
    expect(lines).toHaveLength(1);
  });
});
