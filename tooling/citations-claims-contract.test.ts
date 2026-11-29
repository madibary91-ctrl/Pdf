/**
 * قراردادهای نامرئیِ میزِ ارجاعِ ساختاریافته (`/citations/claims`، ADR-0089) که آزمونِ واحد/رندر نمی‌بیند:
 *  ۱) مدلِ نمایش خالص و بی‌قانونِ ثابت است و فقط رابط‌های عمومیِ سه ماژول + مدلِ همسایه را می‌خواند؛
 *  ۲) کلاینت فقط در مرورگر و فقط از مدل می‌خواند (بی‌شبکه/ذخیره‌سازی/HTMLِ خام/env)، «تأییدنشده» پیش‌فرض خاموش؛
 *  ۳) کمربندهای ایمنی و سازوکارِ تازگیِ ADR-0088 (deferred فقط برای ورودی، کهنه ⇒ غیرِقابلِ‌کپی) در جایشان‌اند؛
 *  ۴) صفحهٔ سروری، سویچِ حالت‌ها و فایل‌های قفل‌شدهٔ ADR-0086/0088 (میزِ متن) دست‌نخورده‌اند؛
 *  ۵) مستندات هستند.
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const exists = (rel: string): boolean => existsSync(new URL(`../${rel}`, import.meta.url));
const strip = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/.*$/gm, "");
const importsOf = (src: string): string[] => [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1] ?? "").sort();

const MODEL_RAW = read("src/app/citations/claims-view.ts");
const MODEL = strip(MODEL_RAW);
const BENCH_RAW = read("src/app/citations/claims/claims-workbench.tsx");
const BENCH = strip(BENCH_RAW);
const PAGE = strip(read("src/app/citations/claims/page.tsx"));
const MODES = strip(read("src/app/citations/modes-nav.tsx"));
const SAMPLE = strip(read("src/app/citations/claims-sample.ts"));

describe("claims · فایل‌ها و صفحه", () => {
  it("فایل‌ها هستند", () => {
    for (const f of ["claims-view.ts", "claims-view.test.ts", "claims-sample.ts", "claims-render.test.ts", "modes-nav.tsx", "claims/page.tsx", "claims/claims-workbench.tsx"]) {
      expect(exists(`src/app/citations/${f}`), f).toBe(true);
    }
  });
  it("صفحه سروری است، «امروز» را در هر درخواست می‌خواند و فقط می‌خواند (هرگز مهاجرت/درج)", () => {
    expect(read("src/app/citations/claims/page.tsx")).not.toMatch(/"use client"/);
    expect(PAGE).toMatch(/export const dynamic = "force-dynamic"/);
    expect(PAGE).toContain("jalaliFromInstant(new Date())");
    expect(PAGE).toContain("await getStoredCorpusState()");
    expect(PAGE).toContain("stored={stored}");
    expect(PAGE).toContain("<ClaimsWorkbench");
    expect(PAGE).toContain('<CitationsModes current="claims"');
    expect(read("src/app/citations/claims/page.tsx")).toContain("هرگز نوشته یا مهاجرت نمی‌شود");
    expect(read("src/app/citations/claims/page.tsx")).toContain("ساختگی");
    expect(importsOf(PAGE)).toEqual(["../modes-nav", "../stored-corpus-source", "./claims-workbench", "@/modules/jalali-date"].sort());
  });
  it("سویچِ حالت‌ها سروری و بی‌حالت است و هر دو صفحه آن را دارند", () => {
    expect(read("src/app/citations/modes-nav.tsx")).not.toMatch(/"use client"/);
    expect(MODES).toContain('href: "/citations"');
    expect(MODES).toContain('href: "/citations/claims"');
    expect(MODES).toContain("aria-current");
    expect(importsOf(MODES)).toEqual(["next/link"]);
    expect(strip(read("src/app/citations/page.tsx"))).toContain('<CitationsModes current="text"');
  });
  it("ناوبریِ اصلی دست‌نخورده است (پیوندِ یکتا؛ حالتِ دوم از درونِ صفحه می‌آید)", () => {
    const nav = read("src/app/_components/site-nav.tsx");
    expect(nav.match(/href: "\/citations"/g)).toHaveLength(1);
    expect(nav).not.toContain("/citations/claims");
  });
});

describe("claims · مدلِ نمایش", () => {
  it("فقط رابط‌های عمومی را می‌خواند؛ بی‌I/O، بی‌ساعت، بی‌تصادف، بی‌env، بی‌throw", () => {
    expect(importsOf(MODEL)).toEqual(["./check-view", "@/modules/citation-verifier", "@/modules/legal-kb-schema", "@/modules/shared-types"].sort());
    for (const re of [/@\/db/, /node:/, /\bfetch\(/, /process\./, /Date\.now|new Date\(/, /Math\.random/, /console\./, /\bthrow\b/, /\.stack\b/, /eval\(|new Function/]) {
      expect(MODEL, String(re)).not.toMatch(re);
    }
    for (const imp of importsOf(MODEL)) expect(imp, imp).not.toMatch(/\/internal|\/verify$|\/extract$|\/tokens$|\/guard$/);
  });
  it("هیچ نامِ قانون/ماده/شناسهٔ سندی از خودش ندارد (فقط ورودی)", () => {
    expect(MODEL).not.toMatch(/قانون مدنی|قانون مجازات|آیین دادرسی|تجارت|اساسی|sample-law/);
    expect(MODEL).not.toMatch(/documentId:\s*"/);
  });
  it("کمربندهای ایمنی در جایشان‌اند", () => {
    expect(MODEL).toContain("unknownKey(");
    expect(MODEL).toMatch(/verdict\.accepted && acceptedByReport/);
    expect(MODEL).toMatch(/report\.verdicts\.length !== valid\.length/);
    expect(MODEL).toMatch(/again\.allAccepted/);
    expect(MODEL).toMatch(/again\.rejected\.length !== 0/);
    expect(MODEL).toContain('items.length === 0 ? "none"');
    expect(MODEL).toContain("VERDICT_LABEL[verdict.code]");
  });
  it("کلیدهای مجاز دقیقاً همان‌هایی‌اند که ماژول می‌فهمد (ref/quote؛ documentId/article/subpart؛ kind/label)", () => {
    expect(MODEL).toContain('["ref", "quote"]');
    expect(MODEL).toContain('["documentId", "article", "subpart"]');
    expect(MODEL).toContain('["kind", "label"]');
  });
  it("نمونه فقط به سندِ ساختگی ارجاع می‌دهد و ادعای حقوقی ندارد", () => {
    const ids = [...SAMPLE.matchAll(/documentId:\s*"([^"]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids)).toEqual(new Set(["sample-law"]));
    expect(read("src/app/citations/claims-sample.ts")).toContain("ساختگی");
  });
});

describe("claims · کلاینت", () => {
  it("کلاینتی است و فقط از مدل‌ها و رابط‌های عمومی import می‌کند", () => {
    expect(BENCH_RAW.trimStart().startsWith('"use client"')).toBe(true);
    expect(importsOf(BENCH)).toEqual(["../../_components/ui", "../check-view", "../claims-sample", "../claims-view", "@/modules/legal-kb-schema", "@/modules/persian-text", "react"].sort());
    expect(BENCH).toContain("runClaimsCheck(");
    expect(BENCH).not.toMatch(/verifyCitation|checkText|redactRejected|readClaim|buildClaimsView/);
  });
  it("بی‌شبکه، بی‌ذخیره‌سازی، بی‌HTMLِ خام، بی‌env، بی‌لاگ", () => {
    for (const re of [/\bfetch\(/, /XMLHttpRequest/, /sendBeacon/, /WebSocket/, /localStorage/, /sessionStorage/, /indexedDB/, /document\.cookie/, /dangerouslySetInnerHTML/, /innerHTML/, /process\.env/, /console\./, /eval\(/]) {
      expect(BENCH, String(re)).not.toMatch(re);
    }
  });
  it("«تأییدنشده هم بپذیر» پیش‌فرض خاموش با هشدارِ صریح", () => {
    expect(BENCH).toMatch(/\[allowUnverified, setAllowUnverified\] = useState\(false\)/);
    expect(BENCH).toContain("حالتِ بازبینیِ داخلی");
  });
  it("پایگاهِ ذخیره‌شده فقط با انتخابِ صریح؛ پیش‌فرض نمونه", () => {
    expect(BENCH).toMatch(/useState<SourceChoice>\("sample"\)/);
    expect(BENCH).toMatch(/source === "stored" && storedReady !== null/);
  });
  it("رنگ/نتیجه از مدل می‌آید: بدونِ محاسبهٔ دوبارهٔ پذیرش در UI", () => {
    expect(BENCH).toMatch(/TONE_ROW\[item\.tone\]/);
    expect(BENCH).toMatch(/item\.accepted \? "پذیرفته" : "رد شد"/);
    expect(BENCH).not.toMatch(/code === "valid"|\.verdict\b/);
  });
  it("«فهرستِ تهی» با «همه معتبرند» یکی نشان داده نمی‌شود", () => {
    expect(BENCH).toContain('summary === "none"');
    expect(BENCH).toContain("به‌معنی معتبر بودنِ پاسخ نیست");
  });
  it("«بدونِ نقل‌قول» صریح گفته می‌شود (پذیرفته ≠ نقل‌قول سنجیده)", () => {
    expect(BENCH).toContain("acceptedWithoutQuote");
    expect(BENCH).toContain("بدونِ سنجشِ نقل‌قول");
    expect(BENCH).toContain("item.quoteChecked");
  });
  it("تازگیِ ADR-0088: prepared فقط با [activeJson]؛ deferred فقط برای ورودیِ ارجاع‌ها؛ کهنه ⇒ غیرِقابلِ‌کپی؛ بی‌تایمر", () => {
    expect(BENCH.match(/prepareCorpus\(/g)).toHaveLength(1);
    expect(BENCH).toMatch(/useMemo\(\(\) => prepareCorpus\(activeJson\), \[activeJson\]\)/);
    expect(BENCH).toMatch(/useDeferredValue\(claimsJson\)/);
    expect(BENCH.match(/useDeferredValue\(/g)).toHaveLength(1);
    expect(BENCH).toMatch(/claimsJson: deferredClaims/);
    expect(BENCH).toMatch(/value=\{claimsJson\}/);
    expect(BENCH).toMatch(/const stale = deferredClaims !== claimsJson/);
    expect(BENCH).toMatch(/if \(stale\) return;/);
    expect(BENCH).toMatch(/disabled=\{stale\}/);
    expect(BENCH).toMatch(/aria-busy=\{stale\}/);
    expect(BENCH).not.toMatch(/setTimeout|setInterval|debounce|startTransition|requestIdleCallback/);
  });
  it("متنِ کپی‌شونده همان acceptedJsonِ بازبررسی‌شده است، نه ورودیِ خام", () => {
    expect(BENCH).toMatch(/writeText\(view\.acceptedJson\)/);
    expect(BENCH).not.toMatch(/writeText\((claimsJson|deferredClaims)/);
  });
});

describe("claims · فایل‌های قفل‌شدهٔ میزِ متن دست‌نخورده‌اند", () => {
  it("workbench.tsx به مدلِ تازه وابسته نیست (قفلِ importِ ADR-0086 سالم)", () => {
    const bench = strip(read("src/app/citations/workbench.tsx"));
    expect(bench).not.toMatch(/claims|modes-nav/);
    expect(importsOf(bench)).toEqual(["../_components/ui", "./check-view", "@/modules/legal-kb-schema", "@/modules/persian-text", "react"].sort());
  });
  it("check-view.ts فقط یک exportِ افزودنی (validityText) گرفته و importهایش همان‌اند", () => {
    const model = strip(read("src/app/citations/check-view.ts"));
    expect(model).toMatch(/export function validityText\(/);
    expect(importsOf(model)).toEqual(["@/modules/citation-verifier", "@/modules/jalali-date", "@/modules/legal-kb-schema", "@/modules/shared-types"].sort());
  });
});

describe("claims · مستندات", () => {
  it("ADR-0089 تصمیم‌ها و محدودیت‌ها را می‌گوید", () => {
    const adr = read("docs/adr/0089-citations-claims.md");
    for (const k of ["ADR-0011", "claims-view.ts", "qoute", "none", "allowUnverified", "کمربند", "ساختگی", "renderToStaticMarkup", "گام بعد", "verifyCitations"]) expect(adr, k).toContain(k);
    expect(exists("docs/tasks/0086-citations-claims.md")).toBe(true);
  });
  it("مستنداتِ زنده صفحه را می‌شناسند", () => {
    expect(read("AGENTS.md")).toContain("/citations/claims");
    expect(read("docs/known-pitfalls.md")).toContain("ADR-0089");
  });
});
