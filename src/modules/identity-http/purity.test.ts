/**
 * نگهبان منبع identity-http (ADR-0096): ماژول به محیط (process، Date، console، fetch، تایمر، Buffer، node:*)، پایگاه و بسته‌های بیرونی دست نمی‌زند؛
 * ساعت، رمزنگاری و سرویس هویت همه تزریقی‌اند. تنها import از ماژولِ دیگر `import type` از `@/modules/identity` است (هیچ مقدارِ زمان‌اجرایی).
 * هرگز متنِ استثنا را نمی‌گیرد، SameSite=None نمی‌سازد و `HttpOnly` را فقط در cookie.ts می‌نویسد. فقط فایل‌های محصول.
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

describe("identity-http · نگهبان منبع", () => {
  it("فهرست فایل‌های منبع شناخته‌شده است (فایل تازه باید آگاهانه اضافه شود)", () => {
    expect(sources.map((s) => s.name).sort()).toEqual(["config.ts", "cookie.ts", "csrf.ts", "http.ts", "index.ts", "origin.ts", "response.ts", "types.ts"]);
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
      ["crypto جهانی", /\bcrypto\s*\.\s*(subtle|getRandomValues|randomUUID)/],
      ["window/document", /\b(window|document|localStorage|sessionStorage)\b/],
      ["env", /\.env\b/],
    ];
    for (const s of sources) for (const [label, re] of forbidden) expect(s.code, `${s.name}: ${label}`).not.toMatch(re);
  });

  it("Date و تایمرها نیست (ساعت تزریقی)", () => {
    for (const s of sources) expect(s.code, s.name).not.toMatch(/\b(Date|setTimeout|clearTimeout|setInterval|setImmediate|queueMicrotask|performance)\b/);
  });

  it("importها فقط نسبی‌اند یا `import type` از @/modules/identity؛ هیچ پکیج/node:/پایگاه نیست", () => {
    for (const s of sources) {
      for (const m of s.code.matchAll(/\bfrom\s+["']([^"']+)["']/g)) {
        const spec = m[1] as string;
        expect(/^\.\/[a-z-]+$/.test(spec) || spec === "@/modules/identity", `${s.name}: ${spec}`).toBe(true);
      }
      expect(s.code, s.name).not.toMatch(/\b(drizzle-orm|@\/db|node:|pg\b)/);
    }
    const typed = sources.filter((s) => /from\s+["']@\/modules\/identity["']/.test(s.code));
    expect(typed.map((s) => s.name)).toEqual(["types.ts"]);
    for (const s of typed) for (const line of s.code.split("\n").filter((l) => /from\s+["']@\/modules\/identity["']/.test(l))) expect(line, s.name).toMatch(/^\s*(import|export)\s+type\b/);
  });

  it("هرگز متنِ استثنا را نمی‌گیرد (catch بدونِ متغیر) و stack/cause را نمی‌خواند", () => {
    for (const s of sources) {
      expect(s.code, `${s.name}: catch(e)`).not.toMatch(/\bcatch\s*\(/);
      expect(s.code, `${s.name}: .stack`).not.toMatch(/\.\s*(stack|cause)\b/);
      expect(s.code, `${s.name}: throw`).not.toMatch(/\bthrow\b/);
    }
  });

  it("ویژگی‌های کوکی فقط در cookie.ts ساخته می‌شوند و SameSite=None/Domain هرگز", () => {
    for (const s of sources.filter((x) => x.name !== "cookie.ts")) expect(s.code, s.name).not.toMatch(/HttpOnly|SameSite=|Max-Age=|Path=\/|Set-Cookie/i);
    for (const s of sources) {
      expect(s.code, s.name).not.toMatch(/SameSite=None/i);
      expect(s.code, s.name).not.toMatch(/Domain\s*=/i);
    }
    expect(code("cookie.ts")).toMatch(/HttpOnly/);
    expect(code("cookie.ts")).toMatch(/__Host-sid/);
  });

  it("مقایسهٔ نشانهٔ CSRF فقط با equalHex و فقط در csrf.ts (نه === روی راز)", () => {
    expect(code("csrf.ts")).toMatch(/equalHex/);
    for (const s of sources.filter((x) => x.name !== "csrf.ts")) expect(s.code, s.name).not.toMatch(/\.\s*(equalHex|hmacSha256Hex)\s*\(/);
  });

  it("سیاستِ مبدأ فقط در origin.ts: فهرستِ مجاز با includes (برابریِ دقیق)، بی‌regex/startsWith/endsWith روی Origin", () => {
    expect(code("origin.ts")).toMatch(/allowed\.includes\(/);
    for (const s of sources) expect(s.code, s.name).not.toMatch(/origin[^\n]*\.(startsWith|endsWith|indexOf|match|test)\(/i);
  });

  it("رابط عمومی بسته است (فهرستِ دقیقِ صادرات)", () => {
    expect(Object.keys(api).sort()).toEqual(["CSRF_HEADER", "HTTP_LIMITS", "PLAIN_COOKIE_NAME", "SECURE_COOKIE_NAME", "createIdentityHttp", "resolveHttpConfig"]);
  });

  it("پوستهٔ آزمون (test-kit) از رابط صادر نمی‌شود", () => {
    expect(code("index.ts")).not.toMatch(/test-kit/);
  });
});
