/**
 * قراردادهای نامرئیِ میزِ بازرسیِ پاسخِ مدل (`/citations/answer`، ADR-0090) که آزمونِ واحد/رندر نمی‌بیند:
 *  ۱) مدلِ بازرسی خالص و بی‌قانونِ ثابت است و فقط رابط‌های عمومیِ دو ماژول + مدل‌های همسایه را می‌خواند (و **هرگز** `ai-orchestrator` را)؛
 *  ۲) کلاینت فقط در مرورگر و فقط از مدل می‌خواند (بی‌شبکه/ذخیره‌سازی/HTMLِ خام/env)، «تأییدنشده» پیش‌فرض خاموش؛
 *  ۳) سازوکارِ تازگیِ ADR-0088 در جایش است و رنگ/حکم از مدل می‌آید؛
 *  ۴) صفحهٔ سروری، سویچِ حالت‌ها و فایل‌های قفل‌شدهٔ ADR-0086…0089 دست‌نخورده‌اند؛
 *  ۵) مستندات هستند.
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const exists = (rel: string): boolean => existsSync(new URL(`../${rel}`, import.meta.url));
const strip = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/.*$/gm, "");
const importsOf = (src: string): string[] => [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1] ?? "").sort();

const MODEL_RAW = read("src/app/citations/answer-audit.ts");
const MODEL = strip(MODEL_RAW);
const BENCH_RAW = read("src/app/citations/answer/answer-workbench.tsx");
const BENCH = strip(BENCH_RAW);
const PAGE_RAW = read("src/app/citations/answer/page.tsx");
const PAGE = strip(PAGE_RAW);
const MODES = strip(read("src/app/citations/modes-nav.tsx"));
const SAMPLE = strip(read("src/app/citations/answer-sample.ts"));

describe("answer · فایل‌ها و صفحه", () => {
  it("فایل‌ها هستند", () => {
    for (const f of ["answer-audit.ts", "answer-audit.test.ts", "answer-sample.ts", "answer-render.test.ts", "answer/page.tsx", "answer/answer-workbench.tsx"]) {
      expect(exists(`src/app/citations/${f}`), f).toBe(true);
    }
    expect(exists("tooling/citations-answer-parity.test.ts")).toBe(true);
  });
  it("صفحه سروری است، «امروز» را در هر درخواست می‌خواند و فقط می‌خواند (هرگز مهاجرت/درج)", () => {
    expect(PAGE_RAW).not.toMatch(/"use client"/);
    expect(PAGE).toMatch(/export const dynamic = "force-dynamic"/);
    expect(PAGE).toContain("jalaliFromInstant(new Date())");
    expect(PAGE).toContain("await getStoredCorpusState()");
    expect(PAGE).toContain("stored={stored}");
    expect(PAGE).toContain("<AnswerWorkbench");
    expect(PAGE).toContain('<CitationsModes current="answer"');
    expect(PAGE_RAW).toContain("هرگز نوشته یا مهاجرت نمی‌شود");
    expect(PAGE_RAW).toContain("ساختگی");
    expect(PAGE_RAW).toContain("نه اینکه جملهٔ پاسخ از آن ماده نتیجه می‌شود");
    expect(importsOf(PAGE)).toEqual(["../modes-nav", "../stored-corpus-source", "./answer-workbench", "@/modules/jalali-date"].sort());
  });
  it("سویچِ حالت‌ها سروری و بی‌حالت است و مدِ سوم را دارد؛ دو مدِ پیشین بی‌تغییرند", () => {
    expect(read("src/app/citations/modes-nav.tsx")).not.toMatch(/"use client"/);
    expect(MODES).toContain('href: "/citations"');
    expect(MODES).toContain('href: "/citations/claims"');
    expect(MODES).toContain('href: "/citations/answer"');
    expect(MODES).toContain("aria-current");
    expect(importsOf(MODES)).toEqual(["next/link"]);
  });
  it("ناوبریِ اصلی دست‌نخورده است", () => {
    const nav = read("src/app/_components/site-nav.tsx");
    expect(nav.match(/href: "\/citations"/g)).toHaveLength(1);
    expect(nav).not.toContain("/citations/answer");
    expect(nav).not.toContain("/citations/claims");
  });
});

describe("answer · مدلِ بازرسی", () => {
  it("فقط رابط‌های عمومی و مدل‌های همسایه؛ هرگز ai-orchestrator (بستهٔ مرورگر)", () => {
    expect(importsOf(MODEL)).toEqual(["./check-view", "./claims-view", "@/modules/legal-kb-schema", "@/modules/shared-types"].sort());
    expect(MODEL).not.toContain("ai-orchestrator");
  });
  it("خالص: بی‌I/O، بی‌ساعت، بی‌تصادف، بی‌env، بی‌throw، بی‌لاگ", () => {
    for (const re of [/\bfetch\(/, /\bDate\b/, /Math\.random/, /process\.env/, /\bthrow\b/, /console\./, /eval\(/, /localStorage/, /node:/, /\bsetTimeout\b/, /\bawait\b/]) {
      expect(MODEL, String(re)).not.toMatch(re);
    }
  });
  it("هیچ نامِ قانون/ماده/شناسهٔ سندی از خودش ندارد (فقط ورودی)", () => {
    expect(MODEL).not.toMatch(/sample-law|sample-single-act|sample-regulation/);
    expect(MODEL).not.toMatch(/قانون مدنی|قانون مجازات|ماده ۱۰/);
  });
  it("حکم از موتورِ میزِ ارجاع می‌آید، نه از محاسبهٔ دوبارهٔ این فایل", () => {
    expect(MODEL).toContain("buildClaimsView(");
    expect(MODEL).not.toMatch(/verifyCitation|checkText|redactRejected|\.code === "valid"/);
  });
  it("کمربندهای ایمنی در جایشان‌اند", () => {
    expect(MODEL).toContain("شمارِ حکم‌ها با شمارِ ادعاها نمی‌خواند");
    expect(MODEL).toContain("ردیفی گم شد");
    expect(MODEL).toMatch(/findings\.length > 0 \|\| rows\.some\(\(r\) => r\.status === "not-reproduced"\) \? "fail"/);
    expect(MODEL).toContain('"nothing-to-audit"');
    expect(MODEL).toMatch(/claims\.length === 0\) \{[\s\S]*?outcome: "fail"/);
  });
  it("مرزِ ورودی: quotes الزامی، کلیدِ ناشناخته رد، الزامیِ‌های سطحِ بالا", () => {
    expect(MODEL).toMatch(/CITATION_KEYS = \["id", "documentId", "article", "label", "quotes"\] as const/);
    expect(MODEL).toContain("quotes الزامی است");
    expect(MODEL).toMatch(/\["status", "text", "citations", "asOf"\] as const/);
    expect(MODEL).toMatch(/ANSWER_STATUSES = \["answered", "answered-redacted", "no-sources", "model-abstained", "withheld"\] as const/);
  });
  it("پیام‌های خطا/یافته متنِ پاسخ را بازتاب نمی‌دهند", () => {
    // هیچ الگوی قالبیِ ${…text…} یا ${…quote…} در پیام‌ها نیست؛ فقط کلیدِ ناشناخته (کوتاه‌شده) و شمارنده/شناسه.
    for (const m of MODEL.matchAll(/\$\{([^}]+)\}/g)) {
      expect(m[1], m[0]).not.toMatch(/\btext\b|\bq\b|\bquote\b|a\.text/);
    }
  });
  it("نمونه فقط به سندِ ساختگی ارجاع می‌دهد و ادعای حقوقی ندارد", () => {
    expect(read("src/app/citations/answer-sample.ts")).toContain("ساختگی");
    expect(SAMPLE).toContain('documentId: "sample-law"');
    expect(SAMPLE.match(/documentId: "([^"]+)"/g)?.every((x) => x === 'documentId: "sample-law"')).toBe(true);
    expect(read("src/app/citations/answer-sample.ts")).toContain("بدونِ ارزشِ حقوقی");
  });
  it("پیمانِ علامتِ حذف و دستورِ نشانه‌ها با آزمونِ parity بسته است", () => {
    expect(MODEL).toContain('ORCHESTRATOR_REDACTION_MARK = "[ارجاع نامعتبر حذف شد]"');
    const parity = read("tooling/citations-answer-parity.test.ts");
    for (const w of ["scanMarkers", "idsOf", "REDACTION_MARK", "createOrchestrator", "createCitationChecker"]) expect(parity, w).toContain(w);
  });
});

describe("answer · کلاینت", () => {
  it("کلاینتی است و فقط از مدل‌ها و رابط‌های عمومی import می‌کند؛ فقط از مسیرِ runAnswerAudit", () => {
    expect(BENCH_RAW.trimStart().startsWith('"use client"')).toBe(true);
    expect(importsOf(BENCH)).toEqual(["../../_components/ui", "../answer-audit", "../answer-sample", "../check-view", "@/modules/legal-kb-schema", "@/modules/persian-text", "react"].sort());
    expect(BENCH).toContain("runAnswerAudit(");
    expect(BENCH).not.toMatch(/verifyCitation|checkText|redactRejected|readAnswer|buildAnswerAudit|integrityFindings|buildClaimsView|scanMarkerIds/);
    expect(BENCH).not.toContain("ai-orchestrator");
  });
  it("بی‌شبکه، بی‌ذخیره‌سازی، بی‌HTMLِ خام، بی‌env، بی‌لاگ، بی‌کپی به کلیپ‌بورد", () => {
    for (const re of [/\bfetch\(/, /XMLHttpRequest/, /sendBeacon/, /WebSocket/, /localStorage/, /sessionStorage/, /indexedDB/, /document\.cookie/, /dangerouslySetInnerHTML/, /innerHTML/, /process\.env/, /console\./, /eval\(/, /clipboard/]) {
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
  it("رنگ/نتیجه از مدل می‌آید: بدونِ محاسبهٔ دوبارهٔ حکم در UI", () => {
    expect(BENCH).toMatch(/ROW_TONE\[row\.status\]/);
    expect(BENCH).toMatch(/TONE_BADGE\[item\.tone\]/);
    expect(BENCH).toMatch(/item\.accepted \? "پذیرفته" : "رد شد"/);
    expect(BENCH).not.toMatch(/code === "valid"|\.verdict\b/);
  });
  it("هر چهار نتیجه نمایش دارد و «معتبر» نبودنِ پاسخِ نمایش‌داده‌نشده و «ارجاع هست ≠ جمله نتیجه می‌شود» گفته می‌شود", () => {
    for (const k of ['"nothing-to-audit"', "pass:", "drifted:", "fail:"]) expect(BENCH, k).toContain(k);
    expect(BENCH).toContain("این «معتبر» بودن نیست");
    expect(BENCH).toContain("نه اینکه جمله‌های پاسخ از آن‌ها نتیجه می‌شود");
    expect(BENCH).toContain("این پاسخ نباید به کاربر نمایش داده شود");
    expect(BENCH).toContain("okWithoutQuote");
    expect(BENCH).toContain("بدونِ سنجشِ نقل‌قول");
  });
  it("تازگیِ ADR-0088: prepared فقط با [activeJson]؛ deferred فقط برای ورودیِ پاسخ؛ بی‌تایمر", () => {
    expect(BENCH.match(/prepareCorpus\(/g)).toHaveLength(1);
    expect(BENCH).toMatch(/useMemo\(\(\) => prepareCorpus\(activeJson\), \[activeJson\]\)/);
    expect(BENCH).toMatch(/useDeferredValue\(answerJson\)/);
    expect(BENCH.match(/useDeferredValue\(/g)).toHaveLength(1);
    expect(BENCH).toContain("const stale = deferredAnswer !== answerJson;");
    expect(BENCH).toMatch(/\{stale && \(\s*<p role="status" data-testid="stale-note"/);
    expect(BENCH).toMatch(/<Result audit=\{outcome\.value\} stale=\{stale\} \/>/);
    expect(BENCH).toContain("aria-busy={stale}");
    expect(BENCH).toMatch(/\[activeJson, prepared, jalaliDate, deferredAnswer, allowUnverified\]/);
    for (const re of [/setTimeout/, /setInterval/, /requestAnimationFrame/, /debounce/i]) expect(BENCH, String(re)).not.toMatch(re);
  });
});

describe("answer · فایل‌های قفل‌شده دست‌نخورده‌اند", () => {
  it("میزهای پیشین و مدلِ ارجاع به بازرس وابسته نیستند", () => {
    for (const f of ["src/app/citations/workbench.tsx", "src/app/citations/claims/claims-workbench.tsx", "src/app/citations/claims-view.ts", "src/app/citations/check-view.ts", "src/app/citations/page.tsx", "src/app/citations/claims/page.tsx"]) {
      expect(read(f), f).not.toMatch(/answer-audit|answer-workbench|\/citations\/answer/);
    }
  });
  it("هیچ ماژول/ثبت‌نام/پایگاهی به رابط وابسته نشده است", () => {
    for (const f of ["src/modules/registry.ts"]) expect(read(f)).not.toMatch(/citations\/answer|answer-audit/);
    expect(exists("src/db/schema.ts") ? read("src/db/schema.ts") : "").not.toMatch(/answer-audit/);
  });
});

describe("answer · مستندات", () => {
  it("ADR-0090 تصمیم‌ها و محدودیت‌ها را می‌گوید", () => {
    const adr = read("docs/adr/0090-citations-answer-audit.md");
    for (const w of ["fail", "drifted", "nothing-to-audit", "quotes", "parity", "asOf", "محدودیت‌های صادقانه", "ai-orchestrator", "نه اینکه جمله از آن ماده نتیجه می‌شود"]) expect(adr, w).toContain(w);
  });
  it("مستنداتِ زنده صفحه را می‌شناسند", () => {
    expect(read("AGENTS.md")).toContain("/citations/answer");
    expect(read("AGENTS.md")).toContain("ADR-0090");
    expect(read("docs/known-pitfalls.md")).toContain("/citations/answer");
    expect(exists("docs/tasks/0087-citations-answer-audit.md")).toBe(true);
  });
});
