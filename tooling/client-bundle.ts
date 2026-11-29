/**
 * نگهبانِ «بستهٔ مرورگر» (ADR-0091) — تابعِ خالص روی فهرستِ فایل‌ها.
 *
 * مسئله: هر فایلِ `"use client"` همراهِ همهٔ آنچه (به‌صورتِ گذرا) import می‌کند به مرورگر فرستاده می‌شود. تا امروز
 * «دیتابیس/`node:*`/ماژولِ I/O نباید به بستهٔ مرورگر برسد» فقط با قفلِ سورسِ **هر صفحه** (regexِ فهرستِ importهای مستقیم در
 * آزمون‌های قرارداد) نگه داشته می‌شد؛ importِ **گذرا** (کلاینت ← فایلِ خالص ← ماژول ← `node:crypto`) را هیچ آزمونی نمی‌دید.
 * این فایل گرافِ importِ واقعی را از هر `"use client"` دنبال می‌کند و **شکست‌بسته** است:
 * چیزی که نتوان حلش کرد (importِ نسبی/alias ناموجود، `import(expr)` غیرِ‌ثابت) خودش تخلف است، نه «نادیده».
 *
 * قواعد (کدِ تخلف):
 *  - `server-import`   : پکیجِ سمتِ سرور (`node:*`، builtinها، `pg`، `drizzle-orm`، `server-only`، `next/headers`…) یا
 *                        مسیرِ سمتِ سرور (`src/db/**`، `src/app/api/**`، `src/instrumentation*`).
 *  - `impure-module`   : رسیدن به ماژولی که در `registry` `pure: false` است (I/O دارد).
 *  - `unlisted-package`: پکیجِ بیرونیِ خارج از فهرستِ سفیدِ مرورگر (وابستگیِ تازه = بازبینیِ آگاهانه؛ AGENTS قاعدهٔ ۸).
 *  - `unresolved-import`: importِ نسبی/aliasِ بدونِ فایلِ مقصد (نمی‌توان ادعا کرد پاک است).
 *  - `dynamic-import`  : `import(expr)`/`require(expr)` با آرگومانِ غیرِ‌ثابت (گرافِ ایستا نمی‌تواند مقصد را بداند).
 *
 * `import type` / `export type … from` به بسته نمی‌رسند و نادیده‌اند؛ `import { type A } from` را **محافظه‌کارانه** مقدار
 * حساب می‌کنیم (با `verbatimModuleSyntax` می‌ماند؛ هزینهٔ اشتباهِ محافظه‌کارانه یک هشدارِ زیادی است، نه نشتِ بی‌صدا).
 * تحلیل با درختِ نحوی TypeScript است (نه regex)، پس کامنت/رشته importِ جعلی نمی‌سازد و importِ چندخطی/پویا را نمی‌پرد.
 */
import { builtinModules } from "node:module";
import { posix } from "node:path";
import ts from "typescript";
import type { ModuleInfo } from "../src/modules/registry";

export type SourceFile = Readonly<{ path: string; content: string }>;

export type RuleCode = "server-import" | "impure-module" | "unlisted-package" | "unresolved-import" | "dynamic-import";

export type Leak = Readonly<{
  /** فایلِ `"use client"` که ریشهٔ مسیر است. */
  entry: string;
  rule: RuleCode;
  /** فایلی که importِ مشکل‌دار در آن است. */
  file: string;
  /** مشخصهٔ importِ مشکل‌دار (یا نامِ ماژول/مسیر). */
  spec: string;
  /** کوتاه‌ترین زنجیره از `entry` تا `file` (هر دو شامل). */
  chain: readonly string[];
}>;

export type ImportKind = "static" | "reexport" | "side-effect" | "dynamic" | "require";

/** یک importِ مقداری. `spec: null` یعنی آرگومانِ ثابت نبود. */
export type ImportRef = Readonly<{ spec: string | null; kind: ImportKind }>;

export type Policy = Readonly<{
  /** پکیج‌های بیرونیِ مجاز در مرورگر (نامِ دقیق یا الگوی `نام/*`). */
  allowedPackages: readonly string[];
  /** پکیج‌های سمتِ سرور؛ بر `allowedPackages` غلبه دارند. الگوها: نام، `نام/*` یا `node:*`. */
  serverPackages: readonly string[];
  /** پیشوندِ مسیرهای سمتِ سرور (POSIX، نسبت به ریشه). */
  serverPaths: readonly string[];
  /** ماژول‌هایی که `pure: false` ثبت شده‌اند (از registry). */
  impureModules: ReadonlySet<string>;
}>;

/** فهرستِ سفیدِ مرورگر: فقط آنچه امروز در رابط لازم است. افزودن = تصمیمِ آگاهانه با ADR. */
export const DEFAULT_ALLOWED_PACKAGES: readonly string[] = [
  "react",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
  "react-dom",
  "react-dom/client",
  "next/link",
  "next/navigation",
];

const NODE_BUILTINS: readonly string[] = builtinModules.filter((m) => !m.startsWith("_") && !m.includes("/"));

export const DEFAULT_SERVER_PACKAGES: readonly string[] = [
  "node:*",
  ...NODE_BUILTINS,
  ...NODE_BUILTINS.map((m) => `${m}/*`),
  "pg",
  "pg/*",
  "drizzle-orm",
  "drizzle-orm/*",
  "drizzle-kit",
  "dotenv",
  "dotenv/*",
  "server-only",
  "next/headers",
  "next/server",
  "next/cache",
  "next/cookies",
  "next/after",
];

export const DEFAULT_SERVER_PATHS: readonly string[] = ["src/db/", "src/app/api/", "src/instrumentation"];

export function policyFromRegistry(modules: readonly ModuleInfo[]): Policy {
  return {
    allowedPackages: DEFAULT_ALLOWED_PACKAGES,
    serverPackages: DEFAULT_SERVER_PACKAGES,
    serverPaths: DEFAULT_SERVER_PATHS,
    impureModules: new Set(modules.filter((m) => !m.pure).map((m) => m.name)),
  };
}

// ───────────────────────── تحلیلِ یک فایل ─────────────────────────

type Parsed = Readonly<{ client: boolean; imports: readonly ImportRef[] }>;

const parseCache = new Map<string, Parsed>();

function scriptKind(path: string): ts.ScriptKind {
  if (path.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (path.endsWith(".jsx")) return ts.ScriptKind.JSX;
  if (/\.(?:js|mjs|cjs)$/.test(path)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function stringArg(node: ts.Expression | undefined): string | null {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}

function analyze(path: string, content: string): Parsed {
  const key = `${path}\u0000${content}`;
  const hit = parseCache.get(key);
  if (hit) return hit;

  const sf = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true, scriptKind(path));
  const imports: ImportRef[] = [];

  // «use client» فقط وقتی دستورِ پیشگفتار (prologue) باشد: پیش از هر دستورِ دیگر.
  let client = false;
  for (const stmt of sf.statements) {
    if (ts.isExpressionStatement(stmt) && ts.isStringLiteral(stmt.expression)) {
      if (stmt.expression.text === "use client") client = true;
      continue;
    }
    break;
  }

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      if (node.importClause?.isTypeOnly !== true) {
        imports.push({ spec: stringArg(node.moduleSpecifier), kind: node.importClause ? "static" : "side-effect" });
      }
    } else if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && !node.isTypeOnly) imports.push({ spec: stringArg(node.moduleSpecifier), kind: "reexport" });
    } else if (ts.isImportEqualsDeclaration(node)) {
      if (!node.isTypeOnly && ts.isExternalModuleReference(node.moduleReference)) {
        imports.push({ spec: stringArg(node.moduleReference.expression), kind: "require" });
      }
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        imports.push({ spec: stringArg(node.arguments[0]), kind: "dynamic" });
      } else if (ts.isIdentifier(node.expression) && node.expression.text === "require" && node.arguments.length >= 1) {
        imports.push({ spec: stringArg(node.arguments[0]), kind: "require" });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  const parsed: Parsed = { client, imports };
  parseCache.set(key, parsed);
  return parsed;
}

/** importهای مقداریِ یک فایل (تایپ‌اونلی‌ها نیستند). */
export function listImports(path: string, content: string): ImportRef[] {
  return [...analyze(path, content).imports];
}

/** آیا `"use client"` دستورِ پیشگفتارِ فایل است؟ */
export function isClientEntry(path: string, content: string): boolean {
  return analyze(path, content).client;
}

// ───────────────────────── حلِ مقصد ─────────────────────────

export type Resolved =
  | Readonly<{ type: "file"; path: string }>
  | Readonly<{ type: "package"; name: string }>
  | Readonly<{ type: "asset" }>
  | Readonly<{ type: "unresolved" }>;

const ASSET_EXT = /\.(?:css|svg|png|jpe?g|gif|webp|avif|ico|woff2?|json)$/;
const SOURCE_SUFFIXES = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"] as const;

function normalize(path: string): string {
  return path.replace(/\\/g, "/");
}

export function resolveImport(fromPath: string, spec: string, known: ReadonlySet<string>): Resolved {
  const from = normalize(fromPath);
  let target: string | null = null;
  if (spec.startsWith("@/")) target = posix.normalize(`src/${spec.slice(2)}`);
  else if (spec.startsWith("./") || spec.startsWith("../") || spec === "." || spec === "..") {
    target = posix.normalize(posix.join(posix.dirname(from), spec));
  }
  if (target === null) return { type: "package", name: spec };

  if (target.startsWith("../") || target === ".." || target.startsWith("/")) return { type: "unresolved" };
  for (const suffix of SOURCE_SUFFIXES) {
    const candidate = `${target}${suffix}`;
    if (known.has(candidate)) return { type: "file", path: candidate };
  }
  if (ASSET_EXT.test(target)) return { type: "asset" };
  return { type: "unresolved" };
}

function matchesPattern(spec: string, patterns: readonly string[]): boolean {
  for (const p of patterns) {
    if (p === spec) return true;
    if (p === "node:*") {
      if (spec.startsWith("node:")) return true;
    } else if (p.endsWith("/*") && spec.startsWith(p.slice(0, -1))) return true;
  }
  return false;
}

export const isServerPackage = (spec: string, policy: Policy): boolean => matchesPattern(spec, policy.serverPackages);

export const isAllowedPackage = (spec: string, policy: Policy): boolean => matchesPattern(spec, policy.allowedPackages);

export function moduleOfFile(path: string): string | null {
  const m = /^src\/modules\/([^/]+)\//.exec(normalize(path));
  return m ? (m[1] ?? null) : null;
}

// ───────────────────────── گراف و بررسی ─────────────────────────

export type ClientGraph = Readonly<{
  entries: readonly string[];
  /** فایل‌های دسترس‌پذیر از هر ورودی (شاملِ خودِ ورودی)، مرتب. */
  reached: ReadonlyMap<string, readonly string[]>;
  leaks: readonly Leak[];
}>;

export function analyzeClientGraph(files: readonly SourceFile[], policy: Policy): ClientGraph {
  const byPath = new Map<string, string>();
  for (const f of files) byPath.set(normalize(f.path), f.content);
  const known: ReadonlySet<string> = new Set(byPath.keys());

  const entries = [...byPath.entries()]
    .filter(([p, c]) => /\.(?:tsx?|jsx?|mjs)$/.test(p) && isClientEntry(p, c))
    .map(([p]) => p)
    .sort();

  const reached = new Map<string, readonly string[]>();
  const leaks: Leak[] = [];

  for (const entry of entries) {
    const parent = new Map<string, string | null>([[entry, null]]);
    const queue: string[] = [entry];
    const chainTo = (file: string): string[] => {
      const out: string[] = [];
      for (let cur: string | null | undefined = file; cur; cur = parent.get(cur)) out.unshift(cur);
      return out;
    };
    const seenLeak = new Set<string>();
    const report = (rule: RuleCode, file: string, spec: string): void => {
      const k = `${rule}\u0000${file}\u0000${spec}`;
      if (seenLeak.has(k)) return;
      seenLeak.add(k);
      leaks.push({ entry, rule, file, spec, chain: chainTo(file) });
    };

    for (let i = 0; i < queue.length; i++) {
      const file = queue[i] as string;
      if (policy.serverPaths.some((p) => file.startsWith(p))) report("server-import", file, file);
      const owner = moduleOfFile(file);
      if (owner !== null && policy.impureModules.has(owner)) report("impure-module", file, owner);

      for (const ref of analyze(file, byPath.get(file) as string).imports) {
        if (ref.spec === null) {
          if (ref.kind === "dynamic" || ref.kind === "require") report("dynamic-import", file, ref.kind);
          else report("unresolved-import", file, "<non-literal>");
          continue;
        }
        const r = resolveImport(file, ref.spec, known);
        if (r.type === "asset") continue;
        if (r.type === "unresolved") {
          report("unresolved-import", file, ref.spec);
        } else if (r.type === "package") {
          if (isServerPackage(r.name, policy)) report("server-import", file, r.name);
          else if (!isAllowedPackage(r.name, policy)) report("unlisted-package", file, r.name);
        } else if (!parent.has(r.path)) {
          parent.set(r.path, file);
          queue.push(r.path);
        }
      }
    }
    reached.set(entry, [...queue].sort());
  }

  const keyOf = (l: Leak): string => `${l.entry}\u0000${l.rule}\u0000${l.file}\u0000${l.spec}`;
  leaks.sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0));
  return { entries, reached, leaks };
}

export function checkClientBundle(files: readonly SourceFile[], policy: Policy): Leak[] {
  return [...analyzeClientGraph(files, policy).leaks];
}

/** پیامِ قابل‌خواندن برای شکستِ آزمون؛ زنجیره را نشان می‌دهد تا علت دیده شود. */
export function describeLeak(l: Leak): string {
  return `[${l.rule}] ${l.spec} ← ${l.chain.join(" → ")}`;
}
