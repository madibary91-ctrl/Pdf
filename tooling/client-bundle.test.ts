import { builtinModules } from "node:module";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_ALLOWED_PACKAGES,
  analyzeClientGraph,
  checkClientBundle,
  describeLeak,
  isAllowedPackage,
  isClientEntry,
  isServerPackage,
  listImports,
  moduleOfFile,
  policyFromRegistry,
  resolveImport,
  type Policy,
  type SourceFile,
} from "./client-bundle";
import type { ModuleInfo } from "../src/modules/registry";

const mod = (name: string, pure: boolean): ModuleInfo => ({
  name,
  layer: 1,
  step: 2,
  title: "t",
  purpose: "p",
  dependsOn: [],
  pure,
  humanReview: false,
  status: "done",
});

const POLICY: Policy = policyFromRegistry([mod("pure-a", true), mod("io-b", false), mod("io-c", false)]);
const f = (path: string, content: string): SourceFile => ({ path, content });
const CLIENT = '"use client";\n';
const rules = (files: SourceFile[], policy: Policy = POLICY) => checkClientBundle(files, policy).map((l) => `${l.rule}:${l.file}:${l.spec}`);

describe("client-bundle: listImports (تحلیلِ درختِ نحوی)", () => {
  const cases: ReadonlyArray<readonly [string, string, ReadonlyArray<readonly [string | null, string]>]> = [
    ["static default", `import a from "x";`, [["x", "static"]]],
    ["static named", `import { a, b } from "x";`, [["x", "static"]]],
    ["namespace", `import * as a from "x";`, [["x", "static"]]],
    ["side-effect", `import "x";`, [["x", "side-effect"]]],
    ["multi-line", `import {\n  a,\n  b,\n} from\n  "x";`, [["x", "static"]]],
    ["reexport named", `export { a } from "x";`, [["x", "reexport"]]],
    ["reexport star", `export * from "x";`, [["x", "reexport"]]],
    ["reexport star as", `export * as ns from "x";`, [["x", "reexport"]]],
    ["export without from", `const a = 1; export { a };`, []],
    ["dynamic literal", `const m = import("x");`, [["x", "dynamic"]]],
    ["dynamic template w/o substitution", "const m = import(`x`);", [["x", "dynamic"]]],
    ["dynamic expression", `const m = import(name);`, [[null, "dynamic"]]],
    ["dynamic template with substitution", "const m = import(`x/${a}`);", [[null, "dynamic"]]],
    ["dynamic inside function", `async function g() { return (await import("x")).y; }`, [["x", "dynamic"]]],
    ["require literal", `const a = require("x");`, [["x", "require"]]],
    ["require expression", `const a = require(n);`, [[null, "require"]]],
    ["import equals require", `import a = require("x");`, [["x", "require"]]],
    ["type-only default", `import type A from "x";`, []],
    ["type-only named", `import type { A } from "x";`, []],
    ["type-only namespace", `import type * as A from "x";`, []],
    ["export type from", `export type { A } from "x";`, []],
    ["export type star", `export type * from "x";`, []],
    ["inline type is kept (conservative)", `import { type A } from "x";`, [["x", "static"]]],
    ["inline type + value", `import { type A, b } from "x";`, [["x", "static"]]],
    ["comment line", `// import a from "x";\nconst a = 1;`, []],
    ["comment block", `/* import a from "x"; */ const a = 1;`, []],
    ["string content", `const s = 'import a from "x"';`, []],
    ["template content", "const s = `import a from \"x\"`;", []],
    ["two imports order", `import a from "x";\nimport b from "y";`, [["x", "static"], ["y", "static"]]],
    ["nested call", `foo(import("x"), require("y"));`, [["x", "dynamic"], ["y", "require"]]],
    ["method named require ignored", `obj.require("x");`, []],
    ["type import() type node ignored", `type T = import("x").A;`, []],
  ];
  it.each(cases)("%s", (_name, src, expected) => {
    expect(listImports("a.ts", src).map((i) => [i.spec, i.kind])).toEqual(expected);
  });

  it("tsx/JSX هم تحلیل می‌شود", () => {
    expect(listImports("a.tsx", `import a from "x";\nexport const C = () => <div>{import("y") && null}</div>;`).map((i) => i.spec)).toEqual(["x", "y"]);
  });
  it("فایلِ نحوی‌خراب نمی‌ترکد و importهای سالم را می‌دهد", () => {
    expect(() => listImports("a.ts", `import a from "x";\nconst = = ;`)).not.toThrow();
    expect(listImports("a.ts", `import a from "x";\nconst = = ;`).map((i) => i.spec)).toEqual(["x"]);
  });
  it("خروجی نسخهٔ مستقل است (دست‌کاریِ نتیجه کشِ داخلی را خراب نمی‌کند)", () => {
    const a = listImports("c.ts", `import a from "x";`);
    a.pop();
    expect(listImports("c.ts", `import a from "x";`)).toHaveLength(1);
  });
});

describe("client-bundle: isClientEntry (دستورِ پیشگفتار)", () => {
  const yes: ReadonlyArray<readonly [string, string]> = [
    ["double quotes", `"use client";\nimport a from "x";`],
    ["single quotes", `'use client';\nimport a from "x";`],
    ["no semicolon", `"use client"\nimport a from "x";`],
    ["after line comment", `// header\n"use client";`],
    ["after block comment", `/** doc */\n"use client";`],
    ["after another directive", `"use strict";\n"use client";`],
    ["only the directive", `"use client";`],
    ["CRLF", `"use client";\r\nimport a from "x";\r\n`],
  ];
  const no: ReadonlyArray<readonly [string, string]> = [
    ["after an import", `import a from "x";\n"use client";`],
    ["after code", `const a = 1;\n"use client";`],
    ["other directive only", `"use server";`],
    ["extra space inside", `"use client ";`],
    ["case differs", `"Use Client";`],
    ["inside a function", `function f() { "use client"; }`],
    ["as part of expression", `"use client" + a;`],
    ["in a comment", `// "use client"\nconst a = 1;`],
    ["in a template", "const s = `\"use client\"`;"],
    ["empty file", ``],
  ];
  it.each(yes)("%s ⇒ true", (_n, src) => expect(isClientEntry("a.tsx", src)).toBe(true));
  it.each(no)("%s ⇒ false", (_n, src) => expect(isClientEntry("a.tsx", src)).toBe(false));
});

describe("client-bundle: resolveImport", () => {
  const known = new Set([
    "src/app/a/page.tsx",
    "src/app/a/util.ts",
    "src/app/a/comp.tsx",
    "src/app/b.ts",
    "src/app/b/index.ts",
    "src/modules/pure-a/index.ts",
    "src/modules/pure-a/inner.ts",
    "src/modules/pure-a/sub/index.tsx",
    "src/db/index.ts",
  ]);
  const cases: ReadonlyArray<readonly [string, string, string, unknown]> = [
    ["alias module index", "src/app/a/page.tsx", "@/modules/pure-a", { type: "file", path: "src/modules/pure-a/index.ts" }],
    ["alias deep", "src/app/a/page.tsx", "@/modules/pure-a/inner", { type: "file", path: "src/modules/pure-a/inner.ts" }],
    ["alias dir index tsx", "src/app/a/page.tsx", "@/modules/pure-a/sub", { type: "file", path: "src/modules/pure-a/sub/index.tsx" }],
    ["alias db", "src/app/a/page.tsx", "@/db", { type: "file", path: "src/db/index.ts" }],
    ["relative same dir", "src/app/a/page.tsx", "./util", { type: "file", path: "src/app/a/util.ts" }],
    ["relative tsx", "src/app/a/page.tsx", "./comp", { type: "file", path: "src/app/a/comp.tsx" }],
    ["relative parent", "src/app/a/page.tsx", "../b", { type: "file", path: "src/app/b.ts" }],
    ["file wins over directory index", "src/app/a/page.tsx", "../b", { type: "file", path: "src/app/b.ts" }],
    ["explicit index", "src/app/a/page.tsx", "../b/index", { type: "file", path: "src/app/b/index.ts" }],
    ["backslash importer", "src\\app\\a\\page.tsx", "./util", { type: "file", path: "src/app/a/util.ts" }],
    ["missing relative", "src/app/a/page.tsx", "./nope", { type: "unresolved" }],
    ["missing alias", "src/app/a/page.tsx", "@/modules/ghost", { type: "unresolved" }],
    ["escapes root", "src/app/a/page.tsx", "../../../../x", { type: "unresolved" }],
    ["escapes root exactly", "src/page.tsx", "../../x", { type: "unresolved" }],
    ["css asset", "src/app/a/page.tsx", "./x.css", { type: "asset" }],
    ["svg asset", "src/app/a/page.tsx", "../icon.svg", { type: "asset" }],
    ["json asset", "src/app/a/page.tsx", "./d.json", { type: "asset" }],
    ["bare package", "src/app/a/page.tsx", "react", { type: "package", name: "react" }],
    ["scoped package", "src/app/a/page.tsx", "@scope/pkg", { type: "package", name: "@scope/pkg" }],
    ["subpath package", "src/app/a/page.tsx", "next/link", { type: "package", name: "next/link" }],
    ["node: prefix", "src/app/a/page.tsx", "node:fs", { type: "package", name: "node:fs" }],
    ["js extension is not guessed", "src/app/a/page.tsx", "./util.js", { type: "unresolved" }],
  ];
  it.each(cases)("%s", (_n, from, spec, expected) => {
    expect(resolveImport(from, spec, known)).toEqual(expected);
  });
});

describe("client-bundle: بسته‌های سمتِ سرور", () => {
  const bases = builtinModules.filter((m) => !m.startsWith("_") && !m.includes("/"));
  it("فهرستِ builtinهای این Node غیرِ‌تهی است (آزمون تهی نمی‌شود)", () => {
    expect(bases.length).toBeGreaterThan(30);
    expect(bases).toContain("fs");
    expect(bases).toContain("crypto");
  });
  it.each(bases)("builtin «%s» به سه شکل سمتِ سرور است", (b) => {
    expect(isServerPackage(b, POLICY)).toBe(true);
    expect(isServerPackage(`node:${b}`, POLICY)).toBe(true);
    expect(isServerPackage(`${b}/sub`, POLICY)).toBe(true);
  });
  it.each(["pg", "pg/lib/x", "drizzle-orm", "drizzle-orm/pg-core", "drizzle-kit", "dotenv", "dotenv/config", "server-only", "next/headers", "next/server", "next/cache", "next/after", "node:test", "node:anything"])(
    "«%s» سمتِ سرور است",
    (s) => expect(isServerPackage(s, POLICY)).toBe(true),
  );
  it.each(["react", "react-dom/client", "next/link", "next/navigation", "pgx", "drizzle", "next", "@scope/pg", "reactive", "nodes:fs", "fsx"])("«%s» سمتِ سرور نیست", (s) =>
    expect(isServerPackage(s, POLICY)).toBe(false),
  );
  it.each(DEFAULT_ALLOWED_PACKAGES)("«%s» مجاز است و سمتِ سرور نیست", (s) => {
    expect(isAllowedPackage(s, POLICY)).toBe(true);
    expect(isServerPackage(s, POLICY)).toBe(false);
  });
  it.each(["react-dom/server", "react-native", "next", "next/image", "lodash", "react/jsx", "reactx"])("«%s» در فهرستِ سفید نیست", (s) =>
    expect(isAllowedPackage(s, POLICY)).toBe(false),
  );
  it("فهرستِ سفید و سیاه هم‌پوشانی ندارند (سیاه غلبه دارد، ولی نباید لازم شود)", () => {
    for (const a of DEFAULT_ALLOWED_PACKAGES) expect(isServerPackage(a, POLICY)).toBe(false);
  });
  it("الگوی `x/*` خودِ `x` را نمی‌گیرد و `node:*` فقط پیشوندِ node: را", () => {
    const p: Policy = { ...POLICY, serverPackages: ["x/*", "node:*"], allowedPackages: [] };
    expect(isServerPackage("x", p)).toBe(false);
    expect(isServerPackage("x/y", p)).toBe(true);
    expect(isServerPackage("xy", p)).toBe(false);
    expect(isServerPackage("node:fs", p)).toBe(true);
    expect(isServerPackage("node", p)).toBe(false);
  });
});

describe("client-bundle: moduleOfFile و policyFromRegistry", () => {
  it.each([
    ["src/modules/a/index.ts", "a"],
    ["src/modules/a/x/y.ts", "a"],
    ["src\\modules\\a\\index.ts", "a"],
    ["src/app/x.ts", null],
    ["src/modules/index.ts", null],
    ["tooling/modules/a/x.ts", null],
  ])("%s ⇒ %s", (p, o) => expect(moduleOfFile(p)).toBe(o));

  it("فقط ماژول‌های pure:false ناپاک‌اند", () => {
    expect([...POLICY.impureModules].sort()).toEqual(["io-b", "io-c"]);
  });
  it("registryِ تهی ⇒ هیچ ماژولِ ناپاک", () => {
    expect(policyFromRegistry([]).impureModules.size).toBe(0);
  });
});

describe("client-bundle: analyzeClientGraph — سناریوهای ساختگی", () => {
  it("بدونِ ورودیِ کلاینت ⇒ هیچ تخلفی و هیچ ورودی", () => {
    const g = analyzeClientGraph([f("src/app/page.tsx", `import "node:fs";`)], POLICY);
    expect(g.entries).toEqual([]);
    expect(g.leaks).toEqual([]);
  });
  it("کلاینتِ پاک ⇒ بدونِ تخلف و `reached` شاملِ خودش و وابستگی‌هاست", () => {
    const g = analyzeClientGraph(
      [f("src/app/w.tsx", `${CLIENT}import { x } from "./u";\nimport "react";`), f("src/app/u.ts", `export const x = 1;`)],
      POLICY,
    );
    expect(g.leaks).toEqual([]);
    expect(g.reached.get("src/app/w.tsx")).toEqual(["src/app/u.ts", "src/app/w.tsx"]);
  });
  it("نشتِ مستقیم", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}import fs from "node:fs";`)])).toEqual(["server-import:src/app/w.tsx:node:fs"]);
  });
  it("نشتِ گذرا با زنجیرهٔ کامل", () => {
    const leaks = checkClientBundle(
      [
        f("src/app/w.tsx", `${CLIENT}import { x } from "./a";`),
        f("src/app/a.ts", `import { y } from "@/modules/pure-a";\nexport const x = y;`),
        f("src/modules/pure-a/index.ts", `import { createHash } from "node:crypto";\nexport const y = createHash;`),
      ],
      POLICY,
    );
    expect(leaks).toHaveLength(1);
    expect(leaks[0]).toMatchObject({ entry: "src/app/w.tsx", rule: "server-import", file: "src/modules/pure-a/index.ts", spec: "node:crypto" });
    expect(leaks[0]?.chain).toEqual(["src/app/w.tsx", "src/app/a.ts", "src/modules/pure-a/index.ts"]);
    expect(describeLeak(leaks[0]!)).toBe("[server-import] node:crypto ← src/app/w.tsx → src/app/a.ts → src/modules/pure-a/index.ts");
  });
  it("کوتاه‌ترین زنجیره گزارش می‌شود", () => {
    const leaks = checkClientBundle(
      [
        f("src/app/w.tsx", `${CLIENT}import "./long1";\nimport "./leaf";`),
        f("src/app/long1.ts", `import "./long2";`),
        f("src/app/long2.ts", `import "./leaf";`),
        f("src/app/leaf.ts", `import "pg";`),
      ],
      POLICY,
    );
    expect(leaks[0]?.chain).toEqual(["src/app/w.tsx", "src/app/leaf.ts"]);
  });
  it("چرخهٔ importی تمام می‌شود و تخلف را می‌بیند", () => {
    const files = [
      f("src/app/w.tsx", `${CLIENT}import "./a";`),
      f("src/app/a.ts", `import "./b";`),
      f("src/app/b.ts", `import "./a";\nimport "pg";`),
    ];
    expect(rules(files)).toEqual(["server-import:src/app/b.ts:pg"]);
  });
  it("خودارجاعی و چرخهٔ روی خودِ ورودی", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}import "./w";`)])).toEqual([]);
  });
  it("فایلِ غیرکلاینتِ نرسیده، هرچه import کند، تخلف نیست", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}import "react";`), f("src/app/server.ts", `import "pg";`)])).toEqual([]);
  });
  it("هر ورودی جدا گزارش می‌شود", () => {
    const files = [
      f("src/app/a.tsx", `${CLIENT}import "./shared";`),
      f("src/app/b.tsx", `${CLIENT}import "./shared";`),
      f("src/app/shared.ts", `import "node:fs";`),
    ];
    const leaks = checkClientBundle(files, POLICY);
    expect(leaks.map((l) => l.entry)).toEqual(["src/app/a.tsx", "src/app/b.tsx"]);
  });
  it("یک importِ تکراری یک‌بار گزارش می‌شود", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}import "pg";\nimport p from "pg";\nconst q = require("pg");`)])).toEqual(["server-import:src/app/w.tsx:pg"]);
  });
  it("مسیرِ سمتِ سرور: src/db", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}import { db } from "@/db";`), f("src/db/index.ts", `export const db = 1;`)])).toEqual(["server-import:src/db/index.ts:src/db/index.ts"]);
  });
  it("مسیرِ سمتِ سرور: src/app/api و instrumentation", () => {
    const files = [
      f("src/app/w.tsx", `${CLIENT}import "./api/x/route";\nimport "../instrumentation";`),
      f("src/app/api/x/route.ts", `export const GET = 1;`),
      f("src/instrumentation.ts", `export const register = 1;`),
    ];
    expect(rules(files)).toEqual(["server-import:src/app/api/x/route.ts:src/app/api/x/route.ts", "server-import:src/instrumentation.ts:src/instrumentation.ts"]);
  });
  it("ماژولِ ناپاک (pure:false) تخلف است حتی اگر خودش پاک به‌نظر برسد", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}import "@/modules/io-b";`), f("src/modules/io-b/index.ts", `export const a = 1;`)])).toEqual(["impure-module:src/modules/io-b/index.ts:io-b"]);
  });
  it("ماژولِ پاکِ دارای importِ سرور ⇒ server-import", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}import "@/modules/pure-a";`), f("src/modules/pure-a/index.ts", `import "node:crypto";`)])).toEqual(["server-import:src/modules/pure-a/index.ts:node:crypto"]);
  });
  it("ماژولِ پاکِ پاک ⇒ بدون تخلف", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}import "@/modules/pure-a";`), f("src/modules/pure-a/index.ts", `export const a = 1;`)])).toEqual([]);
  });
  it("پکیجِ خارج از فهرستِ سفید", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}import _ from "lodash";`)])).toEqual(["unlisted-package:src/app/w.tsx:lodash"]);
  });
  it("react و next/link مجازند", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}import { useState } from "react";\nimport Link from "next/link";\nimport { usePathname } from "next/navigation";`)])).toEqual([]);
  });
  it("پکیجِ سمتِ سرور بر «خارج از فهرستِ سفید» غلبه دارد (یک تخلفِ دقیق، نه دو تا)", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}import "next/headers";`)])).toEqual(["server-import:src/app/w.tsx:next/headers"]);
  });
  it("importِ نسبیِ ناموجود شکست‌بسته است", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}import "./ghost";`)])).toEqual(["unresolved-import:src/app/w.tsx:./ghost"]);
  });
  it("aliasِ ناموجود شکست‌بسته است", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}import "@/nope/x";`)])).toEqual(["unresolved-import:src/app/w.tsx:@/nope/x"]);
  });
  it("import(expr) و require(expr) شکست‌بسته‌اند", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}const a = import(n);\nconst b = require(m);`)])).toEqual(["dynamic-import:src/app/w.tsx:dynamic", "dynamic-import:src/app/w.tsx:require"]);
  });
  it("importِ پویای ثابت دنبال می‌شود (به chunk می‌رود)", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}const a = import("./lazy");`), f("src/app/lazy.ts", `import "pg";`)])).toEqual(["server-import:src/app/lazy.ts:pg"]);
  });
  it("re-export دنبال می‌شود", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}export * from "./r";`), f("src/app/r.ts", `export { x } from "./s";`), f("src/app/s.ts", `import "node:os";`)])).toEqual(["server-import:src/app/s.ts:node:os"]);
  });
  it("import type نشت نیست، حتی از پکیجِ سرور", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}import type { Pool } from "pg";\nexport type { X } from "node:fs";`)])).toEqual([]);
  });
  it("import type از فایلِ سرور وارد گراف نمی‌شود", () => {
    const g = analyzeClientGraph([f("src/app/w.tsx", `${CLIENT}import type { A } from "@/db";`), f("src/db/index.ts", `import "pg";`)], POLICY);
    expect(g.leaks).toEqual([]);
    expect(g.reached.get("src/app/w.tsx")).toEqual(["src/app/w.tsx"]);
  });
  it("import { type A } محافظه‌کارانه مقدار است", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}import { type Pool } from "pg";`)])).toEqual(["server-import:src/app/w.tsx:pg"]);
  });
  it("دارایی‌ها (css/svg) نادیده‌اند", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}import "./w.css";\nimport i from "./i.svg";`)])).toEqual([]);
  });
  it("کامنتِ حاویِ import تخلف نمی‌سازد", () => {
    expect(rules([f("src/app/w.tsx", `${CLIENT}// import "pg";\n/* require("node:fs") */\nconst s = 'import "pg"';`)])).toEqual([]);
  });
  it("مسیرِ ویندوزی (بک‌اسلش) یکسان‌سازی می‌شود", () => {
    expect(rules([f("src\\app\\w.tsx", `${CLIENT}import "./u";`), f("src\\app\\u.ts", `import "pg";`)])).toEqual(["server-import:src/app/u.ts:pg"]);
  });
  it("خروجی تعیینی است (ترتیبِ ورودیِ فایل‌ها اثری ندارد)", () => {
    const files = [
      f("src/app/b.tsx", `${CLIENT}import "pg";\nimport "node:fs";`),
      f("src/app/a.tsx", `${CLIENT}import "lodash";`),
      f("src/app/c.ts", `export const x = 1;`),
    ];
    const one = checkClientBundle(files, POLICY);
    const two = checkClientBundle([...files].reverse(), POLICY);
    expect(two).toEqual(one);
    expect(one.map((l) => l.entry)).toEqual(["src/app/a.tsx", "src/app/b.tsx", "src/app/b.tsx"]);
  });
  it("ورودی را تغییر نمی‌دهد", () => {
    const files = Object.freeze([Object.freeze(f("src/app/w.tsx", `${CLIENT}import "pg";`))]);
    expect(() => checkClientBundle(files, POLICY)).not.toThrow();
  });
  it("ورودیِ .ts (نه فقط .tsx) هم ورودیِ کلاینت است", () => {
    expect(rules([f("src/app/hook.ts", `${CLIENT}import "pg";`)])).toEqual(["server-import:src/app/hook.ts:pg"]);
  });
});
