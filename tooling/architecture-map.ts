/**
 * نگهبانِ تطبیقِ `ARCHITECTURE.md` با واقعیتِ مخزن (برش ۰۱۰۱؛ ADR-0102؛ بدهیِ ۱۰ در بخش ۹.۲ خودِ سند).
 *
 * ریشه: سندِ نقشه فهرستِ راهنماست نه منبعِ حقیقت (ADR-0101) و تا امروز هیچ ماشینی آن را با مخزن نمی‌سنجید؛ همان خطرِ ADR-0038
 * («مستندِ دروغ از نبودنِ مستند بدتر است»): ماژولِ تازه، ADRِ تازه، یا یک importِ تازه بی‌خبر سند را کهنه می‌کرد و عاملِ تازه
 * بر پایهٔ نقشهٔ کهنه تصمیم می‌گرفت.
 *
 * این فایل **منطقِ خالص** است (بی‌I/O؛ `markdown` + `facts` ← فهرستِ یافته‌ها). خواندنِ دیسک در `architecture-map-facts.ts` و
 * آزمونِ زندهٔ مخزن در `architecture-map.repo.test.ts` است. آنچه ماشین می‌تواند بسنجد قفل می‌شود، نه معنای جمله‌ها:
 *   ۱) درختِ بخش ۳: هر پوشهٔ `src/modules/*` دقیقاً یک‌بار؛ شمارِ هر خانواده و کل؛ لایه/`pure`/`⚠` برابرِ registry؛
 *   ۲) جدولِ ۴.۳: یک ردیف برای هر ماژول، خانوادهٔ هم‌نام با درخت، وابسته‌به و مصرف‌کنندگان **برابرِ importهای واقعیِ**
 *      کدِ منبع (بدون آزمون)، و هر «export کلیدی» واقعاً در `index.ts` هست؛
 *   ۳) نمودارهای Mermaid (۴.۱ و ۴.۲): یال‌ها و عددِ روی فلش‌ها برابرِ گرافِ importِ واقعی؛ نمودارِ درون‌خانواده کاملِ خانواده است؛
 *   ۴) جدولِ ADR (بخش ۸): برابرِ فایل‌های `docs/adr/` (هیچ ADRِ جاافتاده/ساختگی/تکراری)، بی‌متنِ خالی؛
 *   ۵) شمارنده‌های بخش ۰ (ماژول، خالص/I/O، humanReview، registry، ADR و وضعیت‌هایش، تحویل/task، فایل‌های آزمون، کفِ دروازه)
 *      و همهٔ ذکرهای «کفِ …» در سند؛
 *   ۶) بخش ۴.۴: عددِ fan-in پرمصرف‌ترین‌ها؛ بخش ۵: «وصل نیست»ها واقعاً از بیرونِ `src/modules` import نمی‌شوند و هر ماژولِ وصل‌شده
 *      در بخش ۵ نام برده شده است.
 * فقط افزودنِ آزمون؛ هیچ کد/آزمونِ موجود عوض نمی‌شود. بسته‌شدن به «فرمتِ فعلیِ سند» عمدی است (شکست‌بسته): ردیفی که تجزیه نشود
 * خودش یافته است، نه نادیده گرفته می‌شود.
 */
import type { ModuleInfo } from "../src/modules/registry";

export type Rule =
  | "registry-sync"
  | "tree-block"
  | "tree-line"
  | "tree-count"
  | "tree-module"
  | "tree-attrs"
  | "table-line"
  | "table-row"
  | "table-family"
  | "table-layer"
  | "table-deps"
  | "table-consumers"
  | "table-exports"
  | "mermaid-structure"
  | "mermaid-macro"
  | "mermaid-family"
  | "adr-line"
  | "adr-row"
  | "adr-count"
  | "counter"
  | "floor-mention"
  | "fan-in"
  | "wiring";

export type Finding = Readonly<{ rule: Rule; detail: string }>;

export type AdrFact = Readonly<{ number: number; status: "proposed" | "accepted" | "none" | "other" }>;

/** واقعیتِ مخزن (از دیسک خوانده می‌شود؛ در آزمونِ خالص ساختگی می‌آید). */
export type ArchitectureFacts = Readonly<{
  /** ردیف‌های registry (۷۲). */
  modules: readonly ModuleInfo[];
  /** پوشه‌های `src/modules/*` (۵۲). */
  moduleDirs: readonly string[];
  /** ماژول ← ماژول‌هایی که کدِ منبعِ **غیرِآزمونِ** آن import می‌کند (فقط `@/modules/x`، بی‌خودش). */
  moduleImports: Readonly<Record<string, readonly string[]>>;
  /** ماژول ← فایل‌های **بیرون از** `src/modules` (غیرآزمون) که آن را import می‌کنند. */
  externalImporters: Readonly<Record<string, readonly string[]>>;
  /** ماژول ← متنِ `index.ts`. */
  indexSources: Readonly<Record<string, string>>;
  adrs: readonly AdrFact[];
  handoffCount: number;
  taskCount: number;
  /** فایل‌های `*.test.ts` زیرِ `src/` و `tooling/` (همان `include`ِ vitest). */
  testFileCount: number;
  floor: number;
}>;

// ───────────────────────────── ابزارهای متنی ─────────────────────────────

const NUM = "[0-9۰-۹٠-٩][0-9۰-۹٠-٩٬,]*";

/** ارقامِ فارسی/عربی → لاتین. */
export function normalizeDigits(s: string): string {
  return s
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

/** «۱۱٬۵۹۲» / «11592» / «11,592» → عدد؛ نامعتبر ⇒ `null`. */
export function toInt(token: string | undefined): number | null {
  if (token === undefined) return null;
  const t = normalizeDigits(token).replace(/[٬,]/g, "");
  return /^\d+$/.test(t) ? Number(t) : null;
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean => {
  const x = [...new Set(a)].sort();
  const y = [...new Set(b)].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
};
const fmt = (xs: readonly string[]): string => (xs.length === 0 ? "∅" : [...new Set(xs)].sort().join("، "));
const diff = (a: readonly string[], b: readonly string[]): string[] => a.filter((x) => !b.includes(x));
const pad4 = (n: number): string => String(n).padStart(4, "0");
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** تفاوتِ دو فهرستِ رشته‌ای برای پیامِ خطا. */
const delta = (docSide: readonly string[], real: readonly string[]): string =>
  `سند: ${fmt(docSide)} | واقعیت: ${fmt(real)} | فقط در سند: ${fmt(diff(docSide, real))} | فقط در واقعیت: ${fmt(diff(real, docSide))}`;

function findLine(lines: readonly string[], re: RegExp, from = 0): number {
  for (let i = from; i < lines.length; i++) if (re.test(lines[i] ?? "")) return i;
  return -1;
}

/** سلول‌های یک ردیفِ جدولِ مارک‌داون (بدون لبه‌های `|`). */
function cells(line: string): string[] {
  return line
    .replace(/^\|\s*/, "")
    .replace(/\s*\|\s*$/, "")
    .split(/\s+\|\s+/);
}

const ticks = (cell: string): string[] => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? "");

/** سلولِ فهرستِ ماژول: «—» = تهی؛ وگرنه باید دست‌کم یک `x`ِ بک‌تیکی داشته باشد (وگرنه `null` = نامفهوم). */
function listCell(cell: string): string[] | null {
  if (cell.trim() === "—") return [];
  const items = ticks(cell);
  return items.length === 0 ? null : items;
}

/** توضیح‌های `//` و بلوکی حذف می‌شوند تا نامِ ذکرشده در توضیح «export» به حساب نیاید. */
export function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
}

// ───────────────────────────── تجزیه ─────────────────────────────

export type TreeModule = Readonly<{ name: string; layer: number; pure: boolean; review: boolean; family: string }>;
export type TreeFamily = Readonly<{ letter: string; declared: number | null; modules: string[] }>;
export type ParsedTree = Readonly<{
  found: boolean;
  declaredTotal: number | null;
  families: TreeFamily[];
  modules: TreeModule[];
}>;

const TREE_START = /^src\/modules\/\s+\((\S+) ماژول\)\s*$/;
const TREE_FAMILY = /^[├└]─ \[([A-Z])\] .+ — (\S+) ماژول\s*$/;
const TREE_MODULE = /^│\s+[├└]─ ([a-z0-9-]+)\s+L(\d+)\s+(pure|I\/O)(?=\s|$)(?:\s+(⚠)(?=\s|$))?(?:\s+\S.*)?$/;

export function parseTree(lines: readonly string[], out: Finding[]): ParsedTree {
  const start = findLine(lines, TREE_START);
  if (start < 0) {
    out.push({ rule: "tree-block", detail: "بلوکِ درختِ `src/modules/  (N ماژول)` در بخش ۳ پیدا نشد." });
    return { found: false, declaredTotal: null, families: [], modules: [] };
  }
  const declaredTotal = toInt(TREE_START.exec(lines[start] ?? "")?.[1]);
  const families: { letter: string; declared: number | null; modules: string[] }[] = [];
  const modules: TreeModule[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line.trimStart().startsWith("```")) break;
    if (line.trim() === "") continue;
    const f = TREE_FAMILY.exec(line);
    if (f) {
      families.push({ letter: f[1] ?? "", declared: toInt(f[2]), modules: [] });
      continue;
    }
    const m = TREE_MODULE.exec(line);
    const fam = families[families.length - 1];
    if (m && fam) {
      fam.modules.push(m[1] ?? "");
      modules.push({ name: m[1] ?? "", layer: Number(m[2]), pure: m[3] === "pure", review: m[4] === "⚠", family: fam.letter });
      continue;
    }
    out.push({ rule: "tree-line", detail: `سطرِ درختِ بخش ۳ تجزیه نشد: «${line.slice(0, 70)}»` });
  }
  return { found: true, declaredTotal, families, modules };
}

export type TableRow = Readonly<{
  name: string;
  family: string;
  layer: number;
  deps: string[];
  consumers: string[];
  exports: string[];
}>;

export function parseDependencyTable(lines: readonly string[], out: Finding[]): TableRow[] {
  const start = findLine(lines, /^### ۴\.۳/);
  if (start < 0) {
    out.push({ rule: "table-line", detail: "بخشِ «۴.۳ جدولِ کاملِ وابستگی و export» پیدا نشد." });
    return [];
  }
  const rows: TableRow[] = [];
  let family = "";
  let inFence = false;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line.trimStart().startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (/^##(?!#)\s/.test(line) || /^###(?!#)\s/.test(line)) break;
    const h = /^#### ([A-Z])\./.exec(line);
    if (h) {
      family = h[1] ?? "";
      continue;
    }
    if (!line.startsWith("|")) continue;
    if (/^\|\s*ماژول\s*\|/.test(line) || /^\|[\s:|-]+\|\s*$/.test(line)) continue;
    const c = cells(line);
    const name = /^`([a-z0-9-]+)`$/.exec(c[0] ?? "")?.[1];
    const layer = /^\d+$/.test((c[1] ?? "").trim()) ? Number(c[1]) : null;
    const deps = listCell(c[2] ?? "");
    const consumers = listCell(c[3] ?? "");
    if (c.length !== 5 || name === undefined || layer === null || deps === null || consumers === null || family === "") {
      out.push({ rule: "table-line", detail: `ردیفِ جدولِ ۴.۳ تجزیه نشد: «${line.slice(0, 70)}»` });
      continue;
    }
    rows.push({ name, family, layer, deps, consumers, exports: ticks(c[4] ?? "") });
  }
  return rows;
}

export type AdrRow = Readonly<{ number: number; text: string }>;
export type ParsedAdr = Readonly<{ rows: AdrRow[]; declaredCount: number | null }>;

export function parseAdrTable(lines: readonly string[], out: Finding[]): ParsedAdr {
  const start = findLine(lines, /^## ۸\./);
  if (start < 0) {
    out.push({ rule: "adr-line", detail: "بخشِ «۸. خلاصهٔ ADRها» پیدا نشد." });
    return { rows: [], declaredCount: null };
  }
  const declaredCount = toInt(new RegExp(`(${NUM}) مورد\\)\\s*$`).exec(lines[start] ?? "")?.[1]);
  const rows: AdrRow[] = [];
  let inFence = false;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line.trimStart().startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (/^##(?!#)\s/.test(line)) break;
    if (!line.startsWith("|")) continue;
    if (/^\|\s*ADR\s*\|/.test(line) || /^\|[\s:|-]+\|\s*$/.test(line)) continue;
    const m = /^\| (\d{4}) \| (.*) \|\s*$/.exec(line);
    if (!m) {
      out.push({ rule: "adr-line", detail: `ردیفِ جدولِ ADR تجزیه نشد: «${line.slice(0, 70)}»` });
      continue;
    }
    rows.push({ number: Number(m[1]), text: (m[2] ?? "").trim() });
  }
  return { rows, declaredCount };
}

/** `dashed` (`-.->`) = پیوندِ «ساختاری» بدونِ importِ واقعی؛ `-->` = importِ واقعی. */
export type MermaidEdge = Readonly<{ from: string; to: string; label: string | null; dashed: boolean }>;
export type MermaidBlock = Readonly<{
  nodes: ReadonlyMap<string, string>;
  edges: readonly MermaidEdge[];
  badLines: readonly string[];
  startLine: number;
}>;

/** همهٔ بلوک‌های ```mermaid؛ `fenceBalanced=false` یعنی حصارِ بسته‌نشده. */
export function parseMermaid(lines: readonly string[]): { blocks: MermaidBlock[]; fenceBalanced: boolean } {
  const blocks: MermaidBlock[] = [];
  let open: { start: number; body: string[]; mermaid: boolean } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (!line.trimStart().startsWith("```")) {
      open?.body.push(line);
      continue;
    }
    if (open === null) {
      open = { start: i + 1, body: [], mermaid: /^```mermaid\s*$/.test(line.trimStart()) };
      continue;
    }
    if (open.mermaid) blocks.push(toBlock(open.body, open.start));
    open = null;
  }
  return { blocks, fenceBalanced: open === null };
}

function toBlock(body: readonly string[], startLine: number): MermaidBlock {
  const nodes = new Map<string, string>();
  const edges: MermaidEdge[] = [];
  const badLines: string[] = [];
  for (const raw of body.slice(1)) {
    if (raw.trim() === "") continue;
    const n = /^\s+(\w+)\["([^"]+)"\]\s*$/.exec(raw);
    if (n) {
      nodes.set(n[1] ?? "", n[2] ?? "");
      continue;
    }
    const e = /^\s+(\w+) (-->|-\.->)(?:\|([^|]*)\|)? (\w+)\s*$/.exec(raw);
    if (e) {
      edges.push({ from: e[1] ?? "", to: e[4] ?? "", label: e[3] ?? null, dashed: e[2] === "-.->" });
      continue;
    }
    badLines.push(raw.trim());
  }
  return { nodes, edges, badLines, startLine };
}

// ───────────────────────────── بررسی ─────────────────────────────

const FLOOR_MENTION = new RegExp(`(?:کفِ|کف:)\\s*(?:\`MIN_PASSED_TESTS\\s*=\\s*)?(${NUM})`, "g");

/** یال‌های importِ واقعی (a→b) فقط بینِ ماژول‌های موجود. */
function realEdges(facts: ArchitectureFacts): Array<[string, string]> {
  const dirs = new Set(facts.moduleDirs);
  const out: Array<[string, string]> = [];
  for (const a of facts.moduleDirs) {
    for (const b of new Set(facts.moduleImports[a] ?? [])) if (dirs.has(b) && b !== a) out.push([a, b]);
  }
  return out;
}

export function checkArchitectureMap(markdown: string, facts: ArchitectureFacts): Finding[] {
  const out: Finding[] = [];
  const lines = markdown.split("\n");
  const dirs = [...facts.moduleDirs].sort();
  const dirSet = new Set(dirs);
  const registry = new Map(facts.modules.map((m) => [m.name, m]));
  const edges = realEdges(facts);
  const realDeps = (n: string): string[] => edges.filter(([a]) => a === n).map(([, b]) => b);
  const realConsumers = (n: string): string[] => edges.filter(([, b]) => b === n).map(([a]) => a);

  // ۰) registry ↔ پوشه‌ها
  for (const d of dirs) if (!registry.has(d)) out.push({ rule: "registry-sync", detail: `پوشهٔ src/modules/${d} ردیفِ registry ندارد.` });

  // ۱) درخت
  const tree = parseTree(lines, out);
  if (tree.found) {
    if (tree.declaredTotal !== dirs.length) out.push({ rule: "tree-count", detail: `سرتیترِ درخت ${tree.declaredTotal ?? "؟"} ماژول می‌گوید؛ واقعیت ${dirs.length}.` });
    let declaredSum = 0;
    for (const f of tree.families) {
      declaredSum += f.declared ?? 0;
      if (f.declared !== f.modules.length) out.push({ rule: "tree-count", detail: `خانوادهٔ ${f.letter}: سرتیتر ${f.declared ?? "؟"} می‌گوید، ${f.modules.length} ماژول فهرست شده.` });
    }
    if (declaredSum !== dirs.length) out.push({ rule: "tree-count", detail: `جمعِ شمارِ خانواده‌ها ${declaredSum} است؛ واقعیت ${dirs.length}.` });
    const letters = tree.families.map((f) => f.letter);
    if (new Set(letters).size !== letters.length) out.push({ rule: "tree-count", detail: `حرفِ خانواده تکراری است: ${letters.join("")}` });
    const seen = new Map<string, number>();
    for (const m of tree.modules) seen.set(m.name, (seen.get(m.name) ?? 0) + 1);
    for (const [name, n] of seen) {
      if (n > 1) out.push({ rule: "tree-module", detail: `${name} ${n} بار در درخت آمده (باید دقیقاً یک‌بار).` });
      if (!dirSet.has(name)) out.push({ rule: "tree-module", detail: `${name} در درخت هست ولی پوشه‌ای در src/modules ندارد.` });
    }
    for (const d of dirs) if (!seen.has(d)) out.push({ rule: "tree-module", detail: `${d} پوشه دارد ولی در درختِ بخش ۳ نیست.` });
    for (const m of tree.modules) {
      const r = registry.get(m.name);
      if (!r) continue;
      if (r.layer !== m.layer || r.pure !== m.pure || r.humanReview !== m.review) {
        out.push({
          rule: "tree-attrs",
          detail: `${m.name}: سند L${m.layer}/${m.pure ? "pure" : "I/O"}/${m.review ? "⚠" : "-"} ولی registry L${r.layer}/${r.pure ? "pure" : "I/O"}/${r.humanReview ? "⚠" : "-"}.`,
        });
      }
    }
  }
  const familyOf = new Map(tree.modules.map((m) => [m.name, m.family]));

  // ۲) جدولِ ۴.۳
  const rows = parseDependencyTable(lines, out);
  const rowCount = new Map<string, number>();
  for (const r of rows) rowCount.set(r.name, (rowCount.get(r.name) ?? 0) + 1);
  for (const [name, n] of rowCount) {
    if (n > 1) out.push({ rule: "table-row", detail: `${name} ${n} ردیف در جدولِ ۴.۳ دارد.` });
    if (!dirSet.has(name)) out.push({ rule: "table-row", detail: `${name} در جدولِ ۴.۳ هست ولی پوشه ندارد.` });
  }
  for (const d of dirs) if (!rowCount.has(d)) out.push({ rule: "table-row", detail: `${d} ردیفی در جدولِ ۴.۳ ندارد.` });
  for (const r of rows) {
    if (!dirSet.has(r.name)) continue;
    const fam = familyOf.get(r.name);
    if (tree.found && fam !== undefined && fam !== r.family) out.push({ rule: "table-family", detail: `${r.name}: در درخت خانوادهٔ ${fam} ولی در جدولِ ۴.۳ زیرِ ${r.family}.` });
    const reg = registry.get(r.name);
    if (reg && reg.layer !== r.layer) out.push({ rule: "table-layer", detail: `${r.name}: لایهٔ سند ${r.layer} ولی registry ${reg.layer}.` });
    if (!sameSet(r.deps, realDeps(r.name))) out.push({ rule: "table-deps", detail: `${r.name} «وابسته به» — ${delta(r.deps, realDeps(r.name))}` });
    if (!sameSet(r.consumers, realConsumers(r.name))) out.push({ rule: "table-consumers", detail: `${r.name} «مصرف‌کنندگان» — ${delta(r.consumers, realConsumers(r.name))}` });
    if (r.exports.length === 0) out.push({ rule: "table-exports", detail: `${r.name}: «export کلیدی» تهی است.` });
    const idx = stripComments(facts.indexSources[r.name] ?? "");
    for (const e of r.exports) {
      if (/^\d+ export$/.test(normalizeDigits(e))) continue;
      if (!new RegExp(`(?<![\\w$])${escapeRe(e)}(?![\\w$])`).test(idx)) out.push({ rule: "table-exports", detail: `${r.name}: export «${e}» در index.ts نیست (حذف/تغییرِ نام؟).` });
    }
  }

  // ۳) Mermaid
  const mm = parseMermaid(lines);
  if (!mm.fenceBalanced) out.push({ rule: "mermaid-structure", detail: "حصارِ ``` بسته‌نشده است." });
  checkMermaid(mm.blocks, tree, facts, edges, out);

  // ۴) ADR
  const adr = parseAdrTable(lines, out);
  const adrNums = facts.adrs.map((a) => a.number);
  const adrSeen = new Map<number, number>();
  for (const r of adr.rows) {
    adrSeen.set(r.number, (adrSeen.get(r.number) ?? 0) + 1);
    if (r.text.length === 0) out.push({ rule: "adr-row", detail: `ADR-${pad4(r.number)}: خلاصهٔ ردیف تهی است.` });
  }
  for (const [n, c] of adrSeen) {
    if (c > 1) out.push({ rule: "adr-row", detail: `ADR-${pad4(n)} ${c} ردیف دارد.` });
    if (!adrNums.includes(n)) out.push({ rule: "adr-row", detail: `ADR-${pad4(n)} در جدول هست ولی فایلی در docs/adr ندارد.` });
  }
  for (const n of adrNums) if (!adrSeen.has(n)) out.push({ rule: "adr-row", detail: `ADR-${pad4(n)} فایل دارد ولی در جدولِ بخش ۸ نیست.` });
  if (adr.declaredCount !== adrNums.length) out.push({ rule: "adr-count", detail: `سرتیترِ بخش ۸ ${adr.declaredCount ?? "؟"} مورد می‌گوید؛ واقعیت ${adrNums.length}.` });

  // ۵) شمارنده‌ها
  checkCounters(lines, facts, out);
  checkFloorMentions(markdown, facts.floor, out);

  // ۶) fan-in و اتصالِ زمان‌اجرا
  checkFanIn(lines, facts, edges, out);
  checkWiring(lines, facts, out);

  return out;
}

function checkMermaid(
  blocks: readonly MermaidBlock[],
  tree: ParsedTree,
  facts: ArchitectureFacts,
  edges: ReadonlyArray<[string, string]>,
  out: Finding[],
): void {
  const dirSet = new Set(facts.moduleDirs);
  const familyOf = new Map(tree.modules.map((m) => [m.name, m.family]));
  let macroCount = 0;
  for (const b of blocks) {
    const where = `نمودارِ سطرِ ${b.startLine}`;
    for (const bad of b.badLines) out.push({ rule: "mermaid-structure", detail: `${where}: سطرِ نامفهوم «${bad.slice(0, 60)}»` });
    if (b.nodes.size === 0) {
      out.push({ rule: "mermaid-structure", detail: `${where}: هیچ گرهی ندارد.` });
      continue;
    }
    const dangling = b.edges.filter((e) => !b.nodes.has(e.from) || !b.nodes.has(e.to));
    for (const e of dangling) out.push({ rule: "mermaid-structure", detail: `${where}: یالِ ${e.from}→${e.to} به گرهٔ تعریف‌نشده می‌رسد.` });
    const labels = [...b.nodes.values()];
    if (labels.every((l) => /^[A-Z] ·/.test(l))) {
      macroCount++;
      checkMacro(b, where, tree, edges, familyOf, out);
    } else if (labels.every((l) => dirSet.has(l))) {
      if (new Set(labels).size !== labels.length) out.push({ rule: "mermaid-family", detail: `${where}: یک ماژول دوبار گره شده.` });
      const fams = [...new Set(labels.map((n) => familyOf.get(n) ?? "?"))];
      if (fams.length !== 1) {
        out.push({ rule: "mermaid-family", detail: `${where}: گره‌ها از چند خانواده‌اند (${fams.join("،")}).` });
        continue;
      }
      const fam = tree.families.find((f) => f.letter === fams[0]);
      if (fam && !sameSet(fam.modules, labels)) out.push({ rule: "mermaid-family", detail: `${where}: گره‌های نمودار کاملِ خانوادهٔ ${fam.letter} نیست — ${delta(labels, fam.modules)}` });
      const live = b.edges.filter((e) => !dangling.includes(e));
      const key = (e: MermaidEdge): string => `${b.nodes.get(e.from)}>${b.nodes.get(e.to)}`;
      const solid = live.filter((e) => !e.dashed).map(key);
      const dashed = live.filter((e) => e.dashed).map(key);
      if (new Set([...solid, ...dashed]).size !== solid.length + dashed.length) out.push({ rule: "mermaid-family", detail: `${where}: یالِ تکراری دارد.` });
      const real = edges.filter(([a, c]) => labels.includes(a) && labels.includes(c)).map(([a, c]) => `${a}>${c}`);
      if (!sameSet(solid, real.filter((k) => !dashed.includes(k)))) out.push({ rule: "mermaid-family", detail: `${where}: یالِ پیوسته (importِ واقعی) با کدِ منبع نمی‌خواند — ${delta(solid, real)}` });
      for (const k of dashed) {
        if (real.includes(k)) out.push({ rule: "mermaid-family", detail: `${where}: یالِ نقطه‌چینِ «ساختاری» ${k} در واقع importِ واقعی است؛ پیوسته‌اش کنید.` });
      }
    } else {
      out.push({ rule: "mermaid-structure", detail: `${where}: نه نمودارِ خانواده است نه نمودارِ ماژول‌ها (برچسبِ ناشناخته).` });
    }
  }
  if (macroCount !== 1) out.push({ rule: "mermaid-macro", detail: `نمودارِ کلانِ خانواده‌ها باید دقیقاً یکی باشد؛ ${macroCount} یافت شد.` });
}

function checkMacro(
  b: MermaidBlock,
  where: string,
  tree: ParsedTree,
  edges: ReadonlyArray<[string, string]>,
  familyOf: ReadonlyMap<string, string>,
  out: Finding[],
): void {
  const letterOf = new Map([...b.nodes].map(([id, l]) => [id, l.slice(0, 1)]));
  const docLetters = [...letterOf.values()];
  const treeLetters = tree.families.map((f) => f.letter);
  if (tree.found && !sameSet(docLetters, treeLetters)) out.push({ rule: "mermaid-macro", detail: `${where}: خانواده‌های نمودار با درخت نمی‌خوانند — ${delta(docLetters, treeLetters)}` });
  const real = new Map<string, number>();
  for (const [a, c] of edges) {
    const fa = familyOf.get(a);
    const fc = familyOf.get(c);
    if (fa === undefined || fc === undefined || fa === fc) continue;
    real.set(`${fa}>${fc}`, (real.get(`${fa}>${fc}`) ?? 0) + 1);
  }
  const doc = new Map<string, number>();
  for (const e of b.edges) {
    const key = `${letterOf.get(e.from)}>${letterOf.get(e.to)}`;
    const n = toInt(e.label ?? undefined);
    if (n === null) {
      out.push({ rule: "mermaid-macro", detail: `${where}: یالِ ${key} عددِ import ندارد.` });
      continue;
    }
    if (doc.has(key)) out.push({ rule: "mermaid-macro", detail: `${where}: یالِ ${key} تکراری است.` });
    doc.set(key, n);
  }
  for (const key of new Set([...doc.keys(), ...real.keys()])) {
    if (doc.get(key) !== real.get(key)) out.push({ rule: "mermaid-macro", detail: `${where}: یالِ ${key} — سند ${doc.get(key) ?? "نیست"} ولی importِ واقعی ${real.get(key) ?? "نیست"}.` });
  }
}

function section(lines: readonly string[], startRe: RegExp, endRe: RegExp): string[] | null {
  const s = findLine(lines, startRe);
  if (s < 0) return null;
  const e = findLine(lines, endRe, s + 1);
  return lines.slice(s, e < 0 ? lines.length : e);
}

function checkCounters(lines: readonly string[], facts: ArchitectureFacts, out: Finding[]): void {
  const sec = section(lines, /^## ۰\./, /^## ۱\./);
  if (sec === null) {
    out.push({ rule: "counter", detail: "بخشِ «۰. خلاصهٔ یک‌دقیقه‌ای» پیدا نشد." });
    return;
  }
  const dirSet = new Set(facts.moduleDirs);
  const built = facts.modules.filter((m) => dirSet.has(m.name));
  const adrCount = (s: AdrFact["status"]): number => facts.adrs.filter((a) => a.status === s).length;
  const lastAdr = facts.adrs.reduce((mx, a) => Math.max(mx, a.number), 0);
  const expect = (label: string, doc: number | null, actual: number): void => {
    if (doc !== actual) out.push({ rule: "counter", detail: `${label}: سند ${doc ?? "نامفهوم/نیست"} ولی واقعیت ${actual}.` });
  };
  const row = (labelRe: RegExp): string | undefined => sec.find((l) => labelRe.test(l));
  const n1 = (text: string | undefined, re: RegExp): number | null => (text === undefined ? null : toInt(re.exec(text)?.[1]));
  const firstValue = new RegExp(`^\\|[^|]*\\|\\s*(${NUM})`);

  const modRow = row(/^\| ماژول در/);
  expect("ماژول‌ها", n1(modRow, /\*\*(.+?)\*\*/), facts.moduleDirs.length);
  expect("ماژولِ خالص", n1(modRow, new RegExp(`(${NUM}) خالص`)), built.filter((m) => m.pure).length);
  expect("ماژولِ دارای I/O", n1(modRow, new RegExp(`(${NUM}) دارای I/O`)), built.filter((m) => !m.pure).length);
  expect("ماژولِ humanReview", n1(modRow, new RegExp(`(${NUM}) با `)), built.filter((m) => m.humanReview).length);

  const regRow = row(/^\| ردیف در registry/);
  expect("ردیف‌های registry", n1(regRow, firstValue), facts.modules.length);
  expect("registry: ساخته‌شده", n1(regRow, new RegExp(`(${NUM}) ساخته‌شده`)), built.length);
  expect("registry: برنامه‌ریزی‌شدهٔ نساخته", n1(regRow, new RegExp(`\\+ (${NUM}) برنامه`)), facts.modules.length - built.length);

  const adrRow = row(/^\| ADR \|/);
  expect("ADR", n1(adrRow, firstValue), facts.adrs.length);
  expect("ADR: آخرین شماره", n1(adrRow, new RegExp(`–(${NUM})[؛)]`)), lastAdr);
  expect("ADR «پیشنهادی»", n1(adrRow, new RegExp(`(${NUM}) «پیشنهادی»`)), adrCount("proposed"));
  expect("ADR «پذیرفته‌شده»", n1(adrRow, new RegExp(`(${NUM}) «پذیرفته‌شده»`)), adrCount("accepted"));
  expect("ADR بدون خطِ وضعیت", n1(adrRow, new RegExp(`(${NUM}) بدون خطِ وضعیت`)), adrCount("none"));
  if (adrCount("other") > 0) out.push({ rule: "counter", detail: `${adrCount("other")} ADR وضعیتی دارد که نه «پیشنهادی» است نه «پذیرفته‌شده» (سند فقط این دو و «بدون وضعیت» را می‌شمارد).` });

  // هر ذکرِ «N ADRِ «پیشنهادی»» در کلِ سند (مثلاً بدهیِ ۷) باید با شمارِ واقعی بخواند.
  for (const m of lines.join("\n").matchAll(new RegExp(`(${NUM}) ADRِ «پیشنهادی»`, "g"))) expect("ذکرِ «ADRِ پیشنهادی» در متنِ سند", toInt(m[1]), adrCount("proposed"));

  const hoRow = row(/^\| یادداشتِ تحویل/);
  const pair = hoRow === undefined ? null : new RegExp(`^\\|[^|]*\\|\\s*(${NUM})\\s*/\\s*(${NUM})`).exec(hoRow);
  expect("یادداشت‌های تحویل", toInt(pair?.[1]), facts.handoffCount);
  expect("taskها", toInt(pair?.[2]), facts.taskCount);

  expect("کفِ دروازه (جدولِ شمارنده‌ها)", n1(row(/^\| دروازهٔ آزمون/), /MIN_PASSED_TESTS\s*=\s*([0-9۰-۹٬,]+)/), facts.floor);

  const summary = sec.find((l) => /^- \*\*امروز چیست:\*\*/.test(l));
  const sm = summary === undefined ? null : new RegExp(`\\((${NUM}) ماژول، (${NUM}) ADR، .*?کفِ (${NUM}) آزمونِ سبز روی (${NUM}) فایل\\)`).exec(summary);
  expect("خلاصه: ماژول‌ها", toInt(sm?.[1]), facts.moduleDirs.length);
  expect("خلاصه: ADR", toInt(sm?.[2]), facts.adrs.length);
  expect("خلاصه: کفِ دروازه", toInt(sm?.[3]), facts.floor);
  expect("خلاصه: فایل‌های آزمون", toInt(sm?.[4]), facts.testFileCount);
}

function checkFloorMentions(markdown: string, floor: number, out: Finding[]): void {
  const found = [...markdown.matchAll(FLOOR_MENTION)];
  if (found.length < 2) out.push({ rule: "floor-mention", detail: `انتظار می‌رفت دست‌کم دو ذکرِ «کفِ …» در سند باشد؛ ${found.length} یافت شد.` });
  for (const m of found) {
    if (toInt(m[1]) !== floor) out.push({ rule: "floor-mention", detail: `ذکرِ «${m[0].trim()}» با کفِ واقعی ${floor} نمی‌خواند.` });
  }
}

function checkFanIn(lines: readonly string[], facts: ArchitectureFacts, edges: ReadonlyArray<[string, string]>, out: Finding[]): void {
  const line = lines.find((l) => l.includes("(fan-in)"));
  const tail = line === undefined ? undefined : /\(fan-in\)\s*:(.*?)(?: — |$)/.exec(line)?.[1];
  const pairs = tail === undefined ? [] : [...tail.matchAll(new RegExp(`\`([a-z0-9-]+)\`\\s+(${NUM})`, "g"))];
  if (pairs.length === 0) {
    out.push({ rule: "fan-in", detail: "بندِ «پرمصرف‌ترین ماژول‌ها (fan-in)» در ۴.۴ پیدا/تجزیه نشد." });
    return;
  }
  const fan = (n: string): number => new Set(edges.filter(([, b]) => b === n).map(([a]) => a)).size;
  const listed = new Set(pairs.map((p) => p[1] ?? ""));
  let min = Infinity;
  for (const p of pairs) {
    const name = p[1] ?? "";
    const n = toInt(p[2]);
    if (!facts.moduleDirs.includes(name)) {
      out.push({ rule: "fan-in", detail: `«${name}» ماژول نیست.` });
      continue;
    }
    if (n !== fan(name)) out.push({ rule: "fan-in", detail: `${name}: سند ${n ?? "؟"} ولی fan-in واقعی ${fan(name)}.` });
    min = Math.min(min, fan(name));
  }
  for (const d of facts.moduleDirs) {
    if (!listed.has(d) && fan(d) > min) out.push({ rule: "fan-in", detail: `${d} (fan-in ${fan(d)}) از کمترینِ فهرست‌شده (${min}) بیشتر است ولی در فهرست نیست.` });
  }
}

function checkWiring(lines: readonly string[], facts: ArchitectureFacts, out: Finding[]): void {
  const sec = section(lines, /^## ۵\./, /^## ۶\./);
  if (sec === null) {
    out.push({ rule: "wiring", detail: "بخشِ «۵. زمان‌اجرا» پیدا نشد." });
    return;
  }
  const text = sec.join("\n");
  for (const d of facts.moduleDirs) {
    const by = facts.externalImporters[d] ?? [];
    if (by.length > 0 && !new RegExp(`(?<![\\w-])${escapeRe(d)}(?![\\w-])`).test(text)) {
      out.push({ rule: "wiring", detail: `${d} از بیرونِ src/modules import می‌شود (${by[0]}) ولی در بخش ۵ نامی از آن نیست.` });
    }
  }
  const claim = sec.find((l) => l.includes("وصل نیست"));
  const claimText = claim === undefined ? "" : claim.slice(claim.indexOf("وصل نیست")).replace(/^[^:]*:\*\*/, "");
  const patterns = ticks(claimText.split(/\.\s/)[0] ?? "");
  if (patterns.length === 0) {
    out.push({ rule: "wiring", detail: "فهرستِ «وصل نیست» در بخش ۵ پیدا/تجزیه نشد." });
    return;
  }
  for (const p of patterns) {
    const re = new RegExp(`^${p.split("*").map(escapeRe).join("[a-z0-9-]*")}$`);
    const hit = facts.moduleDirs.filter((d) => re.test(d));
    if (hit.length === 0) out.push({ rule: "wiring", detail: `الگوی «${p}» در فهرستِ «وصل نیست» هیچ ماژولی را نمی‌گیرد.` });
    for (const d of hit) {
      const by = facts.externalImporters[d] ?? [];
      if (by.length > 0) out.push({ rule: "wiring", detail: `${d} «وصل نیست» خوانده شده ولی ${by[0]} آن را import می‌کند.` });
    }
  }
}
