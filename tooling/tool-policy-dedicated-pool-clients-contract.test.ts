/**
 * قراردادهای نامرئیِ شنوندهٔ کلاینتِ اجاره‌شدهٔ استخرِ اختصاصیِ میزبانِ سیاست (ADR-0085) که با آزمونِ رفتاری دیده نمی‌شوند:
 *  ۱) در بازکننده، شنوندهٔ استخر و `watchClients` پیش از `wrap` (و پیش از بازگشتِ `db`) نصب می‌شوند؛ هر دو به **همان** گزارشگر می‌روند؛
 *  ۲) گلو همچنان `@/db`، `process.env`، `console.` و `.message`/`.stack` ندارد (رازها در لاگ نمی‌آیند)؛
 *  ۳) بازکننده خودش `pool.on("connect")` نمی‌زند (آزمون‌های قفل‌شدهٔ ۰۰۸۳ هر `on` را می‌شمارند)؛ فقط درایورِ واقعی می‌زند؛
 *  ۴) فرایندِ فرزندِ آزمون آزمون نیست و استخرِ مشترک را باز نمی‌کند؛
 *  ۵) مستندات (ADR، task، راهنما، AGENTS) همین قرارداد را می‌گویند.
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const SRC = read("src/instrumentation-policy-db.ts");
/** بدنهٔ کد بدونِ توضیح‌ها (توضیحِ فارسیِ فایل واژهٔ message دارد؛ فقط کدِ اجرایی سنجیده می‌شود). */
const CODE = SRC.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("استخرِ اختصاصی · قراردادهای شنوندهٔ کلاینت (ADR-0085)", () => {
  it("ترتیبِ نصب: pool.on('error', report) ⇒ watchClients(pool, report) ⇒ driver.wrap؛ db پیش از نگهبان ساخته نمی‌شود", () => {
    const iError = CODE.indexOf('pool.on("error", report)');
    const iWatch = CODE.indexOf("driver.watchClients?.(pool, report)");
    const iWrap = CODE.indexOf("driver.wrap(pool)");
    expect(iError).toBeGreaterThan(0);
    expect(iWatch).toBeGreaterThan(iError);
    expect(iWrap).toBeGreaterThan(iWatch);
  });

  it("هر دو مسیر همان گزارشگرِ حذفِ‌تکرار را می‌گیرند (WeakSet)؛ نه لاگِ مستقیمِ جدا", () => {
    expect(CODE).toMatch(/new WeakSet<object>\(\)/);
    expect(CODE.match(/safeLog\(log, \{ type: "pool\.error"/g)).toHaveLength(1);
  });

  it("کدِ اجرایی: @/db، process.env، console. و .message/.stack ندارد", () => {
    expect(CODE).not.toMatch(/from\s+["']@\/db/);
    expect(CODE).not.toMatch(/process\.env/);
    expect(CODE).not.toMatch(/console\./);
    expect(CODE).not.toMatch(/\.(message|stack)\b/);
  });

  it("بازکننده خودش رویدادِ connect را نمی‌شنود؛ فقط درایورِ واقعی (watchClients) می‌شنود", () => {
    const opener = CODE.slice(CODE.indexOf("export function selectPolicyDatabaseOpener"));
    expect(opener).not.toMatch(/\.on\(\s*["']connect["']/);
    const driver = CODE.slice(CODE.indexOf("export const nodePostgresDriver"), CODE.indexOf("export function isValidPolicyDatabaseUrl"));
    expect(driver).toMatch(/watchClients:/);
    expect(driver).toMatch(/"connect"/);
    expect(driver).toMatch(/\.on\("error", onError\)/);
  });

  it("شکست‌بسته در کد: نصبِ ناموفق استخر را می‌بندد و دوباره می‌پرتابد", () => {
    expect(CODE).toMatch(/try\s*\{\s*driver\.watchClients\?\.\(pool, report\);\s*\}\s*catch \(e\) \{\s*void end\(\)\.catch\(\(\) => undefined\);\s*throw e;\s*\}/);
  });

  it("فرایندِ فرزند: آزمون نیست، استخرِ مشترک را باز نمی‌کند و با کدِ تولیدی می‌سازد", () => {
    expect(existsSync(new URL("./tool-policy-dedicated-pool.child.ts", import.meta.url))).toBe(true);
    const child = read("tooling/tool-policy-dedicated-pool.child.ts");
    expect(child).toContain("selectPolicyDatabaseOpener");
    expect(child).toContain("SHARED_MUST_NOT_OPEN");
    expect(child).not.toMatch(/from\s+["']@\/db/);
  });

  it("مستندات همین قرارداد را می‌گویند", () => {
    const adr = read("docs/adr/0085-tool-policy-client-guard.md");
    for (const k of ["watchClients", "WeakSet", "شکست‌بسته", "pool.error", "ADR-0084", "ADR-0083"]) expect(adr, k).toContain(k);
    expect(read("docs/tasks/0082-tool-policy-client-guard.md")).toContain("watchClients");
    expect(read("docs/runbooks/tool-policy-roles.md")).toContain("ADR-0085");
    expect(read("AGENTS.md")).toContain("watchClients");
    expect(read("docs/high-risk-areas.md")).toContain("ADR-0085");
    expect(read("docs/known-pitfalls.md")).toContain("ADR-0085");
  });
});
