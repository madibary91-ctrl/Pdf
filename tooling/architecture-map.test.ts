/**
 * آزمون‌های خالصِ نگهبانِ تطبیقِ `ARCHITECTURE.md` (ADR-0102). سند و واقعیتِ ساختگی و کوچک؛ هر قاعده با یک «جهش» ثابت می‌شود که
 * واقعاً می‌گیرد (جهشِ بی‌اثر خودش شکست است: `mutate` اگر چیزی عوض نکند می‌پرتابد، تا آزمونِ تهی نداشته باشیم).
 * آزمونِ زنده روی مخزن: `architecture-map.repo.test.ts`.
 */
import { describe, expect, it } from "vitest";
import type { ModuleInfo } from "../src/modules/registry";
import {
  checkArchitectureMap,
  normalizeDigits,
  parseMermaid,
  stripComments,
  toInt,
  type ArchitectureFacts,
  type Finding,
  type Rule,
} from "./architecture-map";

const mod = (name: string, layer: number, pure: boolean, humanReview: boolean, dependsOn: string[] = []): ModuleInfo => ({
  name,
  layer,
  step: 2,
  title: name,
  purpose: name,
  dependsOn,
  pure,
  humanReview,
  status: "planned",
});

const FACTS: ArchitectureFacts = {
  modules: [mod("alpha", 0, true, false), mod("beta", 1, false, true, ["alpha"]), mod("gamma", 2, true, true, ["beta", "alpha"]), mod("delta", 3, false, false)],
  moduleDirs: ["alpha", "beta", "gamma"],
  moduleImports: { alpha: [], beta: ["alpha"], gamma: ["beta", "alpha"] },
  externalImporters: { alpha: ["src/app/page.tsx"] },
  indexSources: {
    alpha: "export { makeA } from './a';\n",
    beta: "export { makeB } from './b';\n",
    gamma: "export { makeC } from './c';\n",
  },
  adrs: [
    { number: 1, status: "proposed" },
    { number: 2, status: "accepted" },
    { number: 3, status: "none" },
  ],
  handoffCount: 2,
  taskCount: 2,
  testFileCount: 5,
  floor: 1234,
};

const FENCE = "```";

const DOC = `# T

## ۰. خلاصهٔ یک‌دقیقه‌ای

- **امروز چیست:** کتابخانه (۳ ماژول، ۳ ADR، دروازهٔ CI با کفِ ۱٬۲۳۴ آزمونِ سبز روی ۵ فایل) + رابط.

| شمارنده | مقدار | منبع |
|---|---|---|
| ماژول در \`src/modules/\` | **۳** (۲ خالص، ۱ دارای I/O؛ ۲ با \`humanReview\`) | x |
| ردیف در registry | ۴ (۳ ساخته‌شده + ۱ برنامه‌ریزی‌شدهٔ نساخته) | x |
| ADR | ۳ (۰۰۰۱–۰۰۰۳؛ ۰۰۰۳ همین سند): ۱ «پیشنهادی»، ۱ «پذیرفته‌شده»، ۱ بدون خطِ وضعیت | x |
| یادداشتِ تحویل / task | ۲ / ۲ (+ \`_TEMPLATE.md\`) | x |
| دروازهٔ آزمون | کفِ \`MIN_PASSED_TESTS = 1234\`، صفر ردشده | x |

## ۱. مسیر

## ۳. نقشهٔ ماژول‌ها

${FENCE}text
src/modules/  (3 ماژول)
├─ [A] پایه — خالص  — 2 ماژول
│   ├─ alpha   L0  pure    توضیح
│   └─ beta    L1  I/O  ⚠  توضیح
├─ [B] دامنه — 1 ماژول
│   └─ gamma   L2  pure ⚠  توضیح
${FENCE}

## ۴. نمودار

### ۴.۱ کلان

${FENCE}mermaid
flowchart BT
  A["A · پایه"]
  B["B · دامنه"]
  B -->|2| A
${FENCE}

### ۴.۲ درون

${FENCE}mermaid
flowchart BT
  alpha["alpha"]
  beta["beta"]
  beta --> alpha
${FENCE}

### ۴.۳ جدول

#### A. پایه

| ماژول | لایه | وابسته به (registry) | مصرف‌کنندگان | export کلیدی |
|---|:-:|---|---|---|
| \`alpha\` | 0 | — | \`beta\`، \`gamma\` | \`makeA\` (1 export) |
| \`beta\` | 1 | \`alpha\` | \`gamma\` | \`makeB\` (1 export) |

#### B. دامنه

| ماژول | لایه | وابسته به (registry) | مصرف‌کنندگان | export کلیدی |
|---|:-:|---|---|---|
| \`gamma\` | 2 | \`alpha\`، \`beta\` | — | \`makeC\` (1 export) |

### ۴.۴ یافته‌ها

- **پرمصرف‌ترین ماژول‌ها (fan-in):** \`alpha\` ۲، \`beta\` ۱ — تغییرِ رابط پرهزینه است.

## ۵. زمان‌اجرا

${FENCE}text
src/app/page.tsx ← alpha
${FENCE}

**وصل نیست (و آزمون‌های «وصل‌نشدن» قفل کرده‌اند):** \`beta\`، \`gam*\`

## ۶. الگوها

## ۸. خلاصهٔ ADRها (یک خط؛ ۳ مورد)

### گروه ۱

| ADR | تصمیمِ اصلی |
|---|---|
| 0001 | الف. |
| 0002 | ب. |
| 0003 | ج. |

## ۹. وضعیت
`;

const rules = (fs: readonly Finding[]): Rule[] => [...new Set(fs.map((f) => f.rule))].sort();

/** جایگزینیِ یک‌باره؛ اگر چیزی عوض نشود می‌پرتابد (جهشِ بی‌اثر = آزمونِ تهی). */
function mutate(doc: string, from: string, to: string): string {
  if (!doc.includes(from)) throw new Error(`جهش اعمال نشد؛ «${from}» در سندِ نمونه نیست`);
  return doc.replace(from, to);
}

const withFacts = (over: Partial<ArchitectureFacts>): ArchitectureFacts => ({ ...FACTS, ...over });

describe("tooling: نگهبانِ ARCHITECTURE.md — ابزارهای متنی", () => {
  it("ارقامِ فارسی/عربی و جداکنندهٔ هزارگان", () => {
    expect(normalizeDigits("۱۱٬۵۹۲ ٠١٢")).toBe("11٬592 012");
    expect(toInt("۱۱٬۵۹۲")).toBe(11592);
    expect(toInt("11592")).toBe(11592);
    expect(toInt("11,592")).toBe(11592);
    expect(toInt("۰۱۰۱")).toBe(101);
    expect(toInt("abc")).toBeNull();
    expect(toInt("")).toBeNull();
    expect(toInt(undefined)).toBeNull();
    expect(toInt("12x")).toBeNull();
  });

  it("stripComments: نامِ داخلِ توضیح حذف می‌شود ولی URL و کد نمی‌ماند/نمی‌شکند", () => {
    expect(stripComments("// export foo\nexport { bar };")).not.toContain("foo");
    expect(stripComments("/* export foo */ export { bar };")).not.toContain("foo");
    expect(stripComments("export { bar };")).toContain("bar");
    expect(stripComments("const u = 'http://x.y'; export { baz };")).toContain("baz");
  });

  it("parseMermaid: حصارِ بسته‌نشده دیده می‌شود و گرهٔ نامفهوم badLines است", () => {
    const open = parseMermaid(["```mermaid", "flowchart BT", '  a["a"]']);
    expect(open.fenceBalanced).toBe(false);
    const ok = parseMermaid(["```mermaid", "flowchart BT", '  a["a"]', "  a ---> b", "```"]);
    expect(ok.fenceBalanced).toBe(true);
    expect(ok.blocks[0]?.badLines).toEqual(["a ---> b"]);
    expect(ok.blocks[0]?.nodes.get("a")).toBe("a");
  });
});

describe("tooling: نگهبانِ ARCHITECTURE.md — سندِ سالم", () => {
  it("سندِ نمونه با واقعیتِ نمونه هیچ یافته‌ای ندارد", () => {
    expect(checkArchitectureMap(DOC, FACTS)).toEqual([]);
  });

  it("یالِ نقطه‌چین = پیوندِ ساختاریِ بدونِ import؛ مجاز است به‌شرطی که import واقعی نباشد", () => {
    expect(checkArchitectureMap(mutate(DOC, "  beta --> alpha", "  beta --> alpha\n  alpha -.-> beta"), FACTS)).toEqual([]);
  });

  it("یالِ نقطه‌چینی که در واقع importِ واقعی است باید پیوسته شود (برچسبِ دروغ)", () => {
    const r = checkArchitectureMap(mutate(DOC, "beta --> alpha", "beta -.-> alpha"), FACTS);
    expect(r.some((f) => f.rule === "mermaid-family" && f.detail.includes("نقطه‌چین"))).toBe(true);
  });

  it("یالِ تکراری با دو سبکِ مختلف", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "beta --> alpha", "beta --> alpha\n  beta -.-> alpha"), FACTS))).toContain("mermaid-family");
  });

  it("یک خانواده می‌تواند نمودارِ درون‌خانواده نداشته باشد (B)، ولی نمودارِ کلان باید باشد", () => {
    expect(rules(checkArchitectureMap(DOC, FACTS))).toEqual([]);
  });
});

describe("tooling: نگهبانِ ARCHITECTURE.md — درختِ ماژول‌ها (بخش ۳)", () => {
  it("ماژولِ جاافتاده از درخت", () => {
    const r = checkArchitectureMap(mutate(DOC, "│   └─ gamma   L2  pure ⚠  توضیح\n", ""), FACTS);
    expect(rules(r)).toContain("tree-module");
    expect(rules(r)).toContain("tree-count");
  });

  it("ماژولِ تکراری در درخت", () => {
    const r = checkArchitectureMap(mutate(DOC, "│   └─ beta    L1  I/O  ⚠  توضیح", "│   ├─ beta    L1  I/O  ⚠  توضیح\n│   └─ beta    L1  I/O  ⚠  توضیح"), FACTS);
    expect(r.some((f) => f.rule === "tree-module" && f.detail.includes("2 بار"))).toBe(true);
  });

  it("ماژولِ ساختگی بی‌پوشه", () => {
    const r = checkArchitectureMap(mutate(DOC, "│   └─ gamma   L2  pure ⚠  توضیح", "│   ├─ gamma   L2  pure ⚠  توضیح\n│   └─ ghost   L2  pure    توضیح"), FACTS);
    expect(r.some((f) => f.rule === "tree-module" && f.detail.includes("ghost"))).toBe(true);
  });

  it("لایه، pure و ⚠ باید برابرِ registry باشند", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "beta    L1", "beta    L2"), FACTS))).toContain("tree-attrs");
    expect(rules(checkArchitectureMap(mutate(DOC, "alpha   L0  pure ", "alpha   L0  I/O  "), FACTS))).toContain("tree-attrs");
    expect(rules(checkArchitectureMap(mutate(DOC, "I/O  ⚠  توضیح", "I/O     توضیح"), FACTS))).toContain("tree-attrs");
    expect(rules(checkArchitectureMap(mutate(DOC, "pure    توضیح", "pure ⚠  توضیح"), FACTS))).toContain("tree-attrs");
  });

  it("شمارِ سرتیتر (کل و خانواده) باید درست باشد", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "(3 ماژول)", "(4 ماژول)"), FACTS))).toContain("tree-count");
    expect(rules(checkArchitectureMap(mutate(DOC, "خالص  — 2 ماژول", "خالص  — 3 ماژول"), FACTS))).toContain("tree-count");
  });

  it("سطرِ ناشناخته در درخت یافته است، نادیده گرفته نمی‌شود (شکست‌بسته)", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "│   └─ gamma   L2  pure ⚠  توضیح", "│   └─ gamma   L2  pure ⚠  توضیح\n│   └─ !!! خراب"), FACTS))).toContain("tree-line");
    expect(rules(checkArchitectureMap(mutate(DOC, "L2  pure ⚠", "LL  pure ⚠"), FACTS))).toContain("tree-line");
  });

  it("نبودنِ کلِ بلوکِ درخت", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "src/modules/  (3 ماژول)", "src/modules"), FACTS))).toContain("tree-block");
  });

  it("پوشه‌ای که ردیفِ registry ندارد", () => {
    expect(rules(checkArchitectureMap(DOC, withFacts({ modules: FACTS.modules.filter((m) => m.name !== "gamma") })))).toContain("registry-sync");
  });
});

describe("tooling: نگهبانِ ARCHITECTURE.md — جدولِ ۴.۳", () => {
  it("ردیفِ جاافتاده، تکراری و ساختگی", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "| `gamma` | 2 | `alpha`، `beta` | — | `makeC` (1 export) |\n", ""), FACTS))).toContain("table-row");
    const dup = "| `beta` | 1 | `alpha` | `gamma` | `makeB` (1 export) |";
    expect(checkArchitectureMap(mutate(DOC, dup, `${dup}\n${dup}`), FACTS).some((f) => f.rule === "table-row" && f.detail.includes("2 ردیف"))).toBe(true);
    expect(checkArchitectureMap(mutate(DOC, dup, `${dup}\n| \`ghost\` | 1 | — | — | \`x\` |`), FACTS).some((f) => f.rule === "table-row" && f.detail.includes("ghost"))).toBe(true);
  });

  it("وابسته‌به و مصرف‌کنندگان باید برابرِ importِ واقعی باشند (کم یا زیاد)", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "| `beta` | 1 | `alpha` |", "| `beta` | 1 | — |"), FACTS))).toContain("table-deps");
    expect(rules(checkArchitectureMap(mutate(DOC, "| `beta` | 1 | `alpha` |", "| `beta` | 1 | `alpha`، `gamma` |"), FACTS))).toContain("table-deps");
    expect(rules(checkArchitectureMap(mutate(DOC, "| — | `beta`، `gamma` |", "| — | `beta` |"), FACTS))).toContain("table-consumers");
    expect(rules(checkArchitectureMap(mutate(DOC, "| `alpha` | 0 | — | `beta`، `gamma` |", "| `alpha` | 0 | — | `beta`، `gamma`، `ghost` |"), FACTS))).toContain("table-consumers");
  });

  it("لایه و خانواده", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "| `beta` | 1 |", "| `beta` | 2 |"), FACTS))).toContain("table-layer");
    const moved = mutate(DOC, "| `beta` | 1 | `alpha` | `gamma` | `makeB` (1 export) |\n", "");
    const r = checkArchitectureMap(mutate(moved, "| `gamma` | 2 |", "| `beta` | 1 | `alpha` | `gamma` | `makeB` (1 export) |\n| `gamma` | 2 |"), FACTS);
    expect(r.some((f) => f.rule === "table-family" && f.detail.includes("beta"))).toBe(true);
  });

  it("export کلیدی باید در index.ts باشد (نه فقط در توضیح)", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "`makeB`", "`makeZ`"), FACTS))).toContain("table-exports");
    expect(rules(checkArchitectureMap(DOC, withFacts({ indexSources: { ...FACTS.indexSources, beta: "// export makeB\nexport { other } from './b';\n" } })))).toContain("table-exports");
    expect(checkArchitectureMap(DOC, withFacts({ indexSources: { ...FACTS.indexSources, beta: "export const makeB = 1;\n" } }))).toEqual([]);
    expect(rules(checkArchitectureMap(mutate(DOC, "`makeB` (1 export)", "(1 export)"), FACTS))).toContain("table-exports");
  });

  it("ردیفِ تجزیه‌نشدنی یافته است", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "| `beta` | 1 | `alpha` | `gamma` | `makeB` (1 export) |", "| `beta` | 1 | `alpha` | `gamma` |"), FACTS))).toContain("table-line");
    expect(rules(checkArchitectureMap(mutate(DOC, "| `alpha` | 0 | — | `beta`، `gamma` |", "| `alpha` | 0 | — |  |"), FACTS))).toContain("table-line");
    expect(rules(checkArchitectureMap(mutate(DOC, "### ۴.۳ جدول", "### جدول"), FACTS))).toContain("table-line");
  });
});

describe("tooling: نگهبانِ ARCHITECTURE.md — نمودارهای Mermaid", () => {
  it("عددِ روی فلشِ کلان باید برابرِ importهای بین‌خانواده‌ای باشد", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "B -->|2| A", "B -->|3| A"), FACTS))).toContain("mermaid-macro");
  });

  it("یالِ کلانِ جاافتاده یا اضافه", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "  B -->|2| A\n", ""), FACTS))).toContain("mermaid-macro");
    expect(rules(checkArchitectureMap(mutate(DOC, "  B -->|2| A", "  B -->|2| A\n  A -->|1| B"), FACTS))).toContain("mermaid-macro");
    expect(rules(checkArchitectureMap(mutate(DOC, "B -->|2| A", "B --> A"), FACTS))).toContain("mermaid-macro");
  });

  it("نبودنِ نمودارِ کلان", () => {
    const noMacro = mutate(DOC, 'A["A · پایه"]', 'A["پایه"]');
    expect(rules(checkArchitectureMap(noMacro, FACTS))).toContain("mermaid-macro");
  });

  it("یالِ درون‌خانواده: جاافتاده، اضافه و جهت‌برعکس", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "  beta --> alpha\n", ""), FACTS))).toContain("mermaid-family");
    expect(rules(checkArchitectureMap(mutate(DOC, "beta --> alpha", "beta --> alpha\n  alpha --> beta"), FACTS))).toContain("mermaid-family");
    expect(rules(checkArchitectureMap(mutate(DOC, "beta --> alpha", "alpha --> beta"), FACTS))).toContain("mermaid-family");
  });

  it("نمودارِ درون‌خانواده باید کاملِ خانواده باشد", () => {
    const partial = mutate(mutate(DOC, '  beta["beta"]\n', ""), "  beta --> alpha\n", "");
    expect(rules(checkArchitectureMap(partial, FACTS))).toContain("mermaid-family");
  });

  it("گرهِ تکراری/چندخانواده‌ای/ناشناخته و یالِ معلق", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, '  beta["beta"]', '  beta["beta"]\n  b2["beta"]'), FACTS))).toContain("mermaid-family");
    expect(rules(checkArchitectureMap(mutate(DOC, '  beta["beta"]', '  beta["beta"]\n  g["gamma"]'), FACTS))).toContain("mermaid-family");
    expect(rules(checkArchitectureMap(mutate(DOC, '  beta["beta"]', '  beta["beta"]\n  x["ghost"]'), FACTS))).toContain("mermaid-structure");
    expect(rules(checkArchitectureMap(mutate(DOC, "beta --> alpha", "beta --> nowhere"), FACTS))).toContain("mermaid-structure");
    expect(rules(checkArchitectureMap(mutate(DOC, "beta --> alpha", "beta --> alpha\n  بی‌معنی"), FACTS))).toContain("mermaid-structure");
  });

  it("حصارِ بسته‌نشده و دو نمودارِ کلان", () => {
    expect(rules(checkArchitectureMap(`${DOC}\n${FENCE}mermaid\nflowchart BT\n`, FACTS))).toContain("mermaid-structure");
    const macro = `${FENCE}mermaid\nflowchart BT\n  A["A · پایه"]\n  B["B · دامنه"]\n  B -->|2| A\n${FENCE}`;
    expect(rules(checkArchitectureMap(`${DOC}\n${macro}\n`, FACTS))).toContain("mermaid-macro");
  });
});

describe("tooling: نگهبانِ ARCHITECTURE.md — جدولِ ADR (بخش ۸)", () => {
  it("ADRِ جاافتاده، ساختگی، تکراری یا بی‌خلاصه", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "| 0002 | ب. |\n", ""), FACTS))).toContain("adr-row");
    expect(rules(checkArchitectureMap(mutate(DOC, "| 0003 | ج. |", "| 0003 | ج. |\n| 0004 | د. |"), FACTS))).toContain("adr-row");
    expect(rules(checkArchitectureMap(mutate(DOC, "| 0003 | ج. |", "| 0003 | ج. |\n| 0003 | ج. |"), FACTS))).toContain("adr-row");
    expect(rules(checkArchitectureMap(mutate(DOC, "| 0003 | ج. |", "| 0003 |  |"), FACTS))).toContain("adr-row");
  });

  it("سرتیترِ شمارش و ردیفِ تجزیه‌نشدنی", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "۳ مورد)", "۴ مورد)"), FACTS))).toContain("adr-count");
    expect(rules(checkArchitectureMap(mutate(DOC, "| 0003 | ج. |", "| 3 | ج. |"), FACTS))).toContain("adr-line");
    expect(rules(checkArchitectureMap(mutate(DOC, "## ۸. خلاصهٔ ADRها", "## خلاصهٔ ADRها"), FACTS))).toContain("adr-line");
  });
});

describe("tooling: نگهبانِ ARCHITECTURE.md — شمارنده‌ها و کفِ دروازه (بخش ۰)", () => {
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    ["ماژول‌ها", "**۳**", "**۴**"],
    ["خالص", "۲ خالص", "۳ خالص"],
    ["I/O", "۱ دارای I/O", "۲ دارای I/O"],
    ["humanReview", "۲ با `humanReview`", "۳ با `humanReview`"],
    ["ردیف registry", "| ۴ (۳ ساخته‌شده", "| ۵ (۳ ساخته‌شده"],
    ["ساخته‌شده", "۳ ساخته‌شده", "۴ ساخته‌شده"],
    ["برنامه‌ریزی‌شده", "+ ۱ برنامه", "+ ۲ برنامه"],
    ["ADR کل", "| ۳ (۰۰۰۱", "| ۴ (۰۰۰۱"],
    ["ADR آخرین", "–۰۰۰۳؛", "–۰۰۰۴؛"],
    ["ADR پیشنهادی", "۱ «پیشنهادی»", "۲ «پیشنهادی»"],
    ["ADR پذیرفته‌شده", "۱ «پذیرفته‌شده»", "۲ «پذیرفته‌شده»"],
    ["ADR بی‌وضعیت", "۱ بدون خطِ وضعیت", "۲ بدون خطِ وضعیت"],
    ["تحویل", "| ۲ / ۲ (+", "| ۳ / ۲ (+"],
    ["task", "| ۲ / ۲ (+", "| ۲ / ۳ (+"],
    ["کفِ جدول", "MIN_PASSED_TESTS = 1234", "MIN_PASSED_TESTS = 1233"],
    ["کفِ خلاصه", "کفِ ۱٬۲۳۴", "کفِ ۱٬۲۳۳"],
    ["فایل‌های آزمون", "سبز روی ۵ فایل", "سبز روی ۶ فایل"],
    ["ماژول‌های خلاصه", "(۳ ماژول، ۳ ADR", "(۴ ماژول، ۳ ADR"],
    ["ADRهای خلاصه", "۳ ماژول، ۳ ADR", "۳ ماژول، ۴ ADR"],
  ];
  for (const [label, from, to] of cases) {
    it(`عددِ «${label}» اگر با واقعیت نخواند می‌گیرد`, () => {
      expect(rules(checkArchitectureMap(mutate(DOC, from, to), FACTS))).toContain("counter");
    });
  }

  it("ردیفِ شمارنده حذف یا نامفهوم شود ⇒ یافته (نه سکوت)", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "| ADR | ۳", "| آدر | ۳"), FACTS))).toContain("counter");
    expect(rules(checkArchitectureMap(mutate(DOC, "## ۰. خلاصهٔ یک‌دقیقه‌ای", "## خلاصه"), FACTS))).toContain("counter");
  });

  it("ذکرِ «N ADRِ «پیشنهادی»» در متنِ سند (مثلاً در بدهی‌ها) هم با شمارِ واقعی سنجیده می‌شود", () => {
    const withMention = mutate(DOC, "## ۱. مسیر", "بدهی: ۱ ADRِ «پیشنهادی» معلق\n\n## ۱. مسیر");
    expect(checkArchitectureMap(withMention, FACTS)).toEqual([]);
    const stale = mutate(DOC, "## ۱. مسیر", "بدهی: ۹ ADRِ «پیشنهادی» معلق\n\n## ۱. مسیر");
    expect(checkArchitectureMap(stale, FACTS).some((f) => f.rule === "counter" && f.detail.includes("متنِ سند"))).toBe(true);
  });

  it("ADRای با وضعیتِ ناشناخته (نه پیشنهادی/پذیرفته‌شده/بی‌وضعیت)", () => {
    const r = checkArchitectureMap(DOC, withFacts({ adrs: [...FACTS.adrs.slice(0, 2), { number: 3, status: "other" }] }));
    expect(rules(r)).toContain("counter");
  });

  it("هر ذکرِ «کفِ …» در سند باید برابرِ کفِ واقعی باشد؛ حداقل دو ذکر", () => {
    const extra = mutate(DOC, "## ۱. مسیر", "کفِ ۹۹۹ پس از دیدن\n\n## ۱. مسیر");
    expect(checkArchitectureMap(extra, FACTS).some((f) => f.rule === "floor-mention" && f.detail.includes("۹۹۹"))).toBe(true);
    const code = mutate(DOC, "## ۱. مسیر", "```text\n# کف: 1234\n```\n\n## ۱. مسیر");
    expect(checkArchitectureMap(code, FACTS)).toEqual([]);
    const stale = mutate(code, "# کف: 1234", "# کف: 1233");
    expect(rules(checkArchitectureMap(stale, FACTS))).toContain("floor-mention");
    expect(rules(checkArchitectureMap(DOC, withFacts({ floor: 1235 })))).toEqual(expect.arrayContaining(["counter", "floor-mention"]));
    const few = mutate(mutate(DOC, "کفِ ۱٬۲۳۴", "حدِ ۱٬۲۳۴"), "کفِ `MIN", "حدِ `MIN");
    expect(rules(checkArchitectureMap(few, FACTS))).toContain("floor-mention");
  });
});

describe("tooling: نگهبانِ ARCHITECTURE.md — fan-in و اتصالِ زمان‌اجرا", () => {
  it("عددِ fan-in غلط", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "`alpha` ۲", "`alpha` ۳"), FACTS))).toContain("fan-in");
  });

  it("ماژولِ پرمصرف‌تر از فهرست‌شده‌ها ولی غایب از فهرست", () => {
    const r = checkArchitectureMap(mutate(DOC, "`alpha` ۲، `beta` ۱", "`beta` ۱"), FACTS);
    expect(r.some((f) => f.rule === "fan-in" && f.detail.includes("alpha"))).toBe(true);
  });

  it("بندِ fan-in یا ماژولِ ناموجود", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "(fan-in)", "(fan)"), FACTS))).toContain("fan-in");
    expect(rules(checkArchitectureMap(mutate(DOC, "`beta` ۱ —", "`ghost` ۱ —"), FACTS))).toContain("fan-in");
  });

  it("«وصل نیست» ولی واقعاً import می‌شود", () => {
    const r = checkArchitectureMap(DOC, withFacts({ externalImporters: { alpha: ["src/app/page.tsx"], beta: ["src/app/x.tsx"] } }));
    expect(r.some((f) => f.rule === "wiring" && f.detail.includes("beta") && f.detail.includes("وصل نیست"))).toBe(true);
  });

  it("الگوی ستاره‌دار (gam*) هم می‌گیرد", () => {
    const r = checkArchitectureMap(DOC, withFacts({ externalImporters: { alpha: ["src/app/page.tsx"], gamma: ["src/instrumentation.ts"] } }));
    expect(r.some((f) => f.rule === "wiring" && f.detail.includes("gamma"))).toBe(true);
  });

  it("وصلِ بی‌مستند: ماژولِ import‌شده از برنامه که در بخش ۵ نامی از آن نیست", () => {
    const r = checkArchitectureMap(mutate(DOC, "src/app/page.tsx ← alpha", "src/app/page.tsx ← چیزی"), FACTS);
    expect(r.some((f) => f.rule === "wiring" && f.detail.includes("alpha"))).toBe(true);
  });

  it("نامِ ماژول داخلِ نامِ بلندتر شمرده نمی‌شود (alpha ≠ alpha-extra)", () => {
    const r = checkArchitectureMap(mutate(DOC, "src/app/page.tsx ← alpha", "src/app/page.tsx ← alpha-extra"), FACTS);
    expect(rules(r)).toContain("wiring");
  });

  it("الگویی که هیچ ماژولی را نمی‌گیرد، و فهرستِ «وصل نیست» گم‌شده", () => {
    expect(rules(checkArchitectureMap(mutate(DOC, "`gam*`", "`zzz*`"), FACTS))).toContain("wiring");
    expect(rules(checkArchitectureMap(mutate(DOC, "**وصل نیست", "**متصل نیست"), FACTS))).toContain("wiring");
    expect(rules(checkArchitectureMap(mutate(DOC, "## ۵. زمان‌اجرا", "## زمان‌اجرا"), FACTS))).toContain("wiring");
  });
});

describe("tooling: نگهبانِ ARCHITECTURE.md — شکست‌بسته روی ورودیِ خراب", () => {
  it("سندِ خالی ⇒ برای هر بخش یافته (نه خروجیِ تهیِ «سالم»)", () => {
    const r = rules(checkArchitectureMap("", FACTS));
    for (const rule of ["tree-block", "table-line", "adr-line", "counter", "fan-in", "wiring", "mermaid-macro", "floor-mention"] as const) {
      expect(r).toContain(rule);
    }
  });

  it("پیکربندیِ خالیِ واقعیت هم نمی‌پرتابد", () => {
    const empty: ArchitectureFacts = { ...FACTS, modules: [], moduleDirs: [], moduleImports: {}, externalImporters: {}, indexSources: {}, adrs: [] };
    expect(checkArchitectureMap(DOC, empty).length).toBeGreaterThan(0);
  });

  it("۳۰۰ سندِ تصادفیِ مشتق از سندِ سالم: هرگز نمی‌پرتابد؛ هر حذفِ یک خط یا کاراکتر یا یافته می‌دهد یا بی‌اثر (بی‌اثر فقط برای خطِ بی‌معنا)", () => {
    let seed = 20270113;
    const rnd = (n: number): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed % n;
    };
    const lines = DOC.split("\n");
    const meaningful = (l: string): boolean => /^(\||├─|│|└─|src\/modules|\s+(?:\w+\[|\w+ -->)|-\s\*\*|\*\*وصل)/.test(l);
    for (let i = 0; i < 300; i++) {
      const k = rnd(lines.length);
      const doc = lines.filter((_, j) => j !== k).join("\n");
      const r = checkArchitectureMap(doc, FACTS);
      const removed = lines[k] ?? "";
      if (meaningful(removed) && !/^\|[\s:|-]+\|\s*$/.test(removed) && !/^\|\s*(?:ماژول|ADR|شمارنده)\s*\|/.test(removed)) {
        expect(r.length, `حذفِ سطرِ معنادار بی‌یافته ماند: «${removed}»`).toBeGreaterThan(0);
      }
    }
  });
});
