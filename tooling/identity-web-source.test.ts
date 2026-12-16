/**
 * نگهبانِ مخزن برای identity-web (ADR-0097): ردیفِ registry، فهرستِ پرریسک، «هنوز به برنامه وصل نیست»،
 * «بی‌import از ماژولِ دیگر» و همسویی مستندات با کد. فایل‌های محصولِ ماژول را purity.test.ts می‌سنجد.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { HIGH_RISK_MODULES, isHighRiskPath } from "./git-discipline";
import { MODULES } from "../src/modules/registry";
import { BODY_LIMITS } from "../src/modules/identity-web";
import type { WebEvent } from "../src/modules/identity-web";

const ROOT = join(__dirname, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
/** ارقامِ فارسی ← لاتین (مستندات فارسی‌اند؛ عددها باید با کد برابر باشند نه با رسم‌الخط). */
const en = (t: string): string => t.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
const CORE_NAME = ["identity", "http"].join("-"); // نامِ ماژولِ هسته؛ عمداً تکه‌تکه تا این فایل هم ردیابی نشود

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(n)) out.push(p);
  }
  return out;
}

describe("identity-web · مخزن", () => {
  it("registry: بی‌وابستگیِ اعلام‌شده، humanReview و در فهرستِ پرریسک", () => {
    const m = MODULES.find((x) => x.name === "identity-web");
    expect(m).toMatchObject({ dependsOn: [], humanReview: true, pure: false, layer: 6 });
    expect(HIGH_RISK_MODULES).toContain("identity-web");
    expect(isHighRiskPath("src/modules/identity-web/body.ts")).toBe(true);
  });

  it("فقط ریشهٔ ترکیبِ src/server/auth-root.ts در src بیرون از ماژول آن را import/نام می‌برد (ADR-0112؛ نه src/app، نه ماژول دیگر، نه instrumentation)", () => {
    const users = walk(join(ROOT, "src"))
      .map((p) => relative(ROOT, p).replace(/\\/g, "/"))
      .filter((p) => !p.startsWith("src/modules/identity-web/") && !p.endsWith("registry.ts"))
      .filter((p) => /identity-web/.test(read(p)));
    expect(users).toEqual(["src/server/auth-root.ts"]);
  });

  it("هیچ ماژولِ دیگری به identity-web وابسته نیست (برشِ اتصال آگاهانه خواهد بود)", () => {
    expect(MODULES.filter((x) => x.dependsOn.includes("identity-web")).map((x) => x.name)).toEqual([]);
  });

  it("هیچ `.ts`ی در ماژول نامِ ماژولِ هسته را نمی‌آورد (آزمونِ ADR-0096 دست‌نخورده می‌ماند؛ ADR-0097 بند ۱)", () => {
    const hits = walk(join(ROOT, "src/modules/identity-web")).filter((p) => readFileSync(p, "utf8").includes(CORE_NAME));
    expect(hits.map((p) => relative(ROOT, p))).toEqual([]);
  });

  it("سندها: ADR، task و README وجود دارند و ثابت‌های کلیدی را درست ذکر می‌کنند", () => {
    const readme = en(read("src/modules/identity-web/README.md"));
    const adr = en(read("docs/adr/0097-identity-web.md"));
    for (const doc of [readme, adr]) expect(doc).toContain("413");
    expect(readme).toContain(String(BODY_LIMITS.default));
    expect(readme).toContain(`${BODY_LIMITS.min}..${BODY_LIMITS.max}`);
    expect(adr).toContain(String(BODY_LIMITS.default));
    expect(adr).toContain(`${BODY_LIMITS.min}..${BODY_LIMITS.max}`);
    expect(read("docs/tasks/0094-identity-web.md").length).toBeGreaterThan(200);
  });

  it("README هر رویدادِ آداپتور را نام می‌برد (رویدادِ تازهٔ بی‌سند ممکن نیست)", () => {
    const readme = read("src/modules/identity-web/README.md");
    const events: readonly WebEvent["type"][] = ["web.body-too-large", "web.body-unreadable", "web.response-invalid", "web.handler-failed", "web.tenant-resolver-failed"];
    for (const e of events) expect(readme, e).toContain(e);
    const src = read("src/modules/identity-web/types.ts");
    for (const m of src.matchAll(/"(web\.[a-z-]+)"/g)) expect(events, String(m[1])).toContain(m[1]);
  });

  it("AGENTS.md و high-risk-areas.md ماژول را معرفی می‌کنند", () => {
    expect(read("AGENTS.md")).toContain("src/modules/identity-web/");
    expect(read("docs/high-risk-areas.md")).toContain("src/modules/identity-web/");
    expect(read("docs/known-pitfalls.md")).toContain("identity-web");
  });
});
