/**
 * نگهبانِ مخزن و منبعِ rate-store-purge-bootstrap (ADR-0105؛ در tooling چون ماژول نباید node:fs بخواند):
 *  - registry: لایهٔ ۶، وابسته فقط به rate-store-pg و rate-store-purge؛ تنها مصرف‌کنندهٔ بیرونی گلوی `src/instrumentation-rate-purge.ts` است؛
 *  - ماژول `process`/`globalThis`/`console`/`Date`/`Math.random`/تایمر/`exit` را نمی‌شناسد، متنِ خطا نمی‌خواند و `close` را هرگز صدا نمی‌زند (فقط `release`)؛
 *  - importها فقط فایل‌های همین ماژول و دو رابطِ عمومیِ مجاز؛ رابط عمومی بسته است؛
 *  - پورت‌ها ساختاری‌اند: `openSharedDatabase`، `createNodeTimer` و `createNodeSignalSource`ِ واقعی بی‌cast پذیرفته می‌شوند (نوعی با `tsc`)؛
 *  - هر متغیرِ env در README و AGENTS.md مستند است؛ `register()` حلقه را در try/catchِ جدا ثبت می‌کند.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { openSharedDatabase } from "../src/instrumentation-shared";
import * as api from "../src/modules/rate-store-purge-bootstrap";
import { KNOWN_ENV } from "../src/modules/rate-store-purge-bootstrap";
import type { PurgeBootstrapConfig } from "../src/modules/rate-store-purge-bootstrap";
import { MODULES } from "../src/modules/registry";
import { createNodeSignalSource } from "../src/modules/settlement-host";
import { createNodeTimer } from "../src/modules/settlement-runtime";

const ROOT = join(__dirname, "..");
const MOD = join(ROOT, "src", "modules", "rate-store-purge-bootstrap");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const strip = (c: string): string => c.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
const walk = (dir: string, out: string[] = []): string[] => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
};
const sources = readdirSync(MOD)
  .filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts") && n !== "test-kit.ts")
  .map((n) => ({ name: n, code: strip(readFileSync(join(MOD, n), "utf8")) }));

/** قفلِ زمانِ کامپایل: اگر پورت‌ها واگرا شوند `tsc` قرمز می‌شود (بی‌cast). */
const asOpen: PurgeBootstrapConfig["openDatabase"] = openSharedDatabase;
const asTimer: PurgeBootstrapConfig["timer"] = createNodeTimer();
const asSignals: NonNullable<PurgeBootstrapConfig["signals"]> = createNodeSignalSource();
void asOpen;
void asTimer;
void asSignals;

describe("rate-store-purge-bootstrap · مخزن و سیم‌کشی", () => {
  it("registry: لایهٔ ۶، وابسته فقط به rate-store-pg و rate-store-purge، ناخالص", () => {
    const m = MODULES.find((x) => x.name === "rate-store-purge-bootstrap");
    expect(m).toMatchObject({ layer: 6, step: 8, dependsOn: ["rate-store-pg", "rate-store-purge"], pure: false, humanReview: false });
  });

  it("تنها مصرف‌کنندهٔ بیرونیِ ماژول در src گلوی instrumentation-rate-purge (و آزمونش) است؛ src/app هرگز", () => {
    const users = walk(join(ROOT, "src"))
      .map((f) => relative(ROOT, f).split(sep).join("/"))
      .filter((p) => !p.startsWith("src/modules/rate-store-purge-bootstrap/") && !p.endsWith("registry.ts"))
      .filter((p) => /rate-store-purge-bootstrap/.test(read(p)));
    expect(users.sort()).toEqual(["src/instrumentation-rate-purge.test.ts", "src/instrumentation-rate-purge.ts"]);
  });

  it("process.env/Date/Math.random/console فقط در گلو؛ گلو exit نمی‌زند و `@/db` را مستقیم نمی‌خواند", () => {
    const glue = strip(read("src/instrumentation-rate-purge.ts"));
    expect(glue).toMatch(/process\.env/);
    expect(glue).toMatch(/Date\.now/);
    expect(glue).toMatch(/Math\.random/);
    expect(glue).toMatch(/startRatePurgeBootstrap/);
    expect(glue).not.toMatch(/process\.exit|\bexit\b/);
    expect(glue).not.toMatch(/from\s+["']@\/db/);
    expect(glue).toMatch(/openSharedDatabase/); // اجارهٔ شمارشیِ مشترک
  });

  it("register(): حلقهٔ نرخ در try/catchِ جدا و با خطِ ثابتِ بی‌متنِ خطا ثبت می‌شود، پس از سیاست", () => {
    const src = strip(read("src/instrumentation.ts"));
    expect(src.indexOf("registerToolPolicy")).toBeGreaterThan(-1);
    expect(src.indexOf("registerRatePurge")).toBeGreaterThan(src.indexOf("registerToolPolicy"));
    expect(src).toMatch(/catch\s*\{\s*console\.error\(JSON\.stringify\(\{ scope: "rate-purge", type: "register\.crashed" \}\)\);\s*\}/);
  });
});

describe("rate-store-purge-bootstrap · نگهبان منبع", () => {
  it("فهرستِ فایل‌های منبع شناخته‌شده است (فایل تازه باید آگاهانه اضافه شود)", () => {
    expect(sources.map((s) => s.name).sort()).toEqual(["bootstrap.ts", "env.ts", "index.ts", "singleton.ts", "types.ts"]);
  });

  it("process، globalThis، console، fetch، eval، require، import()، crypto، Math.random و exit نیست", () => {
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
      ["exit", /\bexit\b/],
    ];
    for (const s of sources) for (const [label, re] of forbidden) expect(s.code, `${s.name}: ${label}`).not.toMatch(re);
  });

  it("Date، setTimeout، setInterval، setImmediate، queueMicrotask و performance نیست (زمان/تصادف/سیگنال تزریقی)", () => {
    for (const s of sources) expect(s.code, s.name).not.toMatch(/\b(Date|setTimeout|clearTimeout|setInterval|clearInterval|setImmediate|queueMicrotask|performance)\b/);
  });

  it("importها: فقط فایل‌های نسبیِ همین ماژول و دو رابطِ عمومیِ مجاز؛ نه drizzle، pg یا node:", () => {
    const allowed = new Set(["@/modules/rate-store-pg", "@/modules/rate-store-purge"]);
    for (const s of sources) {
      for (const m of s.code.matchAll(/from\s+["']([^"']+)["']/g)) {
        const spec = m[1] as string;
        expect(/^\.\/[a-z-]+$/.test(spec) || allowed.has(spec), `${s.name}: ${spec}`).toBe(true);
      }
      expect(s.code, s.name).not.toMatch(/\b(drizzle-orm|node:)/);
    }
  });

  it("هیچ واژهٔ SQL یا ساختنِ اتصال نیست (حذف را فقط rate-store-pg انجام می‌دهد)", () => {
    for (const s of sources) {
      expect(s.code, s.name).not.toMatch(/\b(SELECT|INSERT|UPDATE|DELETE|TRUNCATE|CREATE|ALTER|DROP|GRANT)\b/);
      expect(s.code, s.name).not.toMatch(/\b(new\s+Pool|drizzle\s*\(|\.execute\s*\(|\.transaction\s*\()/);
    }
  });

  it("هرگز migrate/status/swap/read را صدا نمی‌زند و `close` را نمی‌خواند؛ اجاره فقط release می‌شود", () => {
    for (const s of sources.filter((x) => x.name !== "types.ts")) {
      expect(s.code, s.name).not.toMatch(/\.(migrate|swap|read)\s*\(/);
      expect(s.code, s.name).not.toMatch(/\bclose\b/);
    }
    expect(sources.find((s) => s.name === "bootstrap.ts")!.code).toMatch(/release/);
  });

  it("متنِ خطا (`message`/`stack`/`cause`) خوانده نمی‌شود؛ فقط کدِ بسته", () => {
    for (const s of sources) expect(s.code, s.name).not.toMatch(/\.(message|stack|cause)\b/);
  });

  it("رابط عمومی دقیقاً همین است (صادراتِ تازه باید آگاهانه باشد)", () => {
    expect(Object.keys(api).sort()).toEqual(["ENV_LOOP", "KNOWN_ENV", "RATE_PURGE_STORE_KEY", "getRatePurge", "parseBootstrapEnv", "startRatePurgeBootstrap"]);
    expect(Object.isFrozen(api.KNOWN_ENV)).toBe(true);
  });

  it("کلیدِ singleton با Symbol.for ثابت است (بسته‌های جدای Next همان ظرف را می‌بینند)", () => {
    expect(api.RATE_PURGE_STORE_KEY).toBe(Symbol.for("legal-platform.rate-store-purge"));
  });
});

describe("rate-store-purge-bootstrap · مستندات", () => {
  it("README: هر متغیرِ env، ناورداها و محدودیت‌های صادقانه نوشته شده است", () => {
    const readme = read("src/modules/rate-store-purge-bootstrap/README.md");
    for (const k of KNOWN_ENV) expect(readme, k).toContain(k);
    for (const w of ["release", "close", "SIGTERM", "STORE_INVALID", "DATABASE_UNAVAILABLE", "محدودیت‌ها", "ready", "/api/health", "NOT_MIGRATED", "42501", "singleton"]) expect(readme, w).toContain(w);
  });

  it("AGENTS.md بند دارد و هر متغیرِ env را نام می‌برد؛ ADR و task وجود دارند", () => {
    const agents = read("AGENTS.md");
    expect(agents).toContain("src/modules/rate-store-purge-bootstrap/");
    for (const k of KNOWN_ENV) expect(agents, k).toContain(k);
    expect(read("docs/adr/0105-rate-store-purge-bootstrap.md")).toContain("rate-store-purge-bootstrap");
    expect(read("docs/tasks/0102-rate-store-purge-bootstrap.md").length).toBeGreaterThan(200);
  });
});
