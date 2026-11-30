/**
 * سیم‌کشی و همارزیِ rate-store-purge (ADR-0104؛ در tooling چون ماژول نباید node:fs یا ماژولِ دیگری را import کند):
 *  - registry: لایهٔ ۵، بی‌وابستگی، خالص؛ هیچ فایلِ `src` (جز registry) آن را import نمی‌کند (به برنامه وصل نیست)؛
 *  - کران‌ها ≡ `STORE_LIMITS` ی rate-store-pg؛ کدهای شکست ≡ `RatePgErrorCode` (نوعی با `tsc` و زمان‌اجرا با خواندنِ errors.ts)؛
 *  - پورت‌ها ساختاری‌اند: `PgRateStore` و زمان‌سنجِ ریشه (`createNodeTimer`) بی‌cast پذیرفته می‌شوند؛
 *  - مستندات: README ی ماژول و بندِ AGENTS.md.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { MODULES } from "../src/modules/registry";
import { createRatePurgeLoop, PURGE_LIMITS } from "../src/modules/rate-store-purge";
import type { PurgeFailureCode, PurgeableStore, PurgeTimer } from "../src/modules/rate-store-purge";
import { STORE_LIMITS } from "../src/modules/rate-store-pg";
import type { PgRateStore, RatePgErrorCode } from "../src/modules/rate-store-pg";
import { createNodeTimer } from "../src/modules/settlement-runtime";
import type { RefreshTimer } from "../src/modules/tool-policy-refresher";

const ROOT = join(__dirname, "..");
const MOD = join(ROOT, "src", "modules", "rate-store-purge");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

/** قفلِ زمانِ کامپایلِ سازگاریِ ساختاری: اگر پورت‌ها واگرا شوند `tsc` قرمز می‌شود. */
const asStore = (s: PgRateStore): PurgeableStore => s;
const asTimerFromNode = (t: ReturnType<typeof createNodeTimer>): PurgeTimer => t;
const asTimerFromRefresher = (t: RefreshTimer): PurgeTimer => t;
void asStore;
void asTimerFromNode;
void asTimerFromRefresher;

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
/** `PurgeFailureCode` = `RatePgErrorCode` ∪ {سه کدِ خودِ حلقه}؛ هر کدِ تازه در ذخیره ⇒ `tsc` قرمز تا این‌جا و `STORE_CODES` به‌روز شود. */
const codesMatch: Equal<Exclude<PurgeFailureCode, "TIMED_OUT" | "PURGE_THREW" | "INVALID_RESULT">, RatePgErrorCode> = true;
void codesMatch;

describe("rate-store-purge · سیم‌کشی و مرزها", () => {
  it("registry: بی‌وابستگی، خالص، بدونِ بازبینیِ انسانیِ اجباری، لایهٔ ۵", () => {
    const m = MODULES.find((x) => x.name === "rate-store-purge");
    expect(m).toMatchObject({ dependsOn: [], pure: true, humanReview: false, layer: 5, step: 8, status: "planned" });
  });

  it("وابستگیِ یک‌طرفه: هیچ فایلِ src (جز registry) rate-store-purge را import نمی‌کند ⇒ به برنامه وصل نیست؛ ماژول هم به ماژولِ دیگری import نمی‌دهد", () => {
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p, out);
        else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
      }
      return out;
    };
    // برشِ ۰۱۰۴ (ADR-0105، Test-Change-Approved): اتصال به بوت دقیقاً از این مسیرهای فهرست‌سفید می‌گذرد؛ هر مسیرِ دیگر هنوز ممنوع است.
    const WIRING = [join(ROOT, "src", "modules", "rate-store-purge-bootstrap") + sep, join(ROOT, "src", "instrumentation-rate-purge.ts"), join(ROOT, "src", "instrumentation-rate-purge.test.ts")];
    const offenders = walk(join(ROOT, "src")).filter((f) => !f.startsWith(MOD + sep) && !WIRING.some((w) => f === w || f.startsWith(w)) && /rate-store-purge/.test(readFileSync(f, "utf8")) && !f.endsWith("registry.ts"));
    expect(offenders.map((f) => f.slice(ROOT.length + 1))).toEqual([]);
    for (const f of walk(MOD).filter((x) => !x.endsWith(".test.ts"))) expect(readFileSync(f, "utf8"), f).not.toMatch(/from\s+["']@\/|from\s+["']\.\.\//);
  });

  it("کران‌های دسته و مهلتِ ذخیره ≡ STORE_LIMITS (کپیِ عمدی بی‌import؛ رانش ⇒ قرمز)", () => {
    expect(PURGE_LIMITS.batchLimit).toEqual({ min: STORE_LIMITS.purge.min, max: STORE_LIMITS.purge.max, default: STORE_LIMITS.purge.default });
    expect(PURGE_LIMITS.storeStatementTimeoutMs).toEqual({ min: STORE_LIMITS.minTimeoutMs, max: STORE_LIMITS.maxTimeoutMs });
  });

  it("مهلتِ پیش‌فرضِ ذخیره (۲۰۰۰) با کمینهٔ مهلتِ دسته (۶۰۰۰) سازگار است؛ و بیشینهٔ ذخیره با بیشینهٔ مهلتِ دسته (۳×۶۰۰۰۰ ≤ ۳۰۰۰۰۰)", () => {
    expect(STORE_LIMITS.defaultTimeoutMs * PURGE_LIMITS.statementsPerAttempt).toBeLessThanOrEqual(6_000);
    expect(STORE_LIMITS.maxTimeoutMs * PURGE_LIMITS.statementsPerAttempt).toBeLessThanOrEqual(PURGE_LIMITS.attemptDeadlineMs.max);
    expect(STORE_LIMITS.minTimeoutMs * PURGE_LIMITS.statementsPerAttempt).toBeLessThanOrEqual(PURGE_LIMITS.attemptDeadlineMs.min);
  });

  it("کدهای شکستِ ذخیره در زمان‌اجرا ≡ جدولِ FIXED در errors.ts: هر کد شناخته می‌شود، نه PURGE_THREW", async () => {
    const src = read("src/modules/rate-store-pg/errors.ts");
    const table = /const FIXED[^{]*\{([\s\S]*?)\}\);/.exec(src)?.[1] ?? "";
    const codes = [...table.matchAll(/^\s+([A-Z_]+):\s*"/gm)].map((m) => m[1] as string);
    expect(codes.length).toBe(9);
    for (const code of codes) {
      let timerFn: (() => void) | undefined;
      const made = createRatePurgeLoop({
        store: { purgeExpired: () => Promise.reject(Object.assign(new Error("x"), { error: { code, message: "m", pgCode: "42501" } })) },
        timer: { after: (fn) => ((timerFn = fn), {}), cancel: () => undefined },
        intervalMs: 60_000,
        attemptDeadlineMs: 6_000,
        storeStatementTimeoutMs: 2_000,
      });
      if (!made.ok) throw new Error("config");
      made.value.start();
      await new Promise((r) => setImmediate(r));
      expect(made.value.status(), code).toMatchObject({ lastFailure: code, lastPgCode: "42501" });
      void timerFn;
    }
  });

  it("README ی ماژول: ناورداها، محدودیت‌های صادقانه و «به برنامه وصل نیست» نوشته شده؛ AGENTS.md بند دارد", () => {
    const readme = read("src/modules/rate-store-purge/README.md");
    for (const w of ["saturated", "maxBatchesPerRun", "پس‌رو", "attemptDeadlineMs", "لرزش", "وصل نیست", "SKIP LOCKED", "42501", "محدودیت‌ها"]) expect(readme, w).toContain(w);
    expect(read("AGENTS.md")).toContain("src/modules/rate-store-purge/");
    expect(read("docs/adr/0104-rate-store-purge.md")).toContain("rate-store-purge");
  });

  it("مثالِ README کار می‌کند: گزینه‌های مستند معتبرند (نمونهٔ استقرار)", () => {
    const made = createRatePurgeLoop({
      store: { purgeExpired: async () => 0 },
      timer: createNodeTimer(),
      intervalMs: 60_000,
      attemptDeadlineMs: 10_000,
      storeStatementTimeoutMs: 2_000,
      batchLimit: 1_000,
      maxBatchesPerRun: 20,
      jitterRatio: 0.2,
      random: () => 0.5,
    });
    expect(made.ok).toBe(true);
  });
});
