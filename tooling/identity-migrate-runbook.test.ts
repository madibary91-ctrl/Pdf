/**
 * راهنمای `docs/runbooks/identity-migrate.md` با کد سنجیده می‌شود (ADR-0094): کدهای خروج، نامِ اسکریپت و envها، ترتیبِ گام‌ها و مسیرهای ارجاع‌شده.
 * هر جملهٔ اجراییِ راهنما که با کد نخواند این آزمون را قرمز می‌کند.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ENV_SCHEMA, MAX_TIMEOUT_MS, MIN_TIMEOUT_MS } from "../src/modules/identity-migrate/args";
import { MIGRATE_EXIT } from "../src/modules/identity-migrate";

const ROOT = join(__dirname, "..");
const DOC = readFileSync(join(ROOT, "docs", "runbooks", "identity-migrate.md"), "utf8");

describe("tooling · راهنمای identity-migrate ≡ کد", () => {
  it("جدولِ کدهای خروج دقیقاً همان MIGRATE_EXIT است (عدد ↔ نام، بی‌کمبود و بی‌اضافه)", () => {
    const rows = [...DOC.matchAll(/^\| (\d) \| `([A-Z_]+)` \|/gm)].map((m) => [Number(m[1]), m[2]]);
    expect(rows).toEqual(Object.entries(MIGRATE_EXIT).map(([name, code]) => [code, name]));
  });

  it("اسکریپت و env: فرمانِ مستند همان اسکریپتِ package.json است و نامِ envها/فلگ‌ها با کد می‌خواند", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts["identity:migrate"]).toContain("tooling/cli/identity-migrate.ts");
    expect(existsSync(join(ROOT, "tooling", "cli", "identity-migrate.ts"))).toBe(true);
    expect(DOC).toContain("npm run identity:migrate -- status");
    expect(DOC).toContain("npm run identity:migrate -- up --create-schema");
    expect(DOC).toContain(ENV_SCHEMA);
    expect(ENV_SCHEMA).toBe("IDENTITY_PG_SCHEMA");
    expect(DOC).toContain("DATABASE_URL");
    expect(DOC).toContain("--timeout-ms");
    expect(DOC).toContain("۱٬۰۰۰");
    expect(MIN_TIMEOUT_MS).toBe(1_000);
    expect(DOC).toContain("۶۰۰٬۰۰۰");
    expect(MAX_TIMEOUT_MS).toBe(600_000);
  });

  it("ترتیبِ گام‌ها: status(۳) ← up --create-schema ← status(۰) ← GRANT ← status با نقشِ برنامه ← برنامه", () => {
    const order = ["identity:migrate -- status", "up --create-schema --timeout-ms=120000", "بلوکِ GRANT", "<نقشِ برنامه> npm run identity:migrate -- status", "برنامه را راه بیندازید"].map((s) => DOC.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("مسیرهای ارجاع‌شده وجود دارند و بلوکِ GRANTِ ارجاع‌شده در README آداپتور هست", () => {
    for (const p of ["src/modules/identity-store-pg/README.md", "tooling/identity-migrate-runbook.test.ts", "tooling/identity-migrate-parity.pg.test.ts", "docs/adr/0094-identity-migrate.md"]) {
      expect(DOC, p).toContain(p.startsWith("src/") ? "identity-store-pg" : p.startsWith("docs/adr/") ? "ADR-0094" : (p.split("/").pop() as string));
      expect(existsSync(join(ROOT, p)), p).toBe(true);
    }
    expect(readFileSync(join(ROOT, "src", "modules", "identity-store-pg", "README.md"), "utf8")).toMatch(/```sql\nGRANT USAGE ON SCHEMA \{\{schema\}\}/);
  });

  it("دعوی‌های امنیتی راهنما: هیچ رمز/رشتهٔ اتصالِ واقعی در سند نیست و `.env` خوانده‌نشدن ذکر شده", () => {
    expect(DOC).not.toMatch(/postgres(ql)?:\/\/[^\s]*:[^\s@]+@/);
    expect(DOC).toContain("فایلِ `.env` خوانده نمی‌شود");
  });
});
