/**
 * نگهبان منبع rate-purge-probe (ADR-0106؛ در tooling چون ماژولِ خالص نباید node:fs را import کند): بی‌importِ هیچ ماژولِ دیگر یا بسته؛ بی‌process/globalThis/console/fetch/Date/تایمر/تصادف؛
 * بی‌پایگاه/SQL؛ بی‌خواندنِ متنِ خطا. فقط فایل‌های محصول (نه *.test.ts و کمک‌تست).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as api from "../src/modules/rate-purge-probe";

const DIR = join(__dirname, "..", "src", "modules", "rate-purge-probe");
const strip = (c: string): string => c.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
const sources = readdirSync(DIR)
  .filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts") && n !== "test-kit.ts")
  .map((n) => ({ name: n, code: strip(readFileSync(join(DIR, n), "utf8")) }));

describe("rate-purge-probe · نگهبان منبع", () => {
  it("فهرستِ فایل‌های منبع شناخته‌شده است (فایل تازه باید آگاهانه اضافه شود)", () => {
    expect(sources.map((s) => s.name).sort()).toEqual(["evaluate.ts", "http.ts", "index.ts", "slot.ts", "snapshot.ts", "types.ts"]);
  });

  it.each([
    ["process", /\bprocess\b/],
    ["globalThis", /\bglobalThis\b/],
    ["console", /\bconsole\b/],
    ["fetch", /\bfetch\s*\(/],
    ["eval/Function", /\b(eval|new\s+Function)\b/],
    ["require", /\brequire\s*\(/],
    ["crypto", /\bcrypto\b/],
    ["Math.random", /Math\.random/],
    ["Date", /\bDate\b/],
    ["setTimeout/setInterval/setImmediate/queueMicrotask", /\b(setTimeout|setInterval|setImmediate|queueMicrotask)\b/],
    ["performance", /\bperformance\b/],
    ["import()", /\bimport\s*\(/],
    ["exit", /\bexit\b/],
  ])("هیچ فایلی از %s استفاده نمی‌کند", (_n, re) => {
    for (const s of sources) expect(s.code, s.name).not.toMatch(re);
  });

  it("importها فقط فایل‌های نسبیِ همین ماژول‌اند؛ نه ماژولِ دیگر، نه @/، نه node:، نه بسته", () => {
    for (const s of sources) {
      for (const m of s.code.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)) expect(m[1], `${s.name}: ${m[1]}`).toMatch(/^\.\/[a-z-]+$/);
    }
  });

  it("هیچ واژهٔ SQL یا ساختنِ اتصال نیست", () => {
    for (const s of sources) expect(s.code, s.name).not.toMatch(/\b(SELECT|INSERT|DELETE|UPDATE|TRUNCATE)\b|drizzle|\bpg\b|Pool\b|\.query\s*\(/);
  });

  it("متنِ خطا (`message`/`stack`/`cause`) خوانده نمی‌شود", () => {
    for (const s of sources) expect(s.code, s.name).not.toMatch(/\.(message|stack|cause)\b/);
  });

  it("catch همیشه بی‌متغیرِ خطاست (خطا هرگز بازتاب نمی‌شود)", () => {
    for (const s of sources) expect(s.code, s.name).not.toMatch(/catch\s*\(/);
  });

  it("رابط عمومی دقیقاً همین است (صادراتِ تازه باید آگاهانه باشد)", () => {
    expect(Object.keys(api).sort()).toEqual(["FAILING_THRESHOLD", "PROBE_KINDS", "RATE_PURGE_PROBE_KEY", "installProbeSource", "isProbeKind", "probeHttpResponse", "probeRatePurge", "removeProbeSource"]);
  });
});
