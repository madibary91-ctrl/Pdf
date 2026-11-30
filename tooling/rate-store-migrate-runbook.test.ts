/**
 * راهنمای `docs/runbooks/rate-store-migrate.md` با کد سنجیده می‌شود (ADR-0100): کدهای خروج، نامِ اسکریپت و envها، ترتیبِ گام‌ها و مسیرهای ارجاع‌شده.
 * هر جملهٔ اجراییِ راهنما که با کد نخواند این آزمون را قرمز می‌کند.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ENV_SCHEMA, MAX_TIMEOUT_MS, MIN_TIMEOUT_MS } from "../src/modules/rate-store-migrate/args";
import { MIGRATE_EXIT } from "../src/modules/rate-store-migrate";

const ROOT = join(__dirname, "..");
const DOC = readFileSync(join(ROOT, "docs", "runbooks", "rate-store-migrate.md"), "utf8");

describe("tooling · راهنمای rate-store-migrate ≡ کد", () => {
  it("جدولِ کدهای خروج دقیقاً همان MIGRATE_EXIT است (عدد ↔ نام، بی‌کمبود و بی‌اضافه)", () => {
    const rows = [...DOC.matchAll(/^\| (\d) \| `([A-Z_]+)` \|/gm)].map((m) => [Number(m[1]), m[2]]);
    expect(rows).toEqual(Object.entries(MIGRATE_EXIT).map(([name, code]) => [code, name]));
  });

  it("اسکریپت و env: فرمانِ مستند همان اسکریپتِ package.json است و نامِ envها/فلگ‌ها با کد می‌خواند", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts["rate-store:migrate"]).toContain("tooling/cli/rate-store-migrate.ts");
    expect(existsSync(join(ROOT, "tooling", "cli", "rate-store-migrate.ts"))).toBe(true);
    expect(DOC).toContain("npm run rate-store:migrate -- status");
    expect(DOC).toContain("npm run rate-store:migrate -- up --create-schema");
    expect(DOC).toContain(ENV_SCHEMA);
    expect(ENV_SCHEMA).toBe("RATE_PG_SCHEMA");
    expect(DOC).toContain("DATABASE_URL");
    expect(DOC).toContain("--timeout-ms");
    expect(DOC).toContain("۱٬۰۰۰");
    expect(MIN_TIMEOUT_MS).toBe(1_000);
    expect(DOC).toContain("۶۰۰٬۰۰۰");
    expect(MAX_TIMEOUT_MS).toBe(600_000);
  });

  it("ترتیبِ گام‌ها: status(۳) ← up --create-schema ← status(۰) ← GRANT ← status با نقشِ برنامه ← برنامه", () => {
    const order = ["rate-store:migrate -- status", "up --create-schema --timeout-ms=120000", "بلوکِ GRANT", "<نقشِ برنامه> npm run rate-store:migrate -- status", "برنامه را راه بیندازید"].map((s) => DOC.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("مسیرهای ارجاع‌شده وجود دارند و بلوکِ GRANTِ ارجاع‌شده در README آداپتور هست", () => {
    for (const p of ["src/modules/rate-store-pg/README.md", "tooling/rate-store-migrate-runbook.test.ts", "tooling/rate-store-migrate-parity.pg.test.ts", "docs/adr/0100-rate-store-migrate.md"]) {
      expect(DOC, p).toContain(p.startsWith("src/") ? "rate-store-pg" : p.startsWith("docs/adr/") ? "ADR-0100" : (p.split("/").pop() as string));
      expect(existsSync(join(ROOT, p)), p).toBe(true);
    }
    expect(readFileSync(join(ROOT, "src", "modules", "rate-store-pg", "README.md"), "utf8")).toMatch(/```sql\nGRANT USAGE ON SCHEMA \{\{schema\}\}/);
  });

  it("دعوی‌های امنیتی راهنما: هیچ رمز/رشتهٔ اتصالِ واقعی در سند نیست و `.env` خوانده‌نشدن ذکر شده", () => {
    expect(DOC).not.toMatch(/postgres(ql)?:\/\/[^\s]*:[^\s@]+@/);
    expect(DOC).toContain("فایلِ `.env` خوانده نمی‌شود");
  });
});
