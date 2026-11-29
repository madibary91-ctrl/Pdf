/**
 * نگهبان منبع identity-ratelimit (ADR-0098؛ ماژولِ خالص نمی‌تواند `node:fs` بخواند، پس نگهبان در tooling است): خالص و بی‌محیط. فقط فایل‌های محصول. هیچ تصمیمِ هویتی/کوکی/Origin در این ماژول نیست
 * و هیچ ماژولِ دیگری import نمی‌شود (دستگیره فقط `(Request)=>Promise<Response>` است).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as api from "../src/modules/identity-ratelimit";

const DIR = join(__dirname, "..", "src", "modules", "identity-ratelimit");
const strip = (c: string): string => c.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
const sources = readdirSync(DIR)
  .filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts"))
  .map((n) => ({ name: n, code: strip(readFileSync(join(DIR, n), "utf8")) }));
const code = (name: string): string => sources.find((s) => s.name === name)?.code ?? "";

describe("identity-ratelimit · نگهبان منبع", () => {
  it("فهرست فایل‌های منبع شناخته‌شده است (فایل تازه باید آگاهانه اضافه شود)", () => {
    expect(sources.map((s) => s.name).sort()).toEqual(["client-ip.ts", "guard.ts", "index.ts", "limiter.ts", "memory-store.ts", "types.ts"]);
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
      ["crypto", /\bcrypto\b/],
      ["window/document", /\b(window|document|localStorage|sessionStorage)\b/],
      ["env", /\.env\b/],
    ];
    for (const s of sources) for (const [label, re] of forbidden) expect(s.code, `${s.name}: ${label}`).not.toMatch(re);
  });

  it("Date و تایمرها نیست (ساعت فقط از پورتِ تزریقی)", () => {
    for (const s of sources) expect(s.code, s.name).not.toMatch(/\b(Date|setTimeout|clearTimeout|setInterval|setImmediate|queueMicrotask|performance)\b/);
  });

  it("importها فقط نسبی‌اند: هیچ ماژولِ دیگر، پکیج، node:، پایگاه یا next نیست", () => {
    for (const s of sources) {
      for (const m of s.code.matchAll(/\bfrom\s+[\"']([^\"']+)[\"']/g)) expect(/^\.\/[a-z-]+$/.test(m[1] as string), `${s.name}: ${m[1]}`).toBe(true);
      expect(s.code, s.name).not.toMatch(/@\/|\b(drizzle-orm|node:|pg\b|next\/|react)/);
    }
  });

  it("هرگز متنِ استثنا را نمی‌گیرد (catch بدونِ متغیر) و stack/cause را نمی‌خواند", () => {
    for (const s of sources) {
      expect(s.code, `${s.name}: catch(e)`).not.toMatch(/\bcatch\s*\(\s*\(?\s*[A-Za-z_$]/);
      expect(s.code, `${s.name}: .stack`).not.toMatch(/\.\s*(stack|cause)\b/);
    }
  });

  it("throw فقط در دو جا: ذخیرهٔ حافظه (شکست‌بسته) و دادهٔ خرابِ limiter (داخلِ try)", () => {
    for (const s of sources.filter((x) => !["limiter.ts", "memory-store.ts"].includes(x.name))) expect(s.code, s.name).not.toMatch(/\bthrow\b/);
    expect(code("limiter.ts").match(/\bthrow\b/g)).toHaveLength(1);
  });

  it("limiter: «مجاز» فقط با `=== true`ِ دقیقِ swap و همهٔ ناهنجاری‌ها unavailable است", () => {
    expect(code("limiter.ts")).toMatch(/\(await st\.swap\([^)]*\)\)\s*===\s*true/);
    expect(code("limiter.ts")).not.toMatch(/allowed:\s*true[^}]*catch/);
  });

  it("guard: فقط `allowed === true` عبور می‌دهد؛ هیچ بدنه‌ای خوانده نمی‌شود؛ بی‌کوکی", () => {
    const g = code("guard.ts");
    expect(g).toMatch(/d\.allowed\s*===\s*true/);
    expect(g).not.toMatch(/\.\s*(json|text|arrayBuffer|formData|blob|bytes|clone)\s*\(/);
    expect(g).not.toMatch(/request\s*\.\s*body\b|getReader/);
    expect(g).not.toMatch(/set-cookie|Set-Cookie|Cookie/i);
  });

  it("client-ip: سرایندِ فهرستیِ جعل‌پذیر فقط از راست و با شمارِ پروکسی خوانده می‌شود (هرگز چپ‌ترین/[0])", () => {
    const c = code("client-ip.ts");
    expect(c).toMatch(/parts\.length\s*-\s*n\b/);
    expect(c).not.toMatch(/parts\[0\]/);
    expect(c).not.toMatch(/process|socket|remoteAddress/);
  });

  it("تصمیمِ هویتی تکرار نمی‌شود: بی‌Origin/CSRF/نشست/SameSite در این ماژول", () => {
    for (const s of sources) expect(s.code, s.name).not.toMatch(/HttpOnly|SameSite|__Host|csrf|allowedOrigins|\bOrigin\b/i);
  });

  it("نامِ ماژول‌های هویتیِ دیگر در هیچ `.ts`ی نیست (آزمون‌های «وصل‌نشدن» دست‌نخورده می‌مانند)", () => {
    const others = [["identity", "http"], ["identity", "web"], ["identity", "store", "pg"]].map((p) => p.join("-"));
    for (const s of sources) for (const o of others) expect(readFileSync(join(DIR, s.name), "utf8"), `${s.name}: ${o}`).not.toContain(o);
  });

  it("رابط عمومی بسته است (فهرستِ دقیقِ صادرات)", () => {
    expect(Object.keys(api).sort()).toEqual([
      "LIMITS", "MEMORY_STORE_LIMITS", "UNAVAILABLE_RETRY_SEC", "createClientIpResolver", "createMemoryRateStore", "createRateLimitGuard", "createRateLimiter", "isValidSubject", "normalizeIp", "subjectsFromClientIp",
    ]);
  });
});
