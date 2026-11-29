/**
 * قراردادهای نامرئیِ صفحهٔ `/citations` (ADR-0086) که آزمونِ واحدِ مدلِ نمایش نمی‌بیند (کامپوننت `.tsx` در Vitest اجرا نمی‌شود):
 *  ۱) صفحه و ناوبری وصل‌اند و «امروز» در هر درخواست محاسبه می‌شود؛
 *  ۲) میز فقط در مرورگر و فقط از مدلِ نمایش می‌خواند: بی‌شبکه، بی‌ذخیره‌سازی، بی‌HTMLِ خام، بی‌env؛ حالتِ «تأییدنشده» پیش‌فرض خاموش؛
 *  ۳) مدلِ نمایش فقط رابط‌های عمومیِ چهار ماژول را می‌خواند (بی‌پایگاه، بی‌ساعت، بی‌I/O، بی‌ماده/قانونِ ثابت)؛
 *  ۴) هر رنگِ سبز فقط از `accepted` می‌آید (در UI شرطِ `tone`/`accepted` از مدل می‌آید، نه محاسبهٔ دوباره)؛
 *  ۵) مستندات (ADR، task، ریسک، خطاهای شناخته‌شده، AGENTS) هستند.
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const stripComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/.*$/gm, "");

const PAGE = stripComments(read("src/app/citations/page.tsx"));
const BENCH = stripComments(read("src/app/citations/workbench.tsx"));
const MODEL = stripComments(read("src/app/citations/check-view.ts"));
const NAV = read("src/app/_components/site-nav.tsx");

describe("citations · صفحه و ناوبری", () => {
  it("فایل‌های صفحه هستند و صفحه «امروز» را در هر درخواست حساب می‌کند", () => {
    for (const f of ["page.tsx", "workbench.tsx", "check-view.ts", "check-view.test.ts"]) expect(existsSync(new URL(`../src/app/citations/${f}`, import.meta.url)), f).toBe(true);
    expect(PAGE).toMatch(/export const dynamic = "force-dynamic"/);
    expect(PAGE).toContain("jalaliFromInstant(new Date())");
    expect(PAGE).toContain("<CitationsWorkbench");
  });
  it("پیوندِ ناوبری یک‌بار و با برچسبِ فارسی هست", () => {
    expect(NAV.match(/href: "\/citations"/g)).toHaveLength(1);
    expect(NAV).toContain("راستی‌آزمایی ارجاع");
    const hrefs = [...NAV.matchAll(/href: "([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
  it("صفحه می‌گوید پایگاهِ پیش‌فرض ساختگی است", () => {
    expect(read("src/app/citations/page.tsx")).toContain("ساختگی");
    expect(read("src/app/citations/workbench.tsx")).toContain("ساختگی");
  });
});

describe("citations · میزِ کلاینت", () => {
  it("کلاینتی است و فقط از مدلِ نمایش و رابط‌های عمومی import می‌کند", () => {
    expect(read("src/app/citations/workbench.tsx").trimStart().startsWith('"use client"')).toBe(true);
    const imports = [...BENCH.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    expect(imports.sort()).toEqual(["../_components/ui", "./check-view", "@/modules/legal-kb-schema", "@/modules/persian-text", "react"].sort());
    expect(BENCH).toContain("runCheck(");
    expect(BENCH).not.toMatch(/checkText|verifyCitation|redactRejected/);
  });
  it("بی‌شبکه، بی‌ذخیره‌سازی، بی‌HTMLِ خام، بی‌env", () => {
    for (const re of [/\bfetch\(/, /XMLHttpRequest/, /sendBeacon/, /WebSocket/, /localStorage/, /sessionStorage/, /indexedDB/, /document\.cookie/, /dangerouslySetInnerHTML/, /innerHTML/, /process\.env/, /console\./]) {
      expect(BENCH, String(re)).not.toMatch(re);
    }
  });
  it("حالتِ «تأییدنشده هم بپذیر» پیش‌فرض خاموش است و هشدارِ صریح دارد", () => {
    expect(BENCH).toMatch(/\[allowUnverified, setAllowUnverified\] = useState\(false\)/);
    expect(BENCH).toContain("حالتِ بازبینیِ داخلی");
  });
  it("رنگ/نتیجه از مدل می‌آید: بدونِ محاسبهٔ دوبارهٔ پذیرش در UI", () => {
    expect(BENCH).toMatch(/TONE_MARK\[s\.item\.tone\]/);
    expect(BENCH).toMatch(/item\.accepted \? "پذیرفته" : "رد شد"/);
    expect(BENCH).not.toMatch(/code === "valid"|\.verdict\b/);
  });
  it("حالتِ «بی‌ارجاع» با «همه معتبر» یکی نشان داده نمی‌شود", () => {
    expect(BENCH).toContain('summary === "none"');
    expect(BENCH).toContain("به‌معنی درست‌بودنِ متن نیست");
  });
});

describe("citations · مدلِ نمایش", () => {
  it("فقط چهار ماژول (رابط عمومی) را می‌خواند؛ بی‌I/O، بی‌ساعت، بی‌env", () => {
    const imports = [...MODEL.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    expect(imports.sort()).toEqual(["@/modules/citation-verifier", "@/modules/jalali-date", "@/modules/legal-kb-schema", "@/modules/shared-types"].sort());
    for (const re of [/@\/db/, /node:/, /\bfetch\(/, /process\./, /Date\.now|new Date\(/, /Math\.random/, /console\./, /\bthrow\b/, /\.stack\b/]) {
      expect(MODEL, String(re)).not.toMatch(re);
    }
  });
  it("هیچ نامِ قانون/ماده‌ای از خودش ندارد (فقط ورودی)", () => {
    expect(MODEL).not.toMatch(/قانون مدنی|قانون مجازات|آیین دادرسی|تجارت|اساسی/);
    expect(MODEL).not.toMatch(/documentId:\s*"/);
  });
  it("برچسب‌ها Record کامل روی نوع‌های ماژول‌اند (افزودنِ حکمِ تازه در کامپایل می‌شکند)", () => {
    expect(MODEL).toMatch(/VERDICT_LABEL: Readonly<Record<VerdictCode, string>>/);
    expect(MODEL).toMatch(/MENTION_STATUS_LABEL: Readonly<Record<MentionStatus, string>>/);
  });
  it("کمربندهای ایمنی در جایشان‌اند: بخش‌بندیِ اثبات‌پذیر، بازبررسیِ پاک‌سازی‌شده، پذیرش با دو شاهد", () => {
    expect(MODEL).toContain("text.slice(start, end) !== mt");
    expect(MODEL).toMatch(/engine\.checkText\(index, redacted\.value/);
    expect(MODEL).toContain("c.accepted && verdict.accepted");
  });
});

describe("citations · مستندات", () => {
  it("ADR-0086 تصمیم‌ها و محدودیت‌ها را می‌گوید", () => {
    const adr = read("docs/adr/0086-citations-workbench.md");
    for (const k of ["ADR-0011", "check-view.ts", "none", "allowUnverified", "کمربند", "ساختگی", "extractMentions", "گام بعد"]) expect(adr, k).toContain(k);
    expect(existsSync(new URL("../docs/tasks/0083-citations-workbench.md", import.meta.url))).toBe(true);
  });
  it("مستنداتِ زنده صفحه را می‌شناسند", () => {
    expect(read("AGENTS.md")).toContain("/citations");
    expect(read("docs/known-pitfalls.md")).toContain("ADR-0086");
  });
});
