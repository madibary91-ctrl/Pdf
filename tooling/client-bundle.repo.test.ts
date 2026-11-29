import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { MODULES } from "../src/modules/registry";
import { analyzeClientGraph, checkClientBundle, describeLeak, policyFromRegistry, type SourceFile } from "./client-bundle";

const ROOT = join(__dirname, "..");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

const FILES: SourceFile[] = walk(join(ROOT, "src")).map((p) => ({ path: relative(ROOT, p).replace(/\\/g, "/"), content: readFileSync(p, "utf8") }));
const POLICY = policyFromRegistry(MODULES);
const GRAPH = analyzeClientGraph(FILES, POLICY);
const ENTRY_RE = /^\s*(?:(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)\s*)*["']use client["']/;

const withExtra = (path: string, extra: string): SourceFile[] => FILES.map((f) => (f.path === path ? { path, content: `${f.content}\n${extra}\n` } : f));
const leaksOf = (files: SourceFile[]) => checkClientBundle(files, POLICY);

const ALL_REACHED = [...new Set([...GRAPH.reached.values()].flat())].sort();
/** ماژول‌های ناپاکی که پوشهٔ واقعی دارند (ماژولِ «planned» هنوز فایلی ندارد؛ importش `unresolved-import` است). */
const IMPURE = MODULES.filter((m) => !m.pure && FILES.some((f) => f.path === `src/modules/${m.name}/index.ts`)).map((m) => m.name);

describe("client-bundle (مخزنِ واقعی): بستهٔ مرورگر پاک است", () => {
  it("هیچ نشتِ مستقیم یا گذرایی از `\"use client\"` به سرور/I/O نیست", () => {
    expect(GRAPH.leaks.map(describeLeak)).toEqual([]);
  });

  it("ورودی‌های کلاینت با تشخیصِ مستقل (regex روی متن) یکی‌اند — آزمون تهی نیست", () => {
    const independent = FILES.filter((f) => ENTRY_RE.test(f.content)).map((f) => f.path).sort();
    expect(GRAPH.entries).toEqual(independent);
    expect(GRAPH.entries.length).toBeGreaterThanOrEqual(10);
    for (const must of [
      "src/app/citations/answer/answer-workbench.tsx",
      "src/app/citations/claims/claims-workbench.tsx",
      "src/app/citations/workbench.tsx",
      "src/app/_components/site-nav.tsx",
    ]) {
      expect(GRAPH.entries, must).toContain(must);
    }
  });

  it("صفحه‌های سروری (`page.tsx`) و `route.ts`ها ورودیِ کلاینت نیستند", () => {
    for (const e of GRAPH.entries) {
      expect(e.endsWith("/page.tsx"), e).toBe(false);
      expect(e.includes("/api/"), e).toBe(false);
    }
  });

  it("گراف واقعاً به ماژول‌ها می‌رسد (اگر نمی‌رسید، «بدونِ نشت» بی‌معنی بود)", () => {
    const reached = new Set(GRAPH.reached.get("src/app/citations/answer/answer-workbench.tsx"));
    for (const must of [
      "src/app/citations/answer-audit.ts",
      "src/app/citations/claims-view.ts",
      "src/app/citations/check-view.ts",
      "src/modules/citation-verifier/index.ts",
      "src/modules/legal-kb-schema/index.ts",
      "src/modules/persian-text/index.ts",
      "src/modules/jalali-date/index.ts",
    ]) {
      expect(reached.has(must), must).toBe(true);
    }
    expect(ALL_REACHED.length).toBeGreaterThan(40);
  });

  it("کنترلِ منفی: منبعِ پایگاهِ ذخیره‌شده و `@/db` و ارکستراتور هیچ‌کدام در بستهٔ مرورگر نیستند (ADR-0087/0090)", () => {
    for (const bad of ["src/app/citations/stored-corpus-source.ts", "src/db/index.ts"]) expect(ALL_REACHED, bad).not.toContain(bad);
    expect(ALL_REACHED.filter((p) => p.startsWith("src/modules/ai-orchestrator/"))).toEqual([]);
    expect(ALL_REACHED.filter((p) => p.startsWith("src/app/api/"))).toEqual([]);
  });

  it("هیچ فایلِ دسترس‌پذیری در ماژولِ `pure:false` نیست و هیچ ماژولی ناشناخته نیست", () => {
    const names = new Set(MODULES.map((m) => m.name));
    for (const p of ALL_REACHED) {
      const m = /^src\/modules\/([^/]+)\//.exec(p)?.[1];
      if (m) {
        expect(names.has(m), p).toBe(true);
        expect(IMPURE.includes(m), p).toBe(false);
      }
    }
  });

  it("فهرستِ ماژول‌های ناپاک غیرِ‌تهی است (کنترلِ جهش‌ها تهی نمی‌شود)", () => {
    expect(IMPURE.length).toBeGreaterThan(20);
    expect(IMPURE).toContain("legal-kb-store");
    expect(IMPURE).toContain("ai-gateway");
  });
});

describe("client-bundle (مخزنِ واقعی): پیش‌فرض‌های حل‌کننده با پیکربندیِ واقعی یکی است", () => {
  it("`@/*` در tsconfig دقیقاً به `./src/*` می‌رود (حل‌کنندهٔ ما همین را سخت‌کد کرده است)", () => {
    const cfg = JSON.parse(readFileSync(join(ROOT, "tsconfig.json"), "utf8")) as { compilerOptions: { paths: Record<string, string[]>; baseUrl: string } };
    expect(cfg.compilerOptions.baseUrl).toBe(".");
    expect(cfg.compilerOptions.paths).toEqual({ "@/*": ["./src/*"] });
  });
  it("هر `\"@/…\"`ِ importشده در src به فایلی می‌رسد (حل‌ناشدنی‌ها در گرافِ کلاینت تخلف‌اند، ولی اینجا در کلِ src هم نبود نمی‌شود)", () => {
    const known = new Set(FILES.map((f) => f.path));
    const bad: string[] = [];
    for (const f of FILES) {
      if (f.path.endsWith(".test.ts")) continue;
      for (const m of f.content.matchAll(/from\s+["'](@\/[^"']+)["']/g)) {
        const spec = m[1] as string;
        const t = `src/${spec.slice(2)}`;
        if (![t, `${t}.ts`, `${t}.tsx`, `${t}/index.ts`, `${t}/index.tsx`].some((c) => known.has(c))) bad.push(`${f.path} → ${spec}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("client-bundle (جهش‌آزمایی روی گرافِ واقعی): هر نشتِ تزریق‌شده گرفته می‌شود", () => {
  const FORBIDDEN = ["pg", "node:fs", "node:crypto", "drizzle-orm", "server-only", "next/headers", "@/db"] as const;

  describe("تزریقِ مستقیم در هر ورودیِ کلاینت", () => {
    const cases = GRAPH.entries.flatMap((e) => FORBIDDEN.map((s) => [e, s] as const));
    it.each(cases)("%s + import «%s»", (entry, spec) => {
      const leaks = leaksOf(withExtra(entry, `import ${JSON.stringify(spec)};`));
      const hit = leaks.filter((l) => l.entry === entry && l.rule === "server-import");
      expect(hit.length, `${entry} ← ${spec}`).toBeGreaterThan(0);
      // «@/db» خودش فایلِ سرور است و بعد pg را هم می‌کشد؛ مستقیمِ بودن را فقط برای پکیج‌ها می‌سنجیم.
      if (spec !== "@/db") expect(hit.some((l) => l.file === entry && l.spec === spec && l.chain.length === 1)).toBe(true);
    });
  });

  describe("تزریقِ گذرا در هر فایلِ دسترس‌پذیر", () => {
    it.each(ALL_REACHED)("%s + import «node:crypto»", (target) => {
      const leaks = leaksOf(withExtra(target, `import "node:crypto";`));
      const mine = leaks.filter((l) => l.file === target && l.spec === "node:crypto");
      const expectedEntries = GRAPH.entries.filter((e) => GRAPH.reached.get(e)?.includes(target));
      expect(expectedEntries.length).toBeGreaterThan(0);
      expect(mine.map((l) => l.entry).sort()).toEqual([...expectedEntries].sort());
      for (const l of mine) {
        expect(l.chain[0]).toBe(l.entry);
        expect(l.chain.at(-1)).toBe(target);
      }
    });
  });

  describe("رسیدن به هر ماژولِ pure:false از یک ورودی", () => {
    it.each(IMPURE)("answer-workbench + import «@/modules/%s»", (name) => {
      const entry = "src/app/citations/answer/answer-workbench.tsx";
      const leaks = leaksOf(withExtra(entry, `import "@/modules/${name}";`));
      expect(leaks.some((l) => l.rule === "impure-module" && l.spec === name && l.entry === entry)).toBe(true);
    });
  });

  describe("کنترل‌های منفی (نباید ضدحمله شوند)", () => {
    const entry = "src/app/citations/answer/answer-workbench.tsx";
    it("import type از pg ⇒ بدونِ تخلف", () => {
      expect(leaksOf(withExtra(entry, `import type { Pool } from "pg";`))).toEqual([]);
    });
    it("تزریق در فایلِ سروری که کلاینت به آن نمی‌رسد ⇒ بدونِ تخلف", () => {
      expect(leaksOf(withExtra("src/app/citations/stored-corpus-source.ts", `import "node:fs";`))).toEqual([]);
      expect(leaksOf(withExtra("src/app/citations/answer/page.tsx", `import "pg";`))).toEqual([]);
    });
    it("تزریقِ import به‌جای کامنت: همان خط در کامنت ⇒ بدونِ تخلف", () => {
      expect(leaksOf(withExtra(entry, `// import "pg";`))).toEqual([]);
    });
    it("importِ ناموجود در ورودی شکست‌بسته است", () => {
      const leaks = leaksOf(withExtra(entry, `import "./does-not-exist";`));
      expect(leaks.map((l) => l.rule)).toEqual(["unresolved-import"]);
    });
    it("پکیجِ بیرونیِ تازه در ورودی ⇒ unlisted-package", () => {
      const leaks = leaksOf(withExtra(entry, `import "lodash";`));
      expect(leaks.map((l) => `${l.rule}:${l.spec}`)).toEqual(["unlisted-package:lodash"]);
    });
    it("حذفِ دستورِ «use client» ورودی را از گراف بیرون می‌برد (پس تشخیصِ دستور حیاتی است)", () => {
      const files = FILES.map((f) => (f.path === entry ? { path: f.path, content: f.content.replace(/^\s*"use client";?/, "") + `\nimport "pg";` } : f));
      expect(analyzeClientGraph(files, POLICY).entries).not.toContain(entry);
      expect(checkClientBundle(files, POLICY)).toEqual([]);
    });
  });
});
