/** نگهبانِ مخزنِ اتصالِ `auth/*` (ADR-0112): قالبِ ثابتِ routeها، «فقط یک فایل ماژول‌های هویت را می‌شناسد»، «فقط یک فایل به محیط دست می‌زند». */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
const rel = (p: string): string => relative(ROOT, p).replace(/\\/g, "/");
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const f = join(dir, n);
    if (statSync(f).isDirectory()) walk(f, out);
    else if (/\.(ts|tsx)$/.test(n)) out.push(f);
  }
  return out;
}
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const read = (p: string): string => readFileSync(join(ROOT, p), "utf8");

const ROUTES: Record<string, [string, string]> = {
  "src/app/api/auth/otp/route.ts": ["requestOtp", "POST"],
  "src/app/api/auth/verify/route.ts": ["verifyOtp", "POST"],
  "src/app/api/auth/session/route.ts": ["session", "GET"],
  "src/app/api/auth/logout/route.ts": ["logout", "POST"],
  "src/app/api/auth/logout-everywhere/route.ts": ["logoutEverywhere", "POST"],
};

describe("auth · routeها", () => {
  it("فهرستِ فایل‌های src/app/api/auth دقیقاً پنج route است (route تازه باید آگاهانه اضافه شود)", () => {
    expect(walk(join(ROOT, "src/app/api/auth")).map(rel).sort()).toEqual(Object.keys(ROUTES).sort());
  });

  it.each(Object.entries(ROUTES))("%s دقیقاً قالبِ ثابت است: فقط import از @/server/auth، dynamic/runtime و یک متد", (path, [fn, method]) => {
    expect(read(path)).toBe(`import { ${fn} } from "@/server/auth";\n\nexport const dynamic = "force-dynamic";\nexport const runtime = "nodejs";\n\nexport const ${method} = ${fn};\n`);
  });
});

describe("auth · src/server", () => {
  const files = walk(join(ROOT, "src/server")).map(rel).filter((p) => !p.endsWith(".test.ts"));

  it("فهرستِ فایل‌های src/server شناخته‌شده است", () => {
    expect(files.sort()).toEqual(["src/server/auth-root.ts", "src/server/auth.ts"]);
  });

  it("فقط auth-root.ts نامِ ماژول‌های هویت را می‌برد؛ auth.ts فقط از ./auth-root می‌خواند", () => {
    const auth = strip(read("src/server/auth.ts"));
    expect(auth).not.toMatch(/@\/modules\//);
    expect(auth).not.toMatch(/identity-/);
    const root = strip(read("src/server/auth-root.ts"));
    for (const m of ["identity", "identity/system", "identity-env", "identity-http", "identity-root", "identity-store-pg", "identity-web"]) expect(root).toContain(`"@/modules/${m}"`);
    expect(root).not.toMatch(/identity-ratelimit|rate-store|identity-migrate|identity-grants/);
  });

  it("auth-root.ts به محیط دست نمی‌زند: process، globalThis، console، @/db، fetch، Date، Math.random، eval", () => {
    const root = strip(read("src/server/auth-root.ts"));
    for (const re of [/(?<![\w-])process(?![\w-])/, /\bglobalThis\b/, /\bconsole\b/, /@\/db/, /\bfetch\s*\(/, /\bDate\b/, /Math\.random/, /\beval\b/, /\bnew Function\b/]) expect(root).not.toMatch(re);
  });

  it("auth.ts: @/db فقط پویا (import استاتیک ⇒ DATABASE_URL در بارگذاریِ route خوانده می‌شد)، console فقط در logEvent، process.env فقط در یک جا", () => {
    const auth = strip(read("src/server/auth.ts"));
    expect(auth).not.toMatch(/^\s*import[^;]*from\s*["']@\/db["']/m);
    expect(auth).toMatch(/await import\("@\/db"\)/);
    expect([...auth.matchAll(/\bconsole\.\w+/g)].map((m) => m[0])).toEqual(["console.error"]);
    expect([...auth.matchAll(/process\.env/g)].length).toBe(1);
    expect(auth).toContain("globalThis");
  });

  it("بیرون از src/server و src/app/api/auth هیچ فایلی `@/server` را import نمی‌کند", () => {
    const users = walk(join(ROOT, "src"))
      .map(rel)
      .filter((p) => !p.startsWith("src/server/") && !p.startsWith("src/app/api/auth/"))
      .filter((p) => /@\/server\b/.test(read(p)));
    expect(users).toEqual([]);
  });

  it('هیچ فایلِ use-client ای به src/server (یا ماژولِ هویت) نمی‌رسد', () => {
    const clients = walk(join(ROOT, "src/app")).map(rel).filter((p) => /^\s*["']use client["']/.test(read(p)));
    for (const p of clients) expect(read(p), p).not.toMatch(/@\/server|@\/modules\/identity/);
  });
});
