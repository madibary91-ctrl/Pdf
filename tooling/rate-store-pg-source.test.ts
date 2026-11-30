/**
 * نگهبانِ مخزن برای rate-store-pg (ADR-0099): ردیفِ registry، فهرستِ پرریسک، «هنوز به برنامه وصل نیست»، «بی‌import از ماژولِ دیگر»،
 * نبودنِ I/O پنهان در فایل‌های محصول و همسویی مستندات با کد.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { HIGH_RISK_MODULES, isHighRiskPath } from "./git-discipline";
import { MODULES } from "../src/modules/registry";
import { STORE_LIMITS } from "../src/modules/rate-store-pg";
import { EXPECTED_CONSTRAINTS } from "../src/modules/rate-store-pg/migrations";

const ROOT = join(__dirname, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const en = (t: string): string => t.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
const MOD = "src/modules/rate-store-pg";

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(n)) out.push(p);
  }
  return out;
}
const rel = (p: string): string => relative(ROOT, p).replace(/\\/g, "/");
/** فایل‌های محصولِ ماژول (بدونِ آزمون و کمکِ آزمون). */
const productFiles = (): string[] => walk(join(ROOT, MOD)).filter((p) => !/\.test\.ts$/.test(p) && !p.endsWith("test-kit.ts"));
/** توضیح‌ها حذف می‌شوند تا نگهبان به متنِ مستند گیر نکند. */
const code = (p: string): string => readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("rate-store-pg · مخزن", () => {
  it("registry: بی‌وابستگی، ناخالص (I/O پایگاه)، humanReview و در فهرستِ پرریسک", () => {
    const m = MODULES.find((x) => x.name === "rate-store-pg");
    expect(m).toMatchObject({ dependsOn: [], humanReview: true, pure: false, layer: 4, step: 8 });
    expect(HIGH_RISK_MODULES).toContain("rate-store-pg");
    expect(isHighRiskPath(`${MOD}/store.ts`)).toBe(true);
    expect(isHighRiskPath(`${MOD}/migrations.ts`)).toBe(true);
  });

  it("هنوز به برنامه وصل نیست: هیچ فایلی بیرون از ماژول (src/app، ماژول‌های دیگر، instrumentation) آن را import یا ذکر نمی‌کند", () => {
    const users = walk(join(ROOT, "src"))
      .map(rel)
      .filter((p) => !p.startsWith(`${MOD}/`) && !p.startsWith("src/modules/rate-store-migrate/") && !p.startsWith("src/modules/rate-store-purge-bootstrap/") && !p.endsWith("registry.ts"))
      .filter((p) => /rate-store-pg/.test(read(p)));
    expect(users).toEqual([]);
  });

  it("هیچ ماژولِ دیگری به آن وابسته نیست (برشِ اتصال آگاهانه خواهد بود)", () => {
    // تنها وابسته‌ی مجاز: CLIِ مهاجرتِ زمانِ استقرار (ADR-0100). `src/app`، `instrumentation` و ماژول‌های دیگر همچنان ممنوع‌اند.
    expect(MODULES.filter((x) => x.dependsOn.includes("rate-store-pg")).map((x) => x.name)).toEqual(["rate-store-migrate", "rate-store-purge-bootstrap"]);
  });

  it("فایل‌های محصول از ماژولِ دیگر import نمی‌کنند (پورتِ ساختاری؛ تزریقِ drizzle/ساعت از بیرون)", () => {
    for (const p of productFiles()) {
      const c = code(p);
      expect(c, rel(p)).not.toMatch(/@\/modules|\.\.\/(?!\.)|from "\.\.\//);
      expect(c, rel(p)).not.toMatch(/identity|ratelimit/i);
    }
  });

  it("فایل‌های محصول I/O پنهان ندارند: بی‌process، بی‌env، بی‌Pool، بی‌dotenv، بی‌ساعتِ سیستم/تصادفی، بی‌لاگ", () => {
    for (const p of productFiles()) {
      const c = code(p);
      for (const bad of [/\bprocess\b/, /process\.env/, /new Pool\b/, /dotenv/, /Date\.now\(/, /new Date\(/, /Math\.random/, /\bconsole\./, /from "pg"/, /fetch\(/]) expect(c, `${rel(p)} ${String(bad)}`).not.toMatch(bad);
      expect(c, rel(p)).not.toMatch(/CREATE SCHEMA/i);
    }
  });

  it("`sql.raw` فقط در migrate.ts (دستورهای مهاجرتِ از‌پیش‌رندرشده)؛ هیچ الحاقِ رشته‌ای به SQLِ عملیاتی نیست", () => {
    const withRaw = productFiles().filter((p) => /sql\.raw\(/.test(code(p))).map(rel);
    expect(withRaw).toEqual([`${MOD}/migrate.ts`]);
    for (const f of ["store.ts"]) {
      const c = code(join(ROOT, MOD, f));
      expect(c).not.toMatch(/sql`[^`]*\$\{(?!state\b|key\b|big\(|n\b|String\(timeout\))/);
    }
  });

  it("هیچ فایلِ محصولی متنِ خطای خام را بازتاب نمی‌دهد (e.message / String(e) / cause در خروجی)", () => {
    for (const p of productFiles()) {
      const c = code(p);
      expect(c, rel(p)).not.toMatch(/\b(e|err|error)\.message\b|String\((e|err|error)\)|`\$\{(e|err|error)\}`/);
    }
  });

  it("کمک‌تستِ پایگاه (`test-kit.ts`، نه `test-db.ts` تا فهرستِ صریحِ اسکنرِ بودجهٔ اتصال دست‌نخورده بماند): استخرِ آزمون مهلتِ بیکاریِ کوتاه دارد (ADR-0024) و CREATE SCHEMA فقط در همین کمک‌تست است", () => {
    const src = read(`${MOD}/test-kit.ts`);
    expect(src).toMatch(/new\s+Pool\(\{[^}]*TEST_DB_URL/);
    const idleConst = /const\s+TEST_POOL_IDLE_MS\s*=\s*([0-9_]+)\s*;/.exec(src);
    expect(idleConst).not.toBeNull();
    const idle = Number((idleConst?.[1] ?? "0").replace(/_/g, ""));
    expect(idle).toBeGreaterThan(0);
    expect(idle).toBeLessThanOrEqual(1000);
    expect(/idleTimeoutMillis\s*:\s*TEST_POOL_IDLE_MS/.test(src)).toBe(true);
    expect(walk(join(ROOT, MOD)).map(rel).filter((p) => p.endsWith("/test-db.ts"))).toEqual([]);
  });

  it("سندها: ADR، task و README وجود دارند و ثابت‌های کلیدی را درست ذکر می‌کنند", () => {
    const readme = en(read(`${MOD}/README.md`));
    const adr = en(read("docs/adr/0099-rate-store-pg.md"));
    for (const doc of [readme, adr]) {
      expect(doc).toContain(String(STORE_LIMITS.keyMax));
      expect(doc).toContain(String(STORE_LIMITS.defaultTimeoutMs));
    }
    expect(readme).toContain(`${STORE_LIMITS.purge.min}..${STORE_LIMITS.purge.max}`);
    expect(readme).toContain(String(STORE_LIMITS.purge.default));
    expect(readme).toContain(`${STORE_LIMITS.minTimeoutMs}`);
    for (const c of EXPECTED_CONSTRAINTS.filter((n) => n !== "rate_state_pk")) expect(c.startsWith("rate_state_")).toBe(true);
    expect(read("docs/tasks/0096-rate-store-pg.md").length).toBeGreaterThan(200);
  });

  it("AGENTS.md، high-risk-areas.md و known-pitfalls.md ماژول را معرفی می‌کنند", () => {
    expect(read("AGENTS.md")).toContain("src/modules/rate-store-pg/");
    expect(read("docs/high-risk-areas.md")).toContain("src/modules/rate-store-pg/");
    expect(read("docs/known-pitfalls.md")).toContain("ON CONFLICT");
  });
});
