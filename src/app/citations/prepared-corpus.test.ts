/**
 * کشِ «پایگاهِ آماده» در میزِ `/citations` (ADR-0088).
 * ادعای اصلی: `prepared` فقط **راهنمای کش** است؛ با آن یا بی‌آن، `runCheck` برای یک ورودی دقیقاً یک نتیجه می‌دهد،
 * و پایگاهِ آمادهٔ نامربوط هرگز نتیجه را عوض نمی‌کند (به‌ویژه هرگز JSONِ نامعتبر را «معتبر» نشان نمی‌دهد).
 * مرجعِ مستقل = همان `runCheck` بی‌کش.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { FICTIONAL_SAMPLE_CORPUS } from "@/modules/legal-kb-schema";
import { MAX_CHECK_TEXT_CHARS, prepareCorpus, runCheck, type CheckInput } from "./check-view";

const SAMPLE_JSON = JSON.stringify(FICTIONAL_SAMPLE_CORPUS);
/** پایگاهِ معتبر ولی بدونِ هیچ سند: همهٔ ارجاع‌ها باید رد شوند (برخلافِ نمونه). */
const EMPTY_DOCS_JSON = JSON.stringify({ ...FICTIONAL_SAMPLE_CORPUS, documents: [], relations: [], rulings: [] });
const BROKEN_JSON = '{"documents": [ {"id": "x"';
const INVALID_SHAPE_JSON = JSON.stringify({ documents: [{ id: "BAD ID", kind: "nope" }] });

const TEXT =
  "طبق ماده ۲ قانون نمونه مهلت ثابت است و بنا بر ماده ۱ قانون نمونه نیز چنین است؛ ماده ۹ قانون نمونه هم این را تأیید می‌کند. " +
  "همچنین ماده ۱۰ آمده است و تبصره ۱ ماده ۲ قانون نمونه استثنا را بیان می‌کند.";

const base = (over: Partial<CheckInput> = {}): CheckInput => ({
  corpusJson: SAMPLE_JSON,
  jalaliDate: "1404/05/10",
  text: TEXT,
  allowUnverified: false,
  defaultDocumentId: "",
  ...over,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("prepareCorpus", () => {
  it("JSONِ مبدأ را عیناً نگه می‌دارد و برای پایگاهِ معتبر ایندکس می‌دهد", () => {
    const p = prepareCorpus(SAMPLE_JSON);
    expect(p.json).toBe(SAMPLE_JSON);
    expect(p.index.ok).toBe(true);
  });
  it("برای JSONِ شکسته/نامعتبر خطا (نه پرتاب) می‌دهد و مسائل را نگه می‌دارد", () => {
    for (const json of [BROKEN_JSON, INVALID_SHAPE_JSON, "", "null", "[]"]) {
      const p = prepareCorpus(json);
      expect(p.json).toBe(json);
      expect(p.index.ok, json).toBe(false);
      if (!p.index.ok) expect(p.index.error.length).toBeGreaterThan(0);
    }
  });
});

describe("runCheck با prepared ≡ بی‌prepared", () => {
  it("یک سناریوی آمیخته: نتیجهٔ یکسان (عمیق)", () => {
    const plain = runCheck(base());
    const cached = runCheck(base({ prepared: prepareCorpus(SAMPLE_JSON) }));
    expect(plain.ok).toBe(true);
    expect(cached).toEqual(plain);
  });

  it("۲۰۰ ترکیبِ تعیینیِ تصادفی (پایگاه × متن × تاریخ × گزینه‌ها) یکسان‌اند", () => {
    let seed = 20261231;
    const rnd = (n: number): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed % n;
    };
    const corpora = [SAMPLE_JSON, EMPTY_DOCS_JSON, BROKEN_JSON, INVALID_SHAPE_JSON];
    const pieces = ["ماده ۲ قانون نمونه", "ماده ۱ قانون نمونه", "ماده ۹ قانون نمونه", "ماده ۱۰", "تبصره ۱ ماده ۲ قانون نمونه", "ماده ۲ مکرر قانون نمونه", "متنِ بی‌ارجاع", "ماده ده", " و ", "؛ "];
    const dates = ["1404/05/10", "1380/01/01", "1395/06/15", "1410/01/01", "نادرست", "1404/13/40"];
    const docs = ["", "sample-law", "  sample-single-act  ", "no-such-doc"];
    for (let k = 0; k < 200; k++) {
      const corpusJson = corpora[rnd(corpora.length)]!;
      const text = Array.from({ length: 1 + rnd(7) }, () => pieces[rnd(pieces.length)]!).join(" ");
      const input = base({ corpusJson, text, jalaliDate: dates[rnd(dates.length)]!, allowUnverified: rnd(2) === 1, defaultDocumentId: docs[rnd(docs.length)]! });
      const plain = runCheck(input);
      const cached = runCheck({ ...input, prepared: prepareCorpus(corpusJson) });
      expect(cached, `k=${k}`).toEqual(plain);
    }
  });

  it("بازاستفاده از یک پایگاهِ آماده برای متن‌های پیاپی چیزی را آلوده نمی‌کند (ایندکس تغییر نمی‌کند)", () => {
    const prepared = prepareCorpus(SAMPLE_JSON);
    const texts = [TEXT, "ماده ۲ قانون نمونه", "ماده ۹ قانون نمونه و ماده ۹ قانون نمونه", "", TEXT];
    const first = texts.map((text) => runCheck(base({ text, prepared })));
    const again = texts.map((text) => runCheck(base({ text, prepared })));
    const fresh = texts.map((text) => runCheck(base({ text })));
    expect(again).toEqual(first);
    expect(first).toEqual(fresh);
    expect(first[0]).toEqual(first[4]);
  });

  it("ورودیِ بیش از سقف و تاریخِ نادرست با prepared همان خطا را می‌دهند", () => {
    const prepared = prepareCorpus(SAMPLE_JSON);
    const longText = "ا".repeat(MAX_CHECK_TEXT_CHARS + 1);
    expect(runCheck(base({ text: longText, prepared }))).toEqual(runCheck(base({ text: longText })));
    expect(runCheck(base({ jalaliDate: "نادرست", prepared }))).toEqual(runCheck(base({ jalaliDate: "نادرست" })));
    const lf = runCheck(base({ text: longText, prepared }));
    expect(!lf.ok && lf.error.kind).toBe("input");
  });

  it("`prepared: undefined` صریح مثلِ نبودنش است", () => {
    expect(runCheck(base({ prepared: undefined }))).toEqual(runCheck(base()));
  });
});

describe("شکست‌به‌سمت‌ایمنی: پایگاهِ آمادهٔ نامربوط نادیده گرفته می‌شود", () => {
  it("prepared از پایگاهِ A و corpusJson از B ⇒ حکمِ B (نه A)", () => {
    const withSample = runCheck(base());
    const emptyPlain = runCheck(base({ corpusJson: EMPTY_DOCS_JSON }));
    const mismatched = runCheck(base({ corpusJson: EMPTY_DOCS_JSON, prepared: prepareCorpus(SAMPLE_JSON) }));
    expect(mismatched).toEqual(emptyPlain);
    expect(mismatched).not.toEqual(withSample);
    // پایگاهِ بی‌سند هیچ ارجاعی را نمی‌پذیرد؛ نمونه چند ارجاع را می‌پذیرد.
    expect(emptyPlain.ok && emptyPlain.value.counts.accepted).toBe(0);
    expect(withSample.ok && withSample.value.counts.accepted).toBeGreaterThan(0);
  });

  it("پایگاهِ آمادهٔ معتبر هرگز JSONِ نامعتبرِ کنونی را پنهان نمی‌کند", () => {
    for (const bad of [BROKEN_JSON, INVALID_SHAPE_JSON, ""]) {
      const r = runCheck(base({ corpusJson: bad, prepared: prepareCorpus(SAMPLE_JSON) }));
      expect(r.ok, bad).toBe(false);
      expect(!r.ok && r.error.kind).toBe("corpus");
      expect(r).toEqual(runCheck(base({ corpusJson: bad })));
    }
  });

  it("تفاوتِ حتی یک نویسه (فاصلهٔ پایانی) کش را باطل می‌کند", () => {
    const prepared = prepareCorpus(SAMPLE_JSON);
    const spy = vi.spyOn(JSON, "parse");
    runCheck(base({ corpusJson: `${SAMPLE_JSON} `, prepared }));
    expect(spy).toHaveBeenCalled();
  });
});

describe("کش واقعاً از پارسِ دوباره جلوگیری می‌کند (شمارش، نه زمان‌سنجی)", () => {
  it("با prepared منطبق: صفر بار JSON.parse؛ بی‌آن: دست‌کم یک‌بار", () => {
    const prepared = prepareCorpus(SAMPLE_JSON);
    const spy = vi.spyOn(JSON, "parse");
    for (const text of [TEXT, "ماده ۲ قانون نمونه", "ماده ۹ قانون نمونه"]) runCheck(base({ text, prepared }));
    expect(spy).toHaveBeenCalledTimes(0);
    runCheck(base());
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it("پایگاهِ نامعتبرِ آماده هم دوباره پارس نمی‌شود و همان خطا برمی‌گردد", () => {
    const prepared = prepareCorpus(INVALID_SHAPE_JSON);
    const spy = vi.spyOn(JSON, "parse");
    const a = runCheck(base({ corpusJson: INVALID_SHAPE_JSON, prepared }));
    const b = runCheck(base({ corpusJson: INVALID_SHAPE_JSON, text: "متنِ دیگر", prepared }));
    expect(spy).toHaveBeenCalledTimes(0);
    expect(!a.ok && a.error.kind).toBe("corpus");
    expect(!b.ok && b.error.kind).toBe("corpus");
  });
});
