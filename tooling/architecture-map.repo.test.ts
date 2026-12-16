/**
 * آزمونِ زندهٔ نگهبانِ `ARCHITECTURE.md` روی مخزنِ واقعی (ADR-0102): سند باید با registry، پوشه‌ها، importهای واقعی، ADRها، تحویل/taskها،
 * کفِ دروازه و اتصالِ زمان‌اجرا بخواند. اگر این آزمون قرمز شد یعنی **سند کهنه شده** (یا واقعیت عوض شده و سند نه): پیامِ هر یافته می‌گوید
 * کدام سطر/عدد را چگونه به‌روز کنید (روشِ بازتولید: بخش ۱۰ خودِ سند). آزمون‌های خالص: `architecture-map.test.ts`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkArchitectureMap, type ArchitectureFacts, type Finding, type Rule } from "./architecture-map";
import { readArchitectureFacts } from "./architecture-map-facts";

const ROOT = join(__dirname, "..");
const DOC = readFileSync(join(ROOT, "ARCHITECTURE.md"), "utf8");
const FACTS = readArchitectureFacts(ROOT);

const show = (fs: readonly Finding[]): string => fs.map((f) => `[${f.rule}] ${f.detail}`).join("\n");
const rulesOf = (fs: readonly Finding[]): Rule[] => [...new Set(fs.map((f) => f.rule))];

function mutate(doc: string, from: string | RegExp, to: string): string {
  const out = doc.replace(from, to);
  if (out === doc) throw new Error(`جهش روی ARCHITECTURE.md اعمال نشد (لنگرِ «${String(from)}» پیدا نشد)؛ لنگر را با سندِ فعلی هماهنگ کنید.`);
  return out;
}

describe("tooling: ARCHITECTURE.md ↔ مخزنِ واقعی", () => {
  it("واقعیتِ خوانده‌شده تهی/ناقص نیست (نگهبانِ تهی‌بودنِ خودِ خواننده)", () => {
    expect(FACTS.moduleDirs.length).toBeGreaterThanOrEqual(50);
    expect(FACTS.modules.length).toBeGreaterThanOrEqual(FACTS.moduleDirs.length);
    expect(FACTS.adrs.length).toBeGreaterThanOrEqual(100);
    expect(FACTS.handoffCount).toBeGreaterThanOrEqual(100);
    expect(FACTS.taskCount).toBeGreaterThanOrEqual(98);
    expect(FACTS.testFileCount).toBeGreaterThanOrEqual(459);
    expect(FACTS.floor).toBeGreaterThanOrEqual(11592);
    const edges = Object.values(FACTS.moduleImports).reduce((n, v) => n + v.length, 0);
    expect(edges).toBeGreaterThan(80);
    expect(Object.keys(FACTS.externalImporters).length).toBeGreaterThan(5);
    for (const d of FACTS.moduleDirs) expect(FACTS.indexSources[d], `${d}: index.ts`).toBeTruthy();
  });

  it("ARCHITECTURE.md هیچ ناهم‌خوانی‌ای با مخزن ندارد", () => {
    const findings = checkArchitectureMap(DOC, FACTS);
    expect(findings, `سند کهنه است — موارد را در ARCHITECTURE.md اصلاح کنید:\n${show(findings)}`).toEqual([]);
  });
});

describe("tooling: ARCHITECTURE.md — جهش روی سندِ واقعی (نگهبان باید دندان داشته باشد)", () => {
  const caught = (doc: string, facts: ArchitectureFacts, ...expected: Rule[]): void => {
    const r = rulesOf(checkArchitectureMap(doc, facts));
    for (const rule of expected) expect(r, `باید «${rule}» گرفته می‌شد؛ یافته‌ها: ${r.join(",")}`).toContain(rule);
  };

  it("حذفِ یک ماژول از درخت", () => {
    caught(mutate(DOC, /^│\s+[├└]─ ai-gateway\s.*\n/m, ""), FACTS, "tree-module", "tree-count");
  });

  it("عوضِ لایهٔ یک ماژول در درخت و در جدول", () => {
    caught(mutate(DOC, /(│\s+[├└]─ ledger\s+L)3/, "$14"), FACTS, "tree-attrs");
    caught(mutate(DOC, "| `ledger` | 3 |", "| `ledger` | 4 |"), FACTS, "table-layer");
  });

  it("وابستگیِ ساختگی/گم‌شده در جدولِ ۴.۳", () => {
    caught(mutate(DOC, "| `ai-provider-http` | 4 | `ai-gateway` |", "| `ai-provider-http` | 4 | `ai-gateway`، `ledger` |"), FACTS, "table-deps");
    caught(mutate(DOC, "| `ai-provider-http` | 4 | `ai-gateway` |", "| `ai-provider-http` | 4 | — |"), FACTS, "table-deps");
  });

  it("عددِ روی فلشِ نمودارِ کلان و یالِ نمودارِ درون‌خانواده", () => {
    caught(mutate(DOC, "D -->|4| B", "D -->|5| B"), FACTS, "mermaid-macro");
    caught(mutate(DOC, /^  ai_provider_http --> ai_gateway\n/m, ""), FACTS, "mermaid-family");
  });

  it("حذف/تکرارِ ردیفِ ADR", () => {
    const row = /^\| 0050 \|.*\n/m;
    caught(mutate(DOC, row, ""), FACTS, "adr-row");
    const line = row.exec(DOC)?.[0] ?? "";
    caught(mutate(DOC, row, line + line), FACTS, "adr-row");
  });

  it("عددهای بخش ۰ و کفِ دروازه", () => {
    const fa = (n: number): string => String(n).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)] as string);
    caught(mutate(DOC, `**${fa(FACTS.moduleDirs.length)}**`, `**${fa(FACTS.moduleDirs.length + 1)}**`), FACTS, "counter");
    caught(mutate(DOC, `MIN_PASSED_TESTS = ${FACTS.floor}`, `MIN_PASSED_TESTS = ${FACTS.floor - 1}`), FACTS, "counter", "floor-mention");
    caught(mutate(DOC, /(سبز روی )[۰-۹]+( فایل)/, "$1۱$2"), FACTS, "counter");
  });

  it("fan-in پرمصرف‌ترین‌ها", () => {
    caught(mutate(DOC, /(`ai-gateway` )۹/, "$1۸"), FACTS, "fan-in");
  });

  it("وصل‌کردنِ ماژولِ «وصل نیست» به برنامه بی‌به‌روزکردنِ سند", () => {
    caught(DOC, { ...FACTS, externalImporters: { ...FACTS.externalImporters, ledger: ["src/app/x/route.ts"] } }, "wiring");
    caught(DOC, { ...FACTS, externalImporters: { ...FACTS.externalImporters, "identity-ratelimit": ["src/app/api/auth/route.ts"] } }, "wiring");
  });

  it("ماژولِ تازه‌ای که در سند نیامده", () => {
    const withNew: ArchitectureFacts = {
      ...FACTS,
      moduleDirs: [...FACTS.moduleDirs, "brand-new"],
      moduleImports: { ...FACTS.moduleImports, "brand-new": [] },
      modules: [...FACTS.modules, { name: "brand-new", layer: 1, step: 2, title: "t", purpose: "p", dependsOn: [], pure: true, humanReview: false, status: "planned" }],
    };
    caught(DOC, withNew, "tree-module", "table-row", "counter");
  });

  it("ADRِ تازه‌ای که در سند نیامده", () => {
    const last = FACTS.adrs.reduce((m, a) => Math.max(m, a.number), 0);
    caught(DOC, { ...FACTS, adrs: [...FACTS.adrs, { number: last + 1, status: "proposed" }] }, "adr-row", "adr-count", "counter");
  });
});
