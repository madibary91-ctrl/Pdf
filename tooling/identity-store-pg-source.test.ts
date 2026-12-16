/**
 * نگهبانِ کد منبعِ identity-store-pg (ADR-0093؛ در tooling چون ماژول نباید node:fs را import کند): آداپتورِ ذخیره هیچ‌گاه اتصال نمی‌سازد، env نمی‌خواند،
 * SQLِ خام فقط از متنِ ثابتِ ستون‌ها/مهاجرت می‌آید، متنِ خطای pg هرگز بیرون نمی‌رود، به identity فقط با `import type` وابسته است،
 * و هنوز به `src/app` یا ماژولی دیگر وصل نیست.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { HIGH_RISK_MODULES } from "./git-discipline";
import { MODULES } from "../src/modules/registry";

const ROOT = join(__dirname, "..");
const DIR = join(ROOT, "src", "modules", "identity-store-pg");
const strip = (c: string): string => c.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
const all = readdirSync(DIR).filter((n) => n.endsWith(".ts"));
const sources = all.filter((n) => !n.endsWith(".test.ts") && n !== "test-db.ts").map((n) => ({ name: n, code: strip(readFileSync(join(DIR, n), "utf8")) }));
const code = (n: string): string => (sources.find((s) => s.name === n) as { code: string }).code;

describe("identity-store-pg · مرزهای کد منبع", () => {
  it("فهرست فایل‌های منبع شناخته‌شده است (فایل تازه باید آگاهانه اضافه شود)", () => {
    expect(sources.map((s) => s.name).sort()).toEqual(["errors.ts", "index.ts", "migrate.ts", "migrations.ts", "naming.ts", "rows.ts", "store.ts", "types.ts"]);
  });

  it("registry: وابسته فقط به identity، غیرخالص، بازبینیِ انسانی، لایهٔ بالاتر از identity، و در فهرست‌های پرریسک", () => {
    const m = MODULES.find((x) => x.name === "identity-store-pg");
    const id = MODULES.find((x) => x.name === "identity");
    expect(m).toMatchObject({ dependsOn: ["identity"], pure: false, humanReview: true, status: "planned" });
    expect((m?.layer ?? 0) > (id?.layer ?? 99)).toBe(true);
    expect(HIGH_RISK_MODULES).toContain("identity-store-pg");
    expect(readFileSync(join(ROOT, "docs", "high-risk-areas.md"), "utf8")).toContain("src/modules/identity-store-pg/");
  });

  it("importها: فقط drizzle-orm، نسبی، و identity با `import type`؛ node:crypto فقط در migrations.ts؛ پکیجِ pg اصلاً نه", () => {
    for (const s of sources) {
      for (const m of s.code.matchAll(/(?:^|\n)\s*(import|export)\s+(type\s+)?[^;]*?from\s+"([^"]+)"/g)) {
        const spec = m[3] as string;
        const isType = m[2] !== undefined;
        const ok = spec.startsWith("./") || spec === "drizzle-orm" || (spec === "node:crypto" && s.name === "migrations.ts") || (spec === "@/modules/identity" && isType);
        expect(ok, `${s.name}: ${spec}`).toBe(true);
      }
      expect(s.code, s.name).not.toMatch(/from\s+"pg"|require\(|import\(/);
    }
  });

  it("بی‌محیط/اتصال/ساعت/تصادف/لاگ: هیچ process.env، new Pool، Date، Math.random، console و setTimeout نیست", () => {
    for (const s of sources) expect(s.code, s.name).not.toMatch(/process\.|new\s+Pool|Date\.now|new\s+Date|Math\.random|console\.|setTimeout|setInterval|randomBytes/);
  });

  it("SQL: همه‌چیز با تگِ sql؛ sql.raw فقط برای ثابت‌های ستون و متنِ مهاجرتِ از پیش‌رندرشده؛ بدونِ execute/query رشته‌ای و CREATE SCHEMA", () => {
    for (const s of sources) {
      expect(s.code, s.name).not.toMatch(/\.execute\(\s*[`"']/);
      expect(s.code, s.name).not.toMatch(/\.query\(/);
      expect(s.code, s.name).not.toMatch(/CREATE\s+SCHEMA/i);
      expect(s.code, s.name).not.toMatch(/sql\.identifier\((?!schema\)|table\))/);
    }
    expect([...code("store.ts").matchAll(/sql\.raw\(([^)]*)\)/g)].map((m) => m[1])).toEqual(["CHALLENGE_COLUMNS", "SESSION_COLUMNS", "USER_COLUMNS"]);
    expect([...code("migrate.ts").matchAll(/sql\.raw\(([^)]*\)?)\)/g)].map((m) => m[1])).toEqual(["renderStatement(statement, schema)"]);
    for (const n of ["errors.ts", "naming.ts", "rows.ts", "types.ts", "index.ts", "migrations.ts"]) expect(code(n), n).not.toContain("sql.raw");
  });

  it("خطا: متنِ استثنا (message/stack/String(e)/JSON) هرگز خوانده یا بازتاب نمی‌شود؛ هر catch فقط به toPgError/instanceof می‌رود", () => {
    for (const s of sources) {
      expect(s.code, s.name).not.toMatch(/\be\.(message|stack|cause)\b|String\(e\)|`[^`]*\$\{e\}|JSON\.stringify\(e\)/);
      for (const m of s.code.matchAll(/catch\s*(\(([^)]*)\))?\s*\{([^}]*)\}/g)) {
        const v = m[2];
        if (v === undefined || v.trim() === "") continue;
        const body = m[3] as string;
        expect(body.replace(new RegExp(`toPgError\\(${v}\\)|${v}\\s+instanceof\\s+\\w+`, "g"), ""), `${s.name}: catch(${v})`).not.toMatch(new RegExp(`\\b${v}\\b`));
      }
    }
  });

  it("مقایسهٔ رازها: آداپتور هیچ مقایسه‌ای روی codeMac/tokenHash نمی‌کند (تصمیم با identity و equalHex است)", () => {
    for (const s of sources) expect(s.code, s.name).not.toMatch(/(codeMac|tokenHash)\s*(===|!==|==|!=)/);
  });

  it("وابستگیِ یک‌طرفه: identity هرگز identity-store-pg را import نمی‌کند و تنها ریشهٔ ترکیبِ src/server/auth-root.ts (ADR-0112) و CLIِ مهاجرت آن را import می‌کنند", () => {
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p, out);
        else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
      }
      return out;
    };
    const offenders = walk(join(ROOT, "src")).filter((f) => !f.startsWith(DIR) && !f.startsWith(join(ROOT, "src", "modules", "identity-migrate") + sep) && /identity-store-pg/.test(readFileSync(f, "utf8")) && !f.endsWith("registry.ts"));
    expect(offenders.map((f) => f.slice(ROOT.length + 1).replace(/\\/g, "/"))).toEqual(["src/server/auth-root.ts"]);
  });
});
