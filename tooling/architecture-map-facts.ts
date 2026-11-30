/**
 * خواندنِ «واقعیتِ مخزن» برای نگهبانِ `ARCHITECTURE.md` (ADR-0102). تنها بخشِ I/Oِ این نگهبان است؛ منطق در `architecture-map.ts`.
 * قواعدِ استخراج همانی است که بخش ۱۰ سند می‌گوید: importهای واقعیِ فایل‌های **غیرآزمونِ** `src/` (به‌جز خودِ `registry.ts`).
 * «آزمون» = نامِ `*.test.ts(x)`؛ `test-kit.ts`ها کدِ منبع حساب می‌شوند (همین قاعده در سند آمده و مصرف‌کنندگانِ آن‌ها را هم دارد).
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { MODULES } from "../src/modules/registry";
import { extractImports } from "./boundaries";
import { extractMinPassed } from "./git-discipline";
import type { AdrFact, ArchitectureFacts } from "./architecture-map";

const SKIP = new Set(["node_modules", ".git", ".next", "dist", "test-results", "coverage"]);
const MODULE_IMPORT = /^@\/modules\/([^/]+)(?:\/.*)?$/;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    if (SKIP.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const posix = (p: string): string => p.replace(/\\/g, "/");
const isTest = (p: string): boolean => /\.test\.tsx?$/.test(p);
const isSource = (p: string): boolean => /\.tsx?$/.test(p) && !isTest(p);

function classifyAdr(text: string): AdrFact["status"] {
  const m = /^وضعیت:\s*(.*)$/m.exec(text);
  if (m === null) return "none";
  const s = m[1] ?? "";
  if (s.startsWith("پیشنهادی")) return "proposed";
  if (s.startsWith("پذیرفته")) return "accepted";
  return "other";
}

const numbered = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).filter((n) => /^\d{4}-.+\.md$/.test(n)) : []);

export function readArchitectureFacts(root: string): ArchitectureFacts {
  const modulesRoot = join(root, "src/modules");
  const moduleDirs = readdirSync(modulesRoot)
    .filter((n) => statSync(join(modulesRoot, n)).isDirectory())
    .sort();
  const moduleImports: Record<string, string[]> = {};
  const indexSources: Record<string, string> = {};
  for (const d of moduleDirs) {
    const deps = new Set<string>();
    for (const file of walk(join(modulesRoot, d)).filter(isSource)) {
      for (const spec of extractImports(readFileSync(file, "utf8"))) {
        const m = MODULE_IMPORT.exec(spec);
        if (m?.[1] !== undefined && m[1] !== d) deps.add(m[1]);
      }
    }
    moduleImports[d] = [...deps].sort();
    const idx = join(modulesRoot, d, "index.ts");
    indexSources[d] = existsSync(idx) ? readFileSync(idx, "utf8") : "";
  }

  const externalImporters: Record<string, string[]> = {};
  for (const file of walk(join(root, "src")).filter(isSource)) {
    const rel = posix(file.slice(root.length + 1));
    if (rel.startsWith("src/modules/")) continue;
    for (const spec of extractImports(readFileSync(file, "utf8"))) {
      const m = MODULE_IMPORT.exec(spec);
      const name = m?.[1];
      if (name === undefined || !moduleDirs.includes(name)) continue;
      const list = (externalImporters[name] ??= []);
      if (!list.includes(rel)) list.push(rel);
    }
  }

  const adrDir = join(root, "docs/adr");
  const adrs: AdrFact[] = numbered(adrDir)
    .sort()
    .map((n) => ({ number: Number(n.slice(0, 4)), status: classifyAdr(readFileSync(join(adrDir, n), "utf8")) }));

  const testFileCount = ["src", "tooling"].reduce((sum, d) => sum + walk(join(root, d)).filter((f) => isTest(f) && f.endsWith(".test.ts")).length, 0);
  const floor = extractMinPassed(readFileSync(join(root, "tooling/ci-tests.ts"), "utf8"));
  if (floor === null) throw new Error("MIN_PASSED_TESTS در tooling/ci-tests.ts خوانده نشد.");

  return {
    modules: MODULES,
    moduleDirs,
    moduleImports,
    externalImporters,
    indexSources,
    adrs,
    handoffCount: numbered(join(root, "docs/handoffs")).length,
    taskCount: numbered(join(root, "docs/tasks")).length,
    testFileCount,
    floor,
  };
}
