/**
 * قراردادهای نامرئیِ برشِ «کارایی و تازگیِ نتیجه» در `/citations` (ADR-0088) که آزمونِ واحد نمی‌بیند (`.tsx` رندر نمی‌شود):
 *  ۱) پایگاه فقط با تغییرِ JSON آماده می‌شود (نه با هر نویسه) و به `runCheck` به‌صورتِ راهنمای کش می‌رسد؛
 *  ۲) کادرِ متن بی‌درنگ است (کنترل‌شده با `text`)، اما بررسی روی `deferredText` است؛
 *  ۳) نتیجهٔ کهنه علامت می‌خورد و قابلِ کپی نیست؛ بی‌تایمر/دبونس؛
 *  ۴) گاردِ برابریِ JSON در مدل برداشته نشود؛ مستندات هستند.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const stripComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/.*$/gm, "");

const BENCH = stripComments(read("src/app/citations/workbench.tsx"));
const MODEL = stripComments(read("src/app/citations/check-view.ts"));

describe("citations-perf · میزِ کلاینت", () => {
  it("پایگاه فقط با تغییرِ JSON آماده می‌شود و وابسته به متن نیست", () => {
    expect(BENCH).toContain("const prepared = useMemo(() => prepareCorpus(activeJson), [activeJson]);");
    expect(BENCH.match(/prepareCorpus\(/g)).toHaveLength(1);
  });
  it("بررسی روی متنِ deferred است و `prepared` را به runCheck می‌دهد؛ قفل‌های ADR-0086/0087 سالم‌اند", () => {
    expect(BENCH).toContain("const deferredText = useDeferredValue(text);");
    expect(BENCH).toContain("const stale = deferredText !== text;");
    expect(BENCH).toContain("runCheck({ corpusJson: activeJson, prepared, jalaliDate, text: deferredText, allowUnverified, defaultDocumentId })");
    expect(BENCH).toContain("[activeJson, prepared, jalaliDate, deferredText, allowUnverified, defaultDocumentId]");
    expect(BENCH.match(/runCheck\(/g)).toHaveLength(1);
    expect(BENCH.match(/useDeferredValue\(/g)).toHaveLength(1);
  });
  it("کادرِ متن و کادرِ JSON بی‌درنگ‌اند (هرگز مقدارِ deferred نیستند)", () => {
    expect(BENCH).toMatch(/<textarea\s+value=\{text\}/);
    expect(BENCH).toMatch(/value=\{corpusJson\}/);
    expect(BENCH).not.toMatch(/value=\{deferredText\}/);
    // هیچ مقدارِ deferredِ دیگری (تاریخ/گزینه‌ها) نیست؛ تنها `text` عقب می‌افتد.
    expect(BENCH.match(/\w*[dD]eferred\w*/g)!.every((w) => ["useDeferredValue", "deferredText"].includes(w))).toBe(true);
  });
  it("نتیجهٔ کهنه علامت می‌خورد، قابلِ کپی نیست و `stale` هم به نتیجه می‌رسد", () => {
    expect(BENCH).toContain("<Result view={outcome.value} stale={stale} />");
    expect(BENCH).toContain("function Result({ view, stale }: { view: CheckView; stale: boolean })");
    expect(BENCH).toMatch(/const copy = async \(\) => \{\s*if \(stale\) return;/);
    expect(BENCH).toContain("disabled={stale}");
    expect(BENCH).toContain("aria-busy={stale}");
    expect(BENCH).toContain('data-testid="stale-note"');
    expect(BENCH).toContain("قابلِ کپی نیست");
    // تنها یک جا Result رندر می‌شود و همیشه با stale.
    expect(BENCH.match(/<Result\b/g)).toHaveLength(1);
  });
  it("بی‌تایمر/دبونس/ذخیره‌سازی/شبکه (تازگیِ نتیجه به زمان‌بندیِ دستی وابسته نباشد)", () => {
    for (const re of [/setTimeout/, /setInterval/, /requestIdleCallback/, /debounce/i, /startTransition/, /\bfetch\(/, /localStorage/, /console\./]) {
      expect(BENCH, String(re)).not.toMatch(re);
    }
  });
});

describe("citations-perf · مدل", () => {
  it("کش فقط با برابریِ دقیقِ JSON به‌کار می‌رود (گاردِ شکست‌به‌سمت‌ایمنی)", () => {
    expect(MODEL).toContain("input.prepared !== undefined && input.prepared.json === input.corpusJson ? input.prepared.index : indexFromJson(input.corpusJson)");
    expect(MODEL.match(/\.prepared\b/g)!.length).toBe(3);
  });
  it("`prepareCorpus` فقط ایندکس و JSONِ مبدأ را می‌سازد (خالص؛ بی‌کشِ سراسری)", () => {
    expect(MODEL).toContain("return { json: corpusJson, index: indexFromJson(corpusJson) };");
    expect(MODEL).not.toMatch(/new Map\(|new WeakMap\(|globalThis|let cache|const cache/);
  });
});

describe("citations-perf · مستندات", () => {
  it("ADR/task و ردپای AGENTS و known-pitfalls هستند", () => {
    expect(read("docs/adr/0088-citations-perf.md")).toContain("# ADR-0088");
    expect(read("docs/tasks/0085-citations-perf.md").length).toBeGreaterThan(200);
    expect(read("AGENTS.md")).toContain("ADR-0088");
    expect(read("docs/known-pitfalls.md")).toContain("ADR-0088");
  });
  it("ADR اعدادِ اندازه‌گیری و محدودیتِ صادقانه را ثبت کرده است", () => {
    const adr = read("docs/adr/0088-citations-perf.md");
    expect(adr).toContain("اندازه‌گیری");
    expect(adr).toContain("مرورگر");
    expect(adr).toContain("کهنه");
  });
});
