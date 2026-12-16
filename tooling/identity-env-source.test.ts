/**
 * نگهبانِ مخزن برای identity-env (ADR-0110): ردیفِ registry، فهرستِ پرریسک، «هنوز به برنامه وصل نیست»، «بی‌import از ماژولِ دیگر»،
 * و همسویی مستندات با کد. فایل‌های محصولِ ماژول را `tooling/identity-env-purity.test.ts` می‌سنجد.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { HIGH_RISK_MODULES, isHighRiskPath } from "./git-discipline";
import { MODULES } from "../src/modules/registry";
import { ENV_LIMITS, ENV_NAMES, KNOWN_AUTH_ENV } from "../src/modules/identity-env";
import { PLACEHOLDER_WORDS } from "../src/modules/identity-env/secret";

const ROOT = join(__dirname, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const strip = (c: string): string => c.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
const en = (t: string): string => t.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(n)) out.push(p);
  }
  return out;
}

describe("identity-env · مخزن", () => {
  it("registry: بی‌وابستگی، خالص، humanReview و در فهرستِ پرریسک", () => {
    const m = MODULES.find((x) => x.name === "identity-env");
    expect(m).toMatchObject({ dependsOn: [], humanReview: true, pure: true, layer: 6 });
    expect(HIGH_RISK_MODULES).toContain("identity-env");
    expect(isHighRiskPath("src/modules/identity-env/resolve.ts")).toBe(true);
  });

  it("فقط ریشهٔ ترکیبِ src/server/auth-root.ts در src بیرون از ماژول آن را import/نام می‌برد (ADR-0112؛ نه src/app، نه ماژول دیگر، نه instrumentation)", () => {
    const users = walk(join(ROOT, "src"))
      .map((p) => relative(ROOT, p).replace(/\\/g, "/"))
      .filter((p) => !p.startsWith("src/modules/identity-env/") && !p.endsWith("registry.ts"))
      .filter((p) => /identity-env/.test(read(p)));
    expect(users).toEqual(["src/server/auth-root.ts"]);
  });

  it("هیچ ماژولِ دیگری به identity-env وابسته نیست (برشِ ریشهٔ ترکیب آگاهانه خواهد بود)", () => {
    expect(MODULES.filter((x) => x.dependsOn.includes("identity-env")).map((x) => x.name)).toEqual([]);
  });

  it("هیچ `.ts`ی در ماژول نامِ ماژول‌های هویت را import نمی‌کند (آزمون‌های «هیچ‌کس به من وابسته نیست»ِ آن‌ها دست‌نخورده می‌مانند)", () => {
    const names = ["identity", "identity-http", "identity-web", "identity-ratelimit", "identity-store-pg"];
    for (const p of walk(join(ROOT, "src/modules/identity-env"))) {
      const code = readFileSync(p, "utf8");
      for (const n of names) expect(code, `${relative(ROOT, p)} → ${n}`).not.toMatch(new RegExp(`["'\`](@/modules/|\\.\\./)${n}["'\`/]`));
    }
  });

  it("هیچ `.ts`ی در src/modules/identity-env نامِ ماژول‌های هویت/نرخ را (حتی در توضیح) نمی‌آورد: نگهبان‌های «هنوز به برنامه وصل نیست»ِ آن‌ها کلِ src را می‌گردند", () => {
    const names = ["identity-http", "identity-ratelimit", "identity-web", "identity-store-pg"];
    for (const p of walk(join(ROOT, "src/modules/identity-env"))) {
      const code = readFileSync(p, "utf8");
      for (const n of names) expect(code, `${relative(ROOT, p)} نامِ ${n} را می‌آورد`).not.toContain(n);
    }
  });

  it("ماژول‌های هویت/نرخ نامِ identity-env را نمی‌آورند (هیچ وابستگیِ معکوس)", () => {
    for (const mod of ["identity", "identity-http", "identity-web", "identity-ratelimit", "identity-store-pg"]) {
      for (const p of walk(join(ROOT, "src/modules", mod))) expect(readFileSync(p, "utf8"), relative(ROOT, p)).not.toContain("identity-env");
    }
  });

  it("سندها: ADR، task و README وجود دارند و ثابت‌های کلیدی را درست ذکر می‌کنند", () => {
    const readme = en(read("src/modules/identity-env/README.md"));
    const adr = en(read("docs/adr/0110-identity-env.md"));
    expect(readme).toContain(`${ENV_LIMITS.secretMin} تا ${ENV_LIMITS.secretMax}`);
    expect(readme).toContain(`${ENV_LIMITS.trustedProxiesMin} تا ${ENV_LIMITS.trustedProxiesMax}`);
    expect(readme).toContain(`حداکثر ${ENV_LIMITS.originsMax}`);
    expect(readme).toContain(`≥ ${ENV_LIMITS.minDistinctChars} نویسهٔ متمایز`);
    expect(adr).toContain(`≥ ${ENV_LIMITS.minDistinctChars} نویسهٔ متمایز`);
    expect(adr).toContain("pre-risk/20270121-identity-env");
    expect(read("docs/tasks/0107-identity-env.md").length).toBeGreaterThan(200);
  });

  it("README هر متغیرِ مجاز را نام می‌برد و هر `AUTH_*`ی که می‌آورد مجاز است (متغیرِ تازهٔ بی‌سند ممکن نیست)", () => {
    const readme = read("src/modules/identity-env/README.md");
    for (const n of Object.values(ENV_NAMES)) expect(readme, n).toContain(`\`${n}\``);
    for (const m of readme.matchAll(/`(AUTH_[A-Z_]+)`/g)) {
      const name = m[1] as string;
      expect(KNOWN_AUTH_ENV.has(name) || name === "AUTH_SESION_SECRET" || name === "AUTH_SECRET" || name === "AUTH_URL" || name === "AUTH_", name).toBe(true);
    }
  });

  it("README واژه‌های جانگهدارِ کلیدی را نام می‌برد", () => {
    const readme = read("src/modules/identity-env/README.md");
    for (const w of ["changeme", "password", "secret", "example"]) {
      expect(PLACEHOLDER_WORDS).toContain(w);
      expect(readme).toContain(w);
    }
  });

  it("AGENTS.md و high-risk-areas.md و known-pitfalls.md ماژول را معرفی می‌کنند", () => {
    expect(read("AGENTS.md")).toContain("src/modules/identity-env/");
    expect(read("docs/high-risk-areas.md")).toContain("src/modules/identity-env/");
    expect(read("docs/known-pitfalls.md")).toContain("identity-env");
  });

  it("خواندنِ process.env فقط در ریشهٔ ترکیب: هیچ فایلی در src/modules/identity-env به env دست نمی‌زند", () => {
    for (const p of walk(join(ROOT, "src/modules/identity-env"))) {
      if (p.endsWith(".test.ts") || p.endsWith("test-kit.ts")) continue;
      expect(strip(readFileSync(p, "utf8")), relative(ROOT, p)).not.toMatch(/process\s*\.\s*env/);
    }
  });
});
