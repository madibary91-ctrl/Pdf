/**
 * نگهبان منبع identity-env (ADR-0110): خالص و بی‌محیط. به `process`/`Date`/تایمر/`node:*`/شبکه/پایگاه دست نمی‌زند، از هیچ ماژولِ دیگر
 * import نمی‌کند، هرگز نمی‌پرتابد و متنِ استثنا را نمی‌خواند. فقط فایل‌های محصول.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as api from "../src/modules/identity-env";

const DIR = join(__dirname, "..", "src", "modules", "identity-env");
// فایل‌های آزمون این‌جا (tooling) است نه در ماژول: ماژولِ خالص نباید node:fs/path/util را import کند (قاعدهٔ boundaries.ts).
const NON_PRODUCT = new Set(["test-kit.ts"]);
const strip = (c: string): string => c.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
const sources = readdirSync(DIR)
  .filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts") && !NON_PRODUCT.has(n))
  .map((n) => ({ name: n, code: strip(readFileSync(join(DIR, n), "utf8")) }));

describe("identity-env · نگهبان منبع", () => {
  it("فهرستِ فایل‌های منبع شناخته‌شده است (فایلِ تازه باید آگاهانه اضافه شود)", () => {
    expect(sources.map((s) => s.name).sort()).toEqual(["index.ts", "names.ts", "origin.ts", "resolve.ts", "secret.ts", "types.ts"]);
  });

  it("به محیط دست نمی‌زند: process، globalThis، console، fetch، eval، require، import()، Math.random، Buffer، crypto، env", () => {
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
      ["crypto", /\bcrypto\b/i],
      ["window/document", /\b(window|document|localStorage|sessionStorage)\b/],
      ["env خوانی", /\.env\b|process\.env/],
    ];
    for (const s of sources) for (const [label, re] of forbidden) expect(s.code, `${s.name}: ${label}`).not.toMatch(re);
  });

  it("Date و تایمرها نیست", () => {
    for (const s of sources) expect(s.code, s.name).not.toMatch(/\b(Date|setTimeout|clearTimeout|setInterval|setImmediate|queueMicrotask|performance)\b/);
  });

  it("importها فقط نسبی‌اند: هیچ ماژولِ دیگر، پکیج، node:، پایگاه یا next نیست", () => {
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

  it("هیچ مقداری از env در رشتهٔ الگو قالب‌بندی نمی‌شود: درون‌یابی‌ها فقط نامِ ثابت/کلیدِ کوتاه‌شده/اندیس/حد/جملهٔ ثابتِ سنجش‌اند", () => {
    const allowed = /^(name|key|why|i|label|ENV_NAMES\.\w+|ENV_LIMITS\.\w+|k\.slice\(0, ENV_LIMITS\.keyEchoMax\)|echoKey\(key\))$/;
    let total = 0;
    for (const s of sources) {
      for (const m of s.code.matchAll(/\$\{([^}]+)\}/g)) {
        total++;
        expect(allowed.test((m[1] as string).trim()), `${s.name}: \${${m[1]}}`).toBe(true);
      }
    }
    expect(total).toBeGreaterThan(10);
  });

  it("رابطِ عمومی دقیقاً همین است", () => {
    expect(Object.keys(api).sort()).toEqual(["ENV_LIMITS", "ENV_NAMES", "KNOWN_AUTH_ENV", "resolveAuthEnv"]);
  });
});
