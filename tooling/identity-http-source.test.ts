/**
 * نگهبانِ مخزن برای identity-http (ADR-0096): ردیفِ registry، فهرستِ پرریسک، «هنوز به برنامه وصل نیست»،
 * و همسویی مستندات با کد (نام کوکی، کدهای وضعیت، سرایندها). فایل‌های محصولِ ماژول را purity.test.ts می‌سنجد.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { HIGH_RISK_MODULES, isHighRiskPath } from "./git-discipline";
import { MODULES } from "../src/modules/registry";
import { STATUS_OF } from "../src/modules/identity-http/response";
import { CSRF_HEADER, SECURE_COOKIE_NAME, PLAIN_COOKIE_NAME } from "../src/modules/identity-http";

const ROOT = join(__dirname, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(n)) out.push(p);
  }
  return out;
}

describe("identity-http · مخزن", () => {
  it("registry: وابسته فقط به identity، humanReview و در فهرستِ پرریسک، لایهٔ بالاتر از وابستگی", () => {
    const m = MODULES.find((x) => x.name === "identity-http");
    expect(m).toMatchObject({ dependsOn: ["identity"], humanReview: true });
    const dep = MODULES.find((x) => x.name === "identity");
    expect((m as { layer: number }).layer).toBeGreaterThanOrEqual((dep as { layer: number }).layer);
    expect(HIGH_RISK_MODULES).toContain("identity-http");
    expect(isHighRiskPath("src/modules/identity-http/cookie.ts")).toBe(true);
  });

  it("فقط ریشهٔ ترکیبِ src/server/auth-root.ts در src بیرون از ماژول آن را import/نام می‌برد (ADR-0112؛ نه src/app، نه ماژول دیگر، نه instrumentation)", () => {
    const users = walk(join(ROOT, "src"))
      .map((p) => relative(ROOT, p).replace(/\\/g, "/"))
      .filter((p) => !p.startsWith("src/modules/identity-http/"))
      .filter((p) => /identity-http/.test(read(p)) && !p.endsWith("registry.ts"));
    expect(users).toEqual(["src/server/auth-root.ts"]);
  });

  it("هیچ ماژولِ دیگری به identity-http وابسته نیست (برشِ اتصال آگاهانه خواهد بود)", () => {
    expect(MODULES.filter((x) => x.dependsOn.includes("identity-http")).map((x) => x.name)).toEqual([]);
  });

  it("سندها: ADR، task و README وجود دارند و ثابت‌های کلیدی را درست ذکر می‌کنند", () => {
    const readme = read("src/modules/identity-http/README.md");
    const adr = read("docs/adr/0096-identity-http.md");
    for (const doc of [readme, adr]) {
      expect(doc).toContain(SECURE_COOKIE_NAME);
      expect(doc).toContain(PLAIN_COOKIE_NAME);
      expect(doc).toContain(CSRF_HEADER);
    }
    expect(read("docs/tasks/0093-identity-http.md").length).toBeGreaterThan(200);
    expect(read("docs/handoffs/0095-identity-http.md").length).toBeGreaterThan(200);
  });

  it("README جدولِ وضعیت را با STATUS_OF یکی می‌گوید (هر کد با وضعیتش)", () => {
    const readme = read("src/modules/identity-http/README.md");
    for (const [code, status] of Object.entries(STATUS_OF)) expect(readme, code).toMatch(new RegExp(`\`${code}\`[^\\n]*\\b${status}\\b`));
  });

  it("AGENTS.md و high-risk-areas.md ماژول را معرفی می‌کنند", () => {
    expect(read("AGENTS.md")).toContain("src/modules/identity-http/");
    expect(read("docs/high-risk-areas.md")).toContain("src/modules/identity-http/");
    expect(read("docs/known-pitfalls.md")).toContain("identity-http");
  });
});
