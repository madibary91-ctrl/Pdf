/**
 * نگهبانِ مخزن برای identity-root (ADR-0111): ردیفِ registry، فهرستِ پرریسک، «هنوز به برنامه وصل نیست»، «بی‌import از ماژولِ دیگر»،
 * بی‌دسترسی به محیط/ساعت/شبکه، نبودنِ نشتِ متنِ استثنا و همسویی مستندات با کد.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { HIGH_RISK_MODULES, isHighRiskPath } from "./git-discipline";
import { MODULES } from "../src/modules/registry";
import * as api from "../src/modules/identity-root";
import { ROOT_LIMITS } from "../src/modules/identity-root";

const ROOT = join(__dirname, "..");
const DIR = join(ROOT, "src", "modules", "identity-root");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const strip = (c: string): string => c.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
const en = (t: string): string => t.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
const NON_PRODUCT = new Set(["test-kit.ts"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(n)) out.push(p);
  }
  return out;
}
const sources = readdirSync(DIR)
  .filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts") && !NON_PRODUCT.has(n))
  .map((n) => ({ name: n, code: strip(readFileSync(join(DIR, n), "utf8")) }));
const OTHER = ["identity", "identity-http", "identity-web", "identity-ratelimit", "identity-store-pg", "identity-env", "identity-migrate", "identity-grants"];

describe("identity-root · مخزن", () => {
  it("registry: بی‌وابستگی، ناخالص (حالتِ تک‌نمونه/تایمر)، humanReview و در فهرستِ پرریسک", () => {
    expect(MODULES.find((x) => x.name === "identity-root")).toMatchObject({ dependsOn: [], humanReview: true, pure: false, layer: 7, step: 8 });
    expect(HIGH_RISK_MODULES).toContain("identity-root");
    expect(isHighRiskPath("src/modules/identity-root/root.ts")).toBe(true);
  });

  it("فقط ریشهٔ ترکیبِ src/server/auth-root.ts در src بیرون از ماژول آن را import/نام می‌برد (ADR-0112؛ نه src/app، نه ماژول دیگر، نه instrumentation)", () => {
    const users = walk(join(ROOT, "src"))
      .map((p) => relative(ROOT, p).replace(/\\/g, "/"))
      .filter((p) => !p.startsWith("src/modules/identity-root/") && !p.endsWith("registry.ts"))
      .filter((p) => /identity-root/.test(read(p)));
    expect(users).toEqual(["src/server/auth-root.ts"]);
  });

  it("هیچ ماژولِ دیگری به identity-root وابسته نیست (برشِ routeها آگاهانه خواهد بود)", () => {
    expect(MODULES.filter((x) => x.dependsOn.includes("identity-root")).map((x) => x.name)).toEqual([]);
  });

  it("فهرستِ فایل‌های منبع شناخته‌شده است (فایلِ تازه باید آگاهانه اضافه شود)", () => {
    expect(sources.map((s) => s.name).sort()).toEqual(["index.ts", "root.ts", "types.ts", "unavailable.ts"]);
  });

  it("importها فقط نسبی‌اند و هیچ نامِ ماژولِ هویت/نرخ (حتی در توضیح) در `.ts`های ماژول نیست", () => {
    for (const p of walk(DIR).filter((f) => !f.endsWith(".test.ts"))) {
      const raw = readFileSync(p, "utf8");
      for (const m of raw.matchAll(/\bfrom\s+["']([^"']+)["']/g)) expect(/^\.\/[a-z-]+$/.test(m[1] as string), `${relative(ROOT, p)}: ${m[1]}`).toBe(true);
      expect(raw, relative(ROOT, p)).not.toMatch(/@\/|node:|drizzle-orm|from\s+["']pg["']|next\//);
      for (const n of OTHER.filter((x) => x !== "identity")) expect(raw, `${relative(ROOT, p)} → ${n}`).not.toContain(n);
      expect(raw, relative(ROOT, p)).not.toMatch(/modules\/identity\b/);
    }
  });

  it("ماژول‌های هویت/نرخ نامِ identity-root را نمی‌آورند (هیچ وابستگیِ معکوس)", () => {
    for (const mod of OTHER) for (const p of walk(join(ROOT, "src/modules", mod))) expect(readFileSync(p, "utf8"), relative(ROOT, p)).not.toContain("identity-root");
  });

  it("به محیط دست نمی‌زند: process، globalThis، console، fetch، eval، require، import()، Math.random، Buffer، crypto، Date، env", () => {
    const forbidden: [string, RegExp][] = [
      ["process", /(?<![\w-])process(?![\w-])/],
      ["globalThis", /\bglobalThis\b/],
      ["console", /\bconsole\b/],
      ["fetch", /\bfetch\s*\(/],
      ["eval/Function", /\b(eval|new\s+Function)\b/],
      ["require", /\brequire\s*\(/],
      ["import()", /import\s*\(/],
      ["Math.random", /Math\s*\.\s*random/],
      ["Buffer", /\bBuffer\b/],
      ["crypto", /\bcrypto\.(subtle|getRandomValues|randomUUID)/],
      ["Date", /\bDate\b/],
      ["performance", /\bperformance\b/],
      ["setInterval", /\b(setInterval|setImmediate|queueMicrotask)\b/],
      ["env", /\.env\b|process\.env/],
      ["window", /\b(window|document|localStorage|sessionStorage)\b/],
    ];
    for (const s of sources) for (const [label, re] of forbidden) expect(s.code, `${s.name}: ${label}`).not.toMatch(re);
  });

  it("تایمر فقط در root.ts و فقط setTimeout/clearTimeout (پیش‌فرضِ تزریق‌پذیر)", () => {
    for (const s of sources) if (s.name !== "root.ts") expect(s.code, s.name).not.toMatch(/\b(setTimeout|clearTimeout)\b/);
    const root = sources.find((s) => s.name === "root.ts")?.code ?? "";
    expect(root.match(/\bsetTimeout\b/g)?.length).toBe(1);
    expect(root.match(/\bclearTimeout\b/g)?.length).toBe(2); // فراخوانی + `typeof` در نوعِ پارامتر
  });

  it("هرگز متنِ استثنا را نمی‌گیرد: catch بدونِ متغیر؛ بی‌message/stack/cause؛ تنها throw ها StageError", () => {
    for (const s of sources) {
      expect(s.code, `${s.name}: catch(e)`).not.toMatch(/\bcatch\s*\(\s*\(?\s*[A-Za-z_$]/);
      expect(s.code, `${s.name}: .message/.stack/.cause`).not.toMatch(/\.\s*(message|stack|cause)\b/);
      for (const m of s.code.matchAll(/\bthrow\b([^;]*);/g)) expect((m[1] as string).trim(), `${s.name}: throw`).toMatch(/^new StageError\(/);
    }
  });

  it("پیام‌های ثابت: هیچ الگوی درون‌یابی (`${`) در پیامِ خطای مرحله‌ها یا پاسخِ ۵۰۳ نیست، مگر ثابت‌های عددیِ حد", () => {
    const un = sources.find((s) => s.name === "unavailable.ts")?.code ?? "";
    expect(un).not.toContain("${");
    const root = sources.find((s) => s.name === "root.ts")?.code ?? "";
    const interps = [...root.matchAll(/\$\{([^}]*)\}/g)].map((m) => (m[1] as string).trim());
    for (const i of interps) expect(i, i).toMatch(/^(k\.slice\(0, 40\)|k|ROOT_LIMITS\.[A-Za-z.]+)$|^JSON\.stringify\(k\.slice\(0, 40\)\)$/);
  });

  it("رابط عمومی: فقط همین صادرات (سطحِ تازه آگاهانه باشد)", () => {
    expect(Object.keys(api).sort()).toEqual(["ROOT_LIMITS", "UNAVAILABLE_BODY", "createIdentityRoot", "createUnavailableSms", "unavailableResponse"]);
  });

  it("سندها: ADR، task و README وجود دارند و ثابت‌های کلیدی را درست ذکر می‌کنند", () => {
    const readme = en(read("src/modules/identity-root/README.md"));
    const adr = en(read("docs/adr/0111-identity-root.md"));
    for (const doc of [readme, adr]) {
      expect(doc).toContain(`${ROOT_LIMITS.failureTtlMs.min}..${ROOT_LIMITS.failureTtlMs.max}`);
      expect(doc).toContain(`${ROOT_LIMITS.buildTimeoutMs.min}..${ROOT_LIMITS.buildTimeoutMs.max}`);
      expect(doc).toContain(String(ROOT_LIMITS.failureTtlMs.default));
      expect(doc).toContain(String(ROOT_LIMITS.buildTimeoutMs.default));
    }
    expect(adr).toContain("pre-risk/20270122-identity-root");
    expect(read("docs/tasks/0108-identity-root.md").length).toBeGreaterThan(200);
  });

  it("README هر مرحلهٔ شکست و هر رویدادِ ریشه را نام می‌برد (مرحله/رویدادِ تازهٔ بی‌سند ممکن نیست)", () => {
    const readme = read("src/modules/identity-root/README.md");
    const types = read("src/modules/identity-root/types.ts");
    const stages = [...(types.match(/export type RootStage =([^;]*);/)?.[1] ?? "").matchAll(/"([a-z]+)"/g)].map((m) => m[1] as string);
    expect(stages.sort()).toEqual(["env", "http", "identity", "store", "timeout", "unexpected", "web"]);
    for (const s of stages) expect(readme, s).toContain(`\`${s}\``);
    for (const m of types.matchAll(/"(root\.[a-z-]+)"/g)) expect(readme, String(m[1])).toContain(String(m[1]));
  });

  it("AGENTS.md و high-risk-areas.md و known-pitfalls.md ماژول را معرفی می‌کنند", () => {
    expect(read("AGENTS.md")).toContain("src/modules/identity-root/");
    expect(read("docs/high-risk-areas.md")).toContain("src/modules/identity-root/");
    expect(read("docs/known-pitfalls.md")).toContain("identity-root");
  });
});
