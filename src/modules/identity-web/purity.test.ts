/**
 * نگهبان منبع identity-web (ADR-0097): فقط ترجمهٔ Request/Response. به محیط (process، Date، تایمر، fetch، Buffer، node:*)،
 * پایگاه و بسته‌های بیرونی دست نمی‌زند؛ بدنه را **فقط** از راهِ سقف‌دارِ `body.ts` می‌خواند (هرگز `.json()/.text()/.arrayBuffer()/.formData()/.blob()/clone()`
 * که بی‌سقف می‌خوانند)؛ هیچ تصمیمِ امنیتی (کوکی، Origin، CSRF) را تکرار نمی‌کند. فقط فایل‌های محصول.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as api from "./index";

const DIR = __dirname;
const NON_PRODUCT = new Set(["test-kit.ts"]);
const strip = (c: string): string => c.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
const sources = readdirSync(DIR)
  .filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts") && !NON_PRODUCT.has(n))
  .map((n) => ({ name: n, code: strip(readFileSync(join(DIR, n), "utf8")) }));
const code = (name: string): string => sources.find((s) => s.name === name)?.code ?? "";

describe("identity-web · نگهبان منبع", () => {
  it("فهرست فایل‌های منبع شناخته‌شده است (فایل تازه باید آگاهانه اضافه شود)", () => {
    expect(sources.map((s) => s.name).sort()).toEqual(["body.ts", "index.ts", "response.ts", "types.ts", "web.ts"]);
  });

  it("به محیط دست نمی‌زند: process، globalThis، console، fetch، eval، require، import()، Math.random، Buffer، crypto جهانی", () => {
    const forbidden: [string, RegExp][] = [
      ["process", /(?<![\w-])process(?![\w-])/],
      ["globalThis", /\bglobalThis\b/],
      ["global", /\bglobal\b/],
      ["console", /\bconsole\b/],
      ["fetch", /\bfetch\s*\(/],
      ["eval/Function", /\b(eval|new\s+Function)\b/],
      ["require", /\brequire\s*\(/],
      ["import()", /import\s*\(/],
      ["Math.random", /Math\s*\.\s*random/],
      ["Buffer", /\bBuffer\b/],
      ["crypto جهانی", /\bcrypto\s*\./],
      ["window/document", /\b(window|document|localStorage|sessionStorage)\b/],
      ["env", /\.env\b/],
    ];
    for (const s of sources) for (const [label, re] of forbidden) expect(s.code, `${s.name}: ${label}`).not.toMatch(re);
  });

  it("Date و تایمرها نیست (آداپتور ساعت ندارد؛ مهلتِ کندخوانی با پلتفرم است)", () => {
    for (const s of sources) expect(s.code, s.name).not.toMatch(/\b(Date|setTimeout|clearTimeout|setInterval|setImmediate|queueMicrotask|performance)\b/);
  });

  it("importها فقط نسبی‌اند: هیچ ماژولِ دیگر، پکیج، node:، پایگاه یا next نیست (آداپتور فقط به پورتِ ساختاری وابسته است)", () => {
    for (const s of sources) {
      for (const m of s.code.matchAll(/\bfrom\s+["']([^"']+)["']/g)) expect(/^\.\/[a-z-]+$/.test(m[1] as string), `${s.name}: ${m[1]}`).toBe(true);
      expect(s.code, s.name).not.toMatch(/@\/|\b(drizzle-orm|node:|pg\b|next\/|react)/);
    }
  });

  it("هرگز متنِ استثنا را نمی‌گیرد (catch بدونِ متغیر) و stack/cause را نمی‌خواند و نمی‌پرتابد", () => {
    for (const s of sources) {
      expect(s.code, `${s.name}: catch(e)`).not.toMatch(/\bcatch\s*\(\s*\(?\s*[A-Za-z_$]/);
      expect(s.code, `${s.name}: .stack`).not.toMatch(/\.\s*(stack|cause)\b/);
      expect(s.code, `${s.name}: throw`).not.toMatch(/\bthrow\b/);
    }
  });

  it("بدنه فقط با خواننده‌ی سقف‌دارِ body.ts خوانده می‌شود (هیچ خواندنِ بی‌سقف)", () => {
    for (const s of sources) {
      expect(s.code, `${s.name}: بی‌سقف`).not.toMatch(/\.\s*(json|text|arrayBuffer|formData|blob|bytes|clone)\s*\(/);
      if (s.name !== "body.ts") expect(s.code, `${s.name}: getReader`).not.toMatch(/\.\s*getReader\b|\brequest\s*\.\s*body\b/);
    }
    expect(code("body.ts")).toMatch(/getReader\(\)/);
    expect(code("body.ts")).toMatch(/total\s*>\s*maxBytes/);
    expect(code("body.ts")).toMatch(/fatal:\s*true/);
  });

  it("تصمیمِ امنیتیِ هسته تکرار نمی‌شود: بی‌Origin/CSRF/کوکیِ نشست/SameSite/HttpOnly در این ماژول", () => {
    for (const s of sources.filter((x) => x.name !== "response.ts")) expect(s.code, s.name).not.toMatch(/HttpOnly|SameSite|Max-Age|Set-Cookie|__Host|csrf|allowedOrigins/i);
    // response.ts فقط نامِ سرایندِ `set-cookie` را برای append/ردِ دورزدن می‌داند، نه ویژگی‌های کوکی.
    expect(code("response.ts")).not.toMatch(/HttpOnly|SameSite|Max-Age|__Host|csrf/i);
    // خواندنِ Origin/Content-Type فقط برای تصمیمِ «بدنه بخوانم یا نه» است، نه سیاستِ پذیرش.
    expect(code("web.ts")).not.toMatch(/allowed|includes\(|startsWith|endsWith/);
  });

  it("پاسخ‌ها: کوکی فقط با append (هرگز set/ادغام) و SameSite=None/Domain هرگز", () => {
    expect(code("response.ts")).toMatch(/headers\.append\("set-cookie"/);
    expect(code("response.ts")).not.toMatch(/headers\.set\(\s*"set-cookie"/i);
    for (const s of sources) expect(s.code, s.name).not.toMatch(/SameSite=None|Domain\s*=/i);
  });

  it("رابط عمومی بسته است (فهرستِ دقیقِ صادرات)", () => {
    expect(Object.keys(api).sort()).toEqual(["BODY_LIMITS", "createIdentityWeb"]);
  });

  it("پوستهٔ آزمون (test-kit) و readJsonBody/toWebResponse از رابط صادر نمی‌شوند", () => {
    expect(code("index.ts")).not.toMatch(/test-kit|readJsonBody|toWebResponse|webError/);
  });
});
