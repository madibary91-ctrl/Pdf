/**
 * نگهبان منبع rate-store-purge (ADR-0104؛ در tooling چون ماژولِ خالص نباید node:fs را import کند): ماژول `process`، `globalThis`، `console`، `pg`، drizzle، ساعتِ سیستم، `Math.random` و SQL را نمی‌شناسد؛
 * ذخیره، زمان‌سنج و تصادف همه تزریقی است. به هیچ ماژولِ دیگری import نمی‌دهد. فقط فایل‌های منبعِ غیرِ‌آزمون و غیرِ test-kit بررسی می‌شوند.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as api from "../src/modules/rate-store-purge";

const DIR = join(__dirname, "..", "src", "modules", "rate-store-purge");
const strip = (c: string): string => c.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
const sources = readdirSync(DIR)
  .filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts") && n !== "test-kit.ts")
  .map((n) => ({ name: n, code: strip(readFileSync(join(DIR, n), "utf8")) }));

describe("rate-store-purge · نگهبان منبع", () => {
  it("فهرست فایل‌های منبع شناخته‌شده است (فایل تازه باید آگاهانه اضافه شود)", () => {
    expect(sources.map((s) => s.name).sort()).toEqual(["config.ts", "index.ts", "loop.ts", "types.ts"]);
  });

  it("process، globalThis، console، fetch، eval، require، import()، crypto و Math.random نیست", () => {
    const forbidden: [string, RegExp][] = [
      ["process", /(?<![\w-])process(?![\w-])/],
      ["globalThis", /\bglobalThis\b/],
      ["global", /\bglobal\b/],
      ["console", /\bconsole\b/],
      ["fetch", /\bfetch\s*\(/],
      ["eval/Function", /\b(eval|new\s+Function)\b/],
      ["require", /\brequire\s*\(/],
      ["import()", /import\s*\(/],
      ["crypto", /\bcrypto\b/],
      ["Math.random", /Math\s*\.\s*random/],
    ];
    for (const s of sources) for (const [label, re] of forbidden) expect(s.code, `${s.name}: ${label}`).not.toMatch(re);
  });

  it("Date، setTimeout، setInterval، setImmediate و queueMicrotask نیست (زمان‌سنج تزریقی)", () => {
    for (const s of sources) expect(s.code, s.name).not.toMatch(/\b(Date|setTimeout|clearTimeout|setInterval|clearInterval|setImmediate|queueMicrotask|performance)\b/);
  });

  it("importها فقط فایل‌های نسبیِ همین ماژول‌اند (نه ماژولِ دیگر، نه drizzle، pg یا node:)", () => {
    for (const s of sources) {
      for (const m of s.code.matchAll(/from\s+["']([^"']+)["']/g)) expect(/^\.\/[a-z-]+$/.test(m[1] as string), `${s.name}: ${m[1]}`).toBe(true);
      expect(s.code, s.name).not.toMatch(/\b(drizzle-orm|@\/|node:)/);
    }
  });

  it("هیچ واژهٔ SQL یا اتصال نیست (حذف را فقط rate-store-pg انجام می‌دهد؛ این حلقه فقط صدایش می‌زند)", () => {
    for (const s of sources) {
      expect(s.code, s.name).not.toMatch(/\b(SELECT|INSERT|UPDATE|DELETE|TRUNCATE|CREATE|ALTER|DROP|GRANT)\b/);
      expect(s.code, s.name).not.toMatch(/\b(new\s+Pool|drizzle\s*\(|\.execute\s*\(|\.transaction\s*\()/);
    }
  });

  it("تنها نقطهٔ تماس با ذخیره `purgeExpired` است و با `batchLimit` صدا زده می‌شود (هرگز بی‌سقف)", () => {
    const calls = sources.flatMap((s) => [...s.code.matchAll(/purgeExpired/g)].map(() => s.name));
    expect(new Set(calls)).toEqual(new Set(["config.ts", "types.ts"]));
    expect(sources.find((s) => s.name === "loop.ts")!.code).toMatch(/purge\(batchLimit\)/);
  });

  it("رابط عمومی دقیقاً همین است (صادراتِ تازه باید آگاهانه باشد)", () => {
    expect(Object.keys(api).sort()).toEqual(["PURGE_LIMITS", "createRatePurgeLoop"]);
    expect(Object.isFrozen(api.PURGE_LIMITS)).toBe(true);
    expect(Object.isFrozen(api.PURGE_LIMITS.batchLimit)).toBe(true);
  });

  it("هیچ `catch {}`ی که خطا را به‌صورتِ مقدار بازتاب دهد نیست؛ متنِ خطا (`message`/`stack`) خوانده نمی‌شود", () => {
    for (const s of sources) expect(s.code, s.name).not.toMatch(/\.(message|stack)\b/);
  });
});
