/**
 * نگهبانِ کد منبعِ identity (ADR-0092؛ در tooling چون ماژول نباید node:fs را import کند): محیط (node:crypto، Date) فقط در `system.ts`،
 * بی‌تصادفِ ناامن/لاگ/محیط/شبکه، هرگز متنِ استثنا را نمی‌گیرد، مقایسهٔ رازها زمان‌ثابت است، و پوستهٔ تست از رابط صادر نمی‌شود.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HIGH_RISK_MODULES } from "./git-discipline";
import { MODULES } from "../src/modules/registry";

const DIR = join(__dirname, "..", "src", "modules", "identity");
const strip = (c: string): string => c.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
const all = readdirSync(DIR).filter((n) => n.endsWith(".ts"));
const sources = all.filter((n) => !n.endsWith(".test.ts") && n !== "test-kit.ts").map((n) => ({ name: n, code: strip(readFileSync(join(DIR, n), "utf8")) }));
const code = (n: string): string => (sources.find((s) => s.name === n) as { code: string }).code;
const others = sources.filter((s) => s.name !== "system.ts");

describe("identity · مرزهای کد منبع", () => {
  it("فهرست فایل‌های منبع شناخته‌شده است (فایل تازه باید آگاهانه اضافه شود)", () => {
    expect(sources.map((s) => s.name).sort()).toEqual(["authz.ts", "config.ts", "hex.ts", "index.ts", "memory-store.ts", "otp.ts", "phone.ts", "service.ts", "session.ts", "system.ts", "types.ts"]);
  });

  it("registry: وابسته فقط به shared-types، غیرخالص، بازبینیِ انسانی و در فهرستِ پرریسک", () => {
    const m = MODULES.find((x) => x.name === "identity");
    expect(m).toMatchObject({ dependsOn: ["shared-types"], pure: false, humanReview: true });
    expect(HIGH_RISK_MODULES).toContain("identity");
  });

  it("importها فقط نسبی‌اند؛ هیچ پکیج/ماژولِ دیگر/پایگاه (حتی shared-types) وارد نمی‌شود، جز node:crypto در system.ts", () => {
    for (const s of sources) {
      const specs = [...s.code.matchAll(/\bfrom\s+"([^"]+)"/g), ...s.code.matchAll(/\bimport\s*\(\s*"([^"]+)"/g), ...s.code.matchAll(/\brequire\s*\(\s*"([^"]+)"/g)].map((m) => m[1] as string);
      for (const sp of specs) {
        if (s.name === "system.ts" && (sp === "node:crypto" || sp.startsWith("./"))) continue;
        expect(sp.startsWith("./"), `${s.name}: ${sp}`).toBe(true);
      }
    }
  });

  it("هیچ فایلی (جز system.ts) به محیط دست نمی‌زند: Date، process، Math.random، fetch، تایمر، console، eval، require، globalThis، Buffer", () => {
    const forbidden: [string, RegExp][] = [
      ["Date", /\bDate\b/], ["process", /\bprocess\b/], ["Math.random", /Math\s*\.\s*random/], ["fetch", /\bfetch\s*\(/],
      ["timers", /\bset(Timeout|Interval|Immediate)\s*\(/], ["console", /\bconsole\b/], ["eval/Function", /\b(eval|new\s+Function)\b/],
      ["require", /\brequire\s*\(/], ["globalThis", /\bglobalThis\b/], ["Buffer", /\bBuffer\b/], ["crypto", /\bcrypto\.(subtle|getRandomValues|randomUUID)/],
      ["performance", /\bperformance\b/], ["window", /\b(window|document)\s*\.|\b(localStorage|sessionStorage)\b/], ["env", /\.env\b/],
    ];
    for (const s of others) for (const [label, re] of forbidden) expect(s.code, `${s.name}: ${label}`).not.toMatch(re);
  });

  it("system.ts: تنها جای node:crypto و Date.now؛ هر کدام فقط یک‌بار", () => {
    const c = code("system.ts");
    expect((c.match(/\bDate\.now\(\)/g) ?? []).length).toBe(1);
    expect((c.match(/from "node:crypto"/g) ?? []).length).toBe(1);
    expect(c).not.toMatch(/Math\s*\.\s*random|console|process\b/);
    expect(c).toMatch(/timingSafeEqual/);
  });

  it("هرگز متنِ استثنا را نمی‌گیرد (catch بدونِ متغیر) و تنها hex.ts/otp.ts می‌پرتابند", () => {
    for (const s of sources) {
      expect(s.code, `${s.name}: catch(e)`).not.toMatch(/\bcatch\s*\(/);
      expect(s.code, `${s.name}: .message`).not.toMatch(/\.\s*(message|stack)\b/);
      if (!["hex.ts", "otp.ts"].includes(s.name)) expect(s.code, `${s.name}: throw`).not.toMatch(/\bthrow\b/);
    }
  });

  it("رازها با === مقایسه نمی‌شوند (فقط equalHex)", () => {
    for (const s of sources) {
      // مقایسه با null/undefined/"string" (بررسیِ نوع/وجود) راز را نمی‌سنجد.
      expect(s.code, `${s.name}: codeMac`).not.toMatch(/codeMac\s*[!=]==(?!\s*(null\b|undefined\b|"string"))|[!=]==\s*[\w.]*codeMac\b/);
      expect(s.code, `${s.name}: tokenHash`).not.toMatch(/tokenHash\s*[!=]==(?!\s*(null\b|undefined\b|"string"))|[!=]==\s*[\w.]*tokenHash\b/);
      expect(s.code, `${s.name}: expected`).not.toMatch(/\bexpected\s*[!=]==/);
    }
    expect(code("otp.ts")).toMatch(/equalHex\(/);
    expect(code("service.ts")).toMatch(/equalHex\(/);
  });

  it("هیچ فایلی حالتِ سطحِ ماژولِ تغییرپذیر ندارد (let/var در سطحِ بالا)", () => {
    for (const s of sources) expect(s.code, s.name).not.toMatch(/^(let|var)\s/m);
  });

  it("هر کلید/رازِ پیش‌فرض در منبع نیست؛ secret بی‌پیش‌فرض است", () => {
    const c = code("config.ts");
    expect(c).not.toMatch(/secret\s*:\s*["'`]/);
    expect(c).toMatch(/SECRET_LIMITS/);
  });

  it("رابط عمومی: memory-store، system و test-kit صادر نمی‌شوند", () => {
    const idx = code("index.ts");
    for (const n of ["memory-store", "system", "test-kit", "hex"]) expect(idx, n).not.toMatch(new RegExp(`from\\s+"\\./${n}"`));
    expect(all.filter((n) => n.endsWith(".test.ts")).length).toBeGreaterThanOrEqual(8);
  });

  it("هیچ فایلِ رابط (src/app) هنوز identity را import نمی‌کند (به مسیرِ محصول وصل نیست)", () => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
    for (const f of walk(join(__dirname, "..", "src", "app")).filter((p) => /\.(ts|tsx)$/.test(p))) expect(readFileSync(f, "utf8"), f).not.toMatch(/modules\/identity/);
  });

  it("پیام‌های خطا در service.ts ثابت‌اند: هیچ قالبِ `${…}` در MESSAGES نیست", () => {
    const block = code("service.ts").slice(code("service.ts").indexOf("const MESSAGES"), code("service.ts").indexOf("const RETRYABLE"));
    expect(block).not.toContain("${");
  });
});
