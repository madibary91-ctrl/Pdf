/**
 * نگهبانِ مخزن برای identity-ratelimit (ADR-0098): ردیفِ registry، فهرستِ پرریسک، «هنوز به برنامه وصل نیست»، «بی‌وابستگی»
 * و همسویی مستندات با کد. فایل‌های محصولِ ماژول را identity-ratelimit-purity.test.ts می‌سنجد.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { HIGH_RISK_MODULES, isHighRiskPath } from "./git-discipline";
import { MODULES } from "../src/modules/registry";
import { LIMITS, MEMORY_STORE_LIMITS, UNAVAILABLE_RETRY_SEC } from "../src/modules/identity-ratelimit";
import type { RateEvent } from "../src/modules/identity-ratelimit";

const ROOT = join(__dirname, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const en = (t: string): string => t.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(n)) out.push(p);
  }
  return out;
}

describe("identity-ratelimit · مخزن", () => {
  it("registry: بی‌وابستگی، خالص، humanReview و در فهرستِ پرریسک", () => {
    const m = MODULES.find((x) => x.name === "identity-ratelimit");
    expect(m).toMatchObject({ dependsOn: [], humanReview: true, pure: true, layer: 5, step: 8 });
    expect(HIGH_RISK_MODULES).toContain("identity-ratelimit");
    expect(isHighRiskPath("src/modules/identity-ratelimit/limiter.ts")).toBe(true);
  });

  it("هنوز به برنامه وصل نیست: هیچ فایلی بیرون از ماژول (src/app، ماژول‌های دیگر، instrumentation) آن را import یا ذکر نمی‌کند", () => {
    const users = walk(join(ROOT, "src"))
      .map((p) => relative(ROOT, p).replace(/\\/g, "/"))
      .filter((p) => !p.startsWith("src/modules/identity-ratelimit/") && !p.endsWith("registry.ts"))
      .filter((p) => /identity-ratelimit/.test(read(p)));
    expect(users).toEqual([]);
  });

  it("هیچ ماژولِ دیگری به identity-ratelimit وابسته نیست (برشِ اتصال آگاهانه خواهد بود)", () => {
    expect(MODULES.filter((x) => x.dependsOn.includes("identity-ratelimit")).map((x) => x.name)).toEqual([]);
  });

  it("سندها: ADR، task و README وجود دارند و ثابت‌های کلیدی را درست ذکر می‌کنند", () => {
    const readme = en(read("src/modules/identity-ratelimit/README.md"));
    const adr = en(read("docs/adr/0098-identity-ratelimit.md"));
    for (const doc of [readme, adr]) {
      expect(doc).toContain(`${LIMITS.burst.min}..${LIMITS.burst.max}`);
      expect(doc).toContain(`${LIMITS.refillMs.min}..${LIMITS.refillMs.max}`);
    }
    expect(readme).toContain(`${MEMORY_STORE_LIMITS.maxKeys.min}..${MEMORY_STORE_LIMITS.maxKeys.max}`);
    expect(readme).toContain(String(MEMORY_STORE_LIMITS.maxKeys.default));
    expect(readme).toContain(`Retry-After: ${UNAVAILABLE_RETRY_SEC}`);
    expect(readme).toContain(`${LIMITS.attempts.min}..${LIMITS.attempts.max}`);
    expect(readme).toContain(`حداکثر ${LIMITS.maxRules} قاعده`);
    expect(readme).toContain(`حداکثر ${LIMITS.maxChecks} مورد`);
    expect(readme).toContain(`1..${LIMITS.subjectMax} نویسه`);
    expect(read("docs/tasks/0095-identity-ratelimit.md").length).toBeGreaterThan(200);
  });

  it("README هر رویدادِ محدودکننده را نام می‌برد (رویدادِ تازهٔ بی‌سند ممکن نیست)", () => {
    const readme = read("src/modules/identity-ratelimit/README.md");
    const events: readonly RateEvent["type"][] = [
      "ratelimit.limited", "ratelimit.store-failed", "ratelimit.contention", "ratelimit.state-repaired", "ratelimit.invalid-input", "ratelimit.clock-invalid", "ratelimit.subject-unresolved", "ratelimit.guard-failed",
    ];
    for (const e of events) expect(readme, e).toContain(e);
    const src = read("src/modules/identity-ratelimit/types.ts");
    for (const m of src.matchAll(/"(ratelimit\.[a-z-]+)"/g)) expect(events, String(m[1])).toContain(m[1]);
  });

  it("AGENTS.md، high-risk-areas.md و known-pitfalls.md ماژول را معرفی می‌کنند", () => {
    expect(read("AGENTS.md")).toContain("src/modules/identity-ratelimit/");
    expect(read("docs/high-risk-areas.md")).toContain("src/modules/identity-ratelimit/");
    expect(read("docs/known-pitfalls.md")).toContain("x-forwarded-for");
  });
});
