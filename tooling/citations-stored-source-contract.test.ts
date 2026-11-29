/**
 * قراردادهای نامرئیِ منبعِ «پایگاهِ ذخیره‌شده» در `/citations` (ADR-0087) که آزمونِ واحد نمی‌بیند:
 *  ۱) سرور فقط می‌خواند: بی‌مهاجرت، بی‌درج، بی‌تأیید/اصلاح، بی‌نمایه‌سازی؛ بی‌env مستقیم؛ لاگ فقط کدِ بسته؛
 *  ۲) `@/db` فقط پویا و در `try/catch` import می‌شود (نبودِ اتصال صفحه را نمی‌اندازد)؛
 *  ۳) پیش‌فرضِ میز همچنان نمونهٔ ساختگی است و پایگاهِ ذخیره‌شده فقط با کنشِ صریح و فقط در حالتِ `ready` فعال می‌شود؛
 *  ۴) نتیجه همیشه برچسبِ منبع دارد؛ JSONِ پایگاه در DOM نمایش داده نمی‌شود؛
 *  ۵) قفل‌های ADR-0086 (importهای میز، بی‌fetch) دست‌نخورده می‌مانند و مستندات هستند.
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const stripComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/.*$/gm, "");
const importsOf = (src: string): string[] => [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1] as string).sort();

const STORED = stripComments(read("src/app/citations/stored-corpus.ts"));
const SOURCE = stripComments(read("src/app/citations/stored-corpus-source.ts"));
const PAGE = stripComments(read("src/app/citations/page.tsx"));
const BENCH = stripComments(read("src/app/citations/workbench.tsx"));
const MODEL = stripComments(read("src/app/citations/check-view.ts"));

const WRITE_API = /\.(migrate|migrateSearch|insertCorpus|insertIncremental|markVerified|revokeVerification|correctVersion|reindexSearch)\b|\bmigrate\(|\binsertCorpus\(|\bmarkVerified\(|\brevokeVerification\(|\bcorrectVersion\(|\breindexSearch\(/;

describe("citations-stored · سرور فقط می‌خواند", () => {
  it("فایل‌ها هستند و هیچ‌کدام کلاینتی نیستند", () => {
    for (const f of ["stored-corpus.ts", "stored-corpus.test.ts", "stored-corpus-source.ts"]) expect(existsSync(new URL(`../src/app/citations/${f}`, import.meta.url)), f).toBe(true);
    expect(read("src/app/citations/stored-corpus.ts")).not.toMatch(/"use client"/);
    expect(read("src/app/citations/stored-corpus-source.ts")).not.toMatch(/"use client"/);
    expect(read("src/app/citations/page.tsx")).not.toMatch(/"use client"/);
  });
  it("`stored-corpus.ts`: فقط چند import مجاز؛ فقط readCorpus؛ بی‌نوشتن، بی‌env، بی‌لاگ، بی‌@/db", () => {
    expect(importsOf(STORED)).toEqual(["./check-view", "@/modules/legal-kb-schema", "@/modules/legal-kb-store", "node:crypto"].sort());
    expect(STORED).toMatch(/import type \{ KbStore \} from "@\/modules\/legal-kb-store"/);
    expect(STORED).toMatch(/Pick<KbStore, "readCorpus">/);
    expect(STORED).toContain("reader.readCorpus()");
    expect(STORED).not.toMatch(WRITE_API);
    for (const re of [/@\/db/, /process\./, /console\./, /\bfetch\(/, /Math\.random/, /Date\.now|new Date\(/]) expect(STORED, String(re)).not.toMatch(re);
  });
  it("`stored-corpus.ts`: کمربندها در جایشان‌اند (مهلت، سقف، بازاعتبارسنجیِ JSON، شمارشِ دوباره، بی‌پیامِ خام)", () => {
    expect(STORED).toContain("withTimeout(reader.readCorpus(), timeoutMs)");
    expect(STORED).toContain("if (bytes > maxBytes)");
    expect(STORED).toContain("loadCorpusFromJson(json)");
    expect(STORED).toContain("again.verifiedVersions !== counts.verifiedVersions");
    expect(STORED).not.toMatch(/error\.message|\.issues|\.stack\b/);
  });
  it("`stored-corpus-source.ts`: @/db فقط پویا و در try/catch؛ بی‌نوشتن؛ بی‌env؛ لاگ فقط {scope,type,code}", () => {
    expect(importsOf(SOURCE)).toEqual(["./check-view", "./stored-corpus", "@/modules/legal-kb-store"].sort());
    expect(SOURCE).not.toMatch(/from "@\/db"/);
    expect(SOURCE).toMatch(/try \{\s*db = \(await import\("@\/db"\)\)\.db;\s*\} catch \{/);
    expect(SOURCE).not.toMatch(WRITE_API);
    expect(SOURCE).not.toMatch(/process\./);
    const logs = [...SOURCE.matchAll(/console\.(\w+)\(/g)].map((m) => m[1]);
    expect(logs).toEqual(["error"]);
    expect(SOURCE).toContain('JSON.stringify({ scope: "citations", type: "citations.stored-corpus.unavailable", code: state.code })');
  });
  it("صفحه: غیرهمگام، در هر درخواست، حالتِ سرور را به میز می‌دهد و هنوز «ساختگی» می‌گوید", () => {
    expect(PAGE).toMatch(/export default async function CitationsPage/);
    expect(PAGE).toContain("await getStoredCorpusState()");
    expect(PAGE).toContain("stored={stored}");
    expect(PAGE).toMatch(/export const dynamic = "force-dynamic"/);
    expect(read("src/app/citations/page.tsx")).toContain("ساختگی");
    expect(read("src/app/citations/page.tsx")).toContain("هرگز نوشته یا مهاجرت نمی‌شود");
  });
});

describe("citations-stored · میز", () => {
  it("پیش‌فرض نمونهٔ ساختگی است؛ پایگاهِ ذخیره‌شده فقط با کنشِ صریح و فقط در حالتِ ready", () => {
    expect(BENCH).toMatch(/useState<SourceChoice>\("sample"\)/);
    expect(BENCH).toContain('const storedReady = stored !== undefined && stored.kind === "ready" ? stored : null;');
    expect(BENCH).toContain('const usingStored = source === "stored" && storedReady !== null;');
    expect(BENCH).toContain("disabled={storedReady === null}");
    expect(BENCH).toContain('onClick={() => setSource("stored")}');
    expect(BENCH.match(/setSource\("stored"\)/g)).toHaveLength(1);
    expect(BENCH).toContain("aria-pressed={usingStored}");
  });
  it("هر نتیجه برچسبِ منبع دارد و پایگاهِ ذخیره‌شده با اثرِ انگشت نشان داده می‌شود", () => {
    expect(BENCH).toContain('data-testid="source-tag"');
    expect(BENCH).toContain("پایگاهِ ذخیره‌شده · اثرِ انگشت ${storedReady.fingerprint}");
    expect(BENCH).toContain("نمونهٔ ساختگی — بدونِ ارزشِ حقوقی");
    expect(BENCH).toContain("JSON دستی — تأییدنشده");
  });
  it("JSONِ پایگاهِ ذخیره‌شده فقط به runCheck می‌رود، هرگز در DOM چاپ نمی‌شود", () => {
    expect([...BENCH.matchAll(/storedReady\.json|stored\.json/g)]).toHaveLength(1);
    expect(BENCH).toContain("const activeJson = usingStored ? storedReady.json : corpusJson;");
    expect(BENCH).toContain("runCheck({ corpusJson: activeJson,");
    expect(BENCH).not.toMatch(/\{storedReady\.json\}|\{stored\.json\}|value=\{activeJson\}/);
  });
  it("قفل‌های ADR-0086 دست‌نخورده: importهای میز و بی‌شبکه", () => {
    expect(importsOf(BENCH)).toEqual(["../_components/ui", "./check-view", "@/modules/legal-kb-schema", "@/modules/persian-text", "react"].sort());
    for (const re of [/\bfetch\(/, /localStorage/, /sessionStorage/, /innerHTML/, /process\.env/, /console\./]) expect(BENCH, String(re)).not.toMatch(re);
  });
});

describe("citations-stored · مدلِ نمایش و مستندات", () => {
  it("برچسبِ شکست Record کامل است و سقفِ اندازه یک‌جا", () => {
    expect(MODEL).toMatch(/STORED_FAILURE_LABEL: Readonly<Record<StoredFailureCode, string>>/);
    expect(MODEL.match(/MAX_STORED_JSON_BYTES = /g)).toHaveLength(1);
    expect(importsOf(MODEL)).toEqual(["@/modules/citation-verifier", "@/modules/jalali-date", "@/modules/legal-kb-schema", "@/modules/shared-types"].sort());
  });
  it("ADR-0087 تصمیم‌ها و محدودیت‌ها را می‌گوید و بقیهٔ مستندات هستند", () => {
    const adr = read("docs/adr/0087-citations-stored-source.md");
    for (const k of ["readCorpus", "ADR-0086", "not-migrated", "too-large", "اثرِ انگشت", "allowUnverified", "ساختگی", "گام بعد", "Route Handler"]) expect(adr, k).toContain(k);
    expect(existsSync(new URL("../docs/tasks/0084-citations-stored-source.md", import.meta.url))).toBe(true);
    expect(read("AGENTS.md")).toContain("ADR-0087");
    expect(read("docs/known-pitfalls.md")).toContain("ADR-0087");
  });
});
