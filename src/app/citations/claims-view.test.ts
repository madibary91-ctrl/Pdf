/**
 * آزمون‌های مدلِ نمایشِ «ارجاعِ ساختاریافته» (ADR-0089). همهٔ دادهٔ حقوقی ساختگی است (`FICTIONAL_SAMPLE_CORPUS`)؛ هیچ حکمِ حقوقیِ مرجعی اینجا ادعا نمی‌شود،
 * فقط رفتارِ مدلِ نمایش در برابرِ حکم‌های خودِ ماژول (که خودش آزمون‌های جدا دارد) سنجیده می‌شود.
 */
import { describe, expect, it } from "vitest";
import { verifyCitation, verifyCitations, type CitationClaim } from "@/modules/citation-verifier";
import { FICTIONAL_SAMPLE_CORPUS } from "@/modules/legal-kb-schema";
import { indexFromJson, jalaliTextToIso, prepareCorpus } from "./check-view";
import { SAMPLE_CLAIMS, SAMPLE_CLAIMS_JSON } from "./claims-sample";
import {
  DISPLAY_QUOTE_CHARS,
  MAX_CLAIMS,
  MAX_CLAIMS_JSON_CHARS,
  MAX_CLAIM_QUOTE_CHARS,
  buildClaimsView,
  describeRef,
  readClaim,
  runClaimsCheck,
  type ClaimsEngine,
  type ClaimsView,
} from "./claims-view";

const CORPUS_JSON = JSON.stringify(FICTIONAL_SAMPLE_CORPUS);
const DATE = "1404/05/10"; // همهٔ نسخه‌های بازِ نمونه در این روز معتبرند
const idx = (() => {
  const r = indexFromJson(CORPUS_JSON);
  if (!r.ok) throw new Error("corpus");
  return r.value;
})();
const ISO = "2025-08-01";

const run = (claims: unknown, allowUnverified = false, date = DATE) =>
  runClaimsCheck({ corpusJson: CORPUS_JSON, jalaliDate: date, claimsJson: typeof claims === "string" ? claims : JSON.stringify(claims), allowUnverified });
const okView = (claims: unknown, allowUnverified = false): ClaimsView => {
  const r = run(claims, allowUnverified);
  if (!r.ok) throw new Error(`unexpected failure: ${JSON.stringify(r.error)}`);
  return r.value;
};
const failure = (claims: unknown) => {
  const r = run(claims);
  if (r.ok) throw new Error("expected failure");
  return r.error;
};

const A2 = { ref: { documentId: "sample-law", article: "2", subpart: null } };

describe("readClaim · مرزِ ورودی", () => {
  it("شکلِ درست ⇒ ادعای متعارف (subpart نبود ⇒ null؛ quote نبود ⇒ بی‌کلیدِ quote)", () => {
    expect(readClaim({ ref: { documentId: "d", article: "1" } })).toEqual({ ok: true, claim: { ref: { documentId: "d", article: "1", subpart: null } } });
    expect(readClaim({ ref: { documentId: "d", article: "1", subpart: null }, quote: null })).toEqual({ ok: true, claim: { ref: { documentId: "d", article: "1", subpart: null } } });
    expect(readClaim({ ref: { documentId: "d", article: "1", subpart: { kind: "clause", label: "الف" } }, quote: "x" })).toEqual({
      ok: true,
      claim: { ref: { documentId: "d", article: "1", subpart: { kind: "clause", label: "الف" } }, quote: "x" },
    });
  });
  it("کلیدِ ناشناخته در هر سه سطح رد می‌شود (غلطِ املایی نباید یک سنجش را بی‌صدا حذف کند)", () => {
    for (const bad of [
      { ref: { documentId: "d", article: "1" }, qoute: "متن" },
      { ref: { documentId: "d", article: "1", artcle: "2" } },
      { ref: { documentId: "d", article: "1", subpart: { kind: "note", label: "1", lable: "x" } } },
      { ref: { documentId: "d", article: "1" }, extra: 1 },
    ]) {
      const r = readClaim(bad);
      expect(r.ok, JSON.stringify(bad)).toBe(false);
      if (!r.ok) expect(r.problem).toContain("ناشناخته");
    }
  });
  it("نوع‌های نادرست و مقدارهای مرزی رد می‌شوند", () => {
    const base = { documentId: "d", article: "1" };
    const cases: unknown[] = [
      null,
      undefined,
      1,
      "x",
      [],
      [1],
      {},
      { ref: null },
      { ref: [] },
      { ref: { ...base, documentId: "" } },
      { ref: { ...base, documentId: 5 } },
      { ref: { ...base, article: 2 } },
      { ref: { documentId: "d" } },
      { ref: { ...base, subpart: "note" } },
      { ref: { ...base, subpart: [] } },
      { ref: { ...base, subpart: { kind: "item", label: "1" } } },
      { ref: { ...base, subpart: { kind: "note" } } },
      { ref: { ...base, subpart: { kind: "note", label: 1 } } },
      { ref: base, quote: 5 },
      { ref: base, quote: {} },
      { ref: base, quote: "ب".repeat(MAX_CLAIM_QUOTE_CHARS + 1) },
    ];
    for (const c of cases) expect(readClaim(c).ok, JSON.stringify(c)).toBe(false);
    // سقف دقیقاً روی مرز پذیرفته می‌شود
    expect(readClaim({ ref: base, quote: "ب".repeat(MAX_CLAIM_QUOTE_CHARS) }).ok).toBe(true);
  });
  it("کلیدِ «__proto__» در JSON کلیدِ ناشناخته است (آلودگیِ نمونه‌اولیه راه ندارد)", () => {
    const parsed: unknown = JSON.parse('{"ref":{"documentId":"d","article":"1"},"__proto__":{"x":1}}');
    expect(readClaim(parsed).ok).toBe(false);
    expect(({} as Record<string, unknown>)["x"]).toBeUndefined();
  });
  it("ادعای متعارف از هیچ ارجاعِ خام مرجع نمی‌گیرد (کپیِ ریشه‌ای)", () => {
    const raw = { ref: { documentId: "d", article: "1", subpart: { kind: "note", label: "1" } }, quote: "q" };
    const r = readClaim(raw);
    expect(r.ok && r.claim.ref !== raw.ref).toBe(true);
    expect(r.ok && r.claim.ref.subpart !== raw.ref.subpart).toBe(true);
  });
});

describe("describeRef · هرگز نمی‌پرتابد", () => {
  it("نامِ خوانا برای ارجاعِ سالم و «؟» برای مقدارِ نامتنی", () => {
    expect(describeRef(A2)).toBe("sample-law · ماده 2");
    expect(describeRef({ ref: { documentId: "d", article: "1", subpart: { kind: "note", label: "3" } } })).toBe("d · ماده 1 · تبصره 3");
    expect(describeRef({ ref: { documentId: "d", article: "1", subpart: { kind: "clause", label: "الف" } } })).toBe("d · ماده 1 · بند الف");
    expect(describeRef({ ref: { documentId: 1, article: null } })).toBe("؟ · ماده ؟");
  });
  it("ورودیِ نامفهوم و رشتهٔ بسیار بلند کوتاه می‌شود", () => {
    for (const v of [null, undefined, 1, "x", [], {}, { ref: 1 }, { ref: [] }]) expect(describeRef(v)).toBe("(ارجاعِ نامفهوم)");
    expect(describeRef({ ref: { documentId: "x".repeat(10_000), article: "y".repeat(10_000), subpart: { kind: "note", label: "z".repeat(10_000) } } }).length).toBeLessThanOrEqual(121);
  });
});

describe("ورودیِ کلی (JSON) · شکستِ بسته", () => {
  it("JSONِ خراب، غیرِ آرایه، بیش از سقف ⇒ خطای input و هیچ نتیجه‌ای", () => {
    for (const s of ["", "{", "[1,", "undefined", "nope"]) expect(failure(s)).toMatchObject({ kind: "input" });
    for (const s of ["{}", "null", '"x"', "1", "true", JSON.stringify({ claims: [A2] })]) {
      const e = failure(s);
      expect(e).toMatchObject({ kind: "input" });
      expect("message" in e && e.message).toContain("آرایه");
    }
    expect(failure(Array.from({ length: MAX_CLAIMS + 1 }, () => A2))).toMatchObject({ kind: "input" });
    expect(failure(" ".repeat(MAX_CLAIMS_JSON_CHARS + 1))).toMatchObject({ kind: "input" });
  });
  it("دقیقاً روی سقفِ تعداد پذیرفته می‌شود", () => {
    const v = okView(Array.from({ length: MAX_CLAIMS }, () => A2));
    expect(v.counts.total).toBe(MAX_CLAIMS);
    expect(v.counts.accepted).toBe(MAX_CLAIMS);
  });
  it("پیامِ خطای JSON متنِ ثابتِ فارسی است (بی‌نشتِ پیامِ خامِ موتور)", () => {
    const e = failure("{ bad");
    expect("message" in e && e.message).not.toMatch(/Unexpected|position|token/i);
  });
});

describe("فهرستِ تهی ≠ «همه معتبرند»", () => {
  it("[] ⇒ summary none، شمارش صفر، خروجیِ امنِ تهی", () => {
    // خودِ ماژول برای فهرستِ تهی allAccepted:true می‌گوید؛ میز نباید آن را «همه پذیرفته» نشان دهد.
    expect(verifyCitations(idx, [], ISO).allAccepted).toBe(true);
    const v = okView([]);
    expect(v.summary).toBe("none");
    expect(v.counts).toEqual({ total: 0, accepted: 0, rejected: 0, malformedInput: 0, acceptedWithoutQuote: 0 });
    expect(v.items).toEqual([]);
    expect(v.acceptedJson).toBe("[]");
  });
});

describe("نمونهٔ ساختگی · حکمِ هر ردیف", () => {
  it("شش ارجاع، به‌ترتیبِ ورودی، با برچسب و سبز/زردِ درست", () => {
    const v = okView(SAMPLE_CLAIMS);
    expect(v.summary).toBe("has-rejected");
    expect(v.counts).toEqual({ total: 6, accepted: 2, rejected: 4, malformedInput: 1, acceptedWithoutQuote: 1 });
    expect(v.items.map((i) => [i.index, i.accepted, i.tone, i.label, i.quoteChecked])).toEqual([
      [0, true, "ok", "معتبر و تأییدشده", true],
      [1, true, "ok", "معتبر و تأییدشده", false],
      [2, false, "warn", "منبعِ تأییدنشده", false],
      [3, false, "risk", "ماده در پایگاه نیست", false],
      [4, false, "risk", "نقل‌قول نمی‌خواند", true],
      [5, false, "risk", "شکلِ ارجاع نامعتبر", false],
    ]);
    expect(SAMPLE_CLAIMS_JSON).toBe(JSON.stringify(SAMPLE_CLAIMS, null, 2));
  });
  it("حالتِ بازبینیِ داخلی: منبعِ تأییدنشده پذیرفته ولی زرد و برچسب‌دار؛ بقیه عوض نمی‌شوند", () => {
    const v = okView(SAMPLE_CLAIMS, true);
    const third = v.items[2];
    expect(third).toMatchObject({ accepted: true, tone: "warn", unverifiedEvidence: true, label: "منبعِ تأییدنشده" });
    expect(v.items.map((i) => i.accepted)).toEqual([true, true, true, false, false, false]);
    expect(v.counts.accepted).toBe(3);
  });
  it("پیش‌فرضِ ورودی «تأییدنشده را نپذیر» است و آن را خودِ تابع اعمال می‌کند", () => {
    expect(okView([{ ref: { documentId: "sample-law", article: "1", subpart: null } }]).counts.accepted).toBe(0);
  });
  it("غلطِ املاییِ qoute هرگز «پذیرفته» نمی‌شود، حتی وقتی ارجاعِ بدونِ آن پذیرفتنی است", () => {
    expect(okView([A2]).counts.accepted).toBe(1);
    const v = okView([{ ...A2, qoute: "عبارتی که در ماده نیست" }]);
    expect(v.counts.accepted).toBe(0);
    expect(v.items[0]?.detail).toContain("qoute");
    expect(v.acceptedJson).toBe("[]");
  });
});

describe("نقل‌قول", () => {
  it("نقل‌قولِ درست ⇒ quoteChecked و بدونِ هشدارِ «بدونِ نقل‌قول»؛ نبودنش ⇒ شمرده می‌شود", () => {
    const withQuote = okView([{ ...A2, quote: "متن ساختگی ماده ۲" }]);
    expect(withQuote.items[0]).toMatchObject({ accepted: true, quoteChecked: true, quote: "متن ساختگی ماده ۲" });
    expect(withQuote.counts.acceptedWithoutQuote).toBe(0);
    const without = okView([A2, A2, { ...A2, quote: "متن ساختگی ماده ۲" }]);
    expect(without.counts.acceptedWithoutQuote).toBe(2);
  });
  it("quote: null هم «بدونِ نقل‌قول» است؛ رشتهٔ خالی/کوتاه نقل‌قولِ سنجیده‌ای است که رد می‌شود", () => {
    expect(okView([{ ...A2, quote: null }]).items[0]).toMatchObject({ accepted: true, quoteChecked: false, quote: null });
    for (const q of ["", "کوتاه"]) {
      const it = okView([{ ...A2, quote: q }]).items[0];
      expect(it, q).toMatchObject({ accepted: false, quoteChecked: true });
    }
  });
  it("نمایشِ نقل‌قولِ بلند کوتاه می‌شود ولی سنجش روی متنِ کامل است", () => {
    const long = `متن ساختگی ماده ۲ ${"ب".repeat(DISPLAY_QUOTE_CHARS * 2)}`;
    const v = okView([{ ...A2, quote: long }]);
    expect(v.items[0]?.accepted).toBe(false); // کلِ نقل‌قول در متن نیست
    expect((v.items[0]?.quote ?? "").length).toBeLessThanOrEqual(DISPLAY_QUOTE_CHARS + 1);
  });
});

describe("ردیفِ نامعتبر ردیفِ ردشده است، نه افتادن", () => {
  it("ورودیِ آمیخته: شمارِ ردیف‌ها = شمارِ ورودی، ترتیب حفظ، و جایگاه‌ها درست", () => {
    const input = [A2, 5, null, { ref: { documentId: "sample-law", article: "9", subpart: null } }, "x", { ...A2, quote: 1 }, A2];
    const v = okView(input);
    expect(v.items).toHaveLength(input.length);
    expect(v.items.map((i) => i.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(v.items.map((i) => i.accepted)).toEqual([true, false, false, false, false, false, true]);
    expect(v.counts).toMatchObject({ total: 7, accepted: 2, rejected: 5, malformedInput: 4 });
    expect(v.items[1]).toMatchObject({ label: "شکلِ ارجاع نامعتبر", tone: "risk", refText: "(ارجاعِ نامفهوم)" });
    expect(v.items[3]?.label).toBe("ماده در پایگاه نیست");
    expect(JSON.parse(v.acceptedJson)).toHaveLength(2);
  });
  it("ردیفِ نامعتبر نتیجهٔ ردیف‌های سالم را عوض نمی‌کند (استقلالِ ردیف‌ها)", () => {
    const solo = okView([A2]).items[0];
    const mixed = okView([{ junk: true }, A2, [], A2]).items;
    expect(mixed[1]).toEqual({ ...solo, index: 1 });
    expect(mixed[3]).toEqual({ ...solo, index: 3 });
  });
  it("نبودنِ هیچ ردیفِ معتبر هم موتور را با فهرستِ تهی صدا می‌زند و همه رد می‌شوند", () => {
    const v = okView([1, 2, 3]);
    expect(v.summary).toBe("has-rejected");
    expect(v.counts).toMatchObject({ total: 3, accepted: 0, malformedInput: 3 });
  });
});

describe("خروجیِ امن (acceptedJson)", () => {
  it("فقط پذیرفته‌ها، شکلِ متعارف، و به‌تنهایی دوباره کاملاً پذیرفته می‌شود", () => {
    const v = okView(SAMPLE_CLAIMS);
    const parsed = JSON.parse(v.acceptedJson) as CitationClaim[];
    expect(parsed).toHaveLength(v.counts.accepted);
    expect(parsed[0]).toEqual({ ref: { documentId: "sample-law", article: "2", subpart: null }, quote: "متن ساختگی ماده ۲" });
    expect(parsed[1]).toEqual({ ref: { documentId: "sample-law", article: "2", subpart: { kind: "note", label: "1" } } });
    const again = verifyCitations(idx, parsed, ISO);
    expect(again.allAccepted).toBe(true);
    expect(again.verdicts).toHaveLength(parsed.length);
  });
  it("کلیدِ اضافه و ورودیِ خام به خروجی نمی‌رسد", () => {
    const v = okView([{ ...A2, quote: "متن ساختگی ماده ۲" }]);
    expect(Object.keys((JSON.parse(v.acceptedJson) as object[])[0] ?? {}).sort()).toEqual(["quote", "ref"]);
  });
  it("هیچ پذیرفته‌ای ⇒ []", () => {
    expect(okView([{ ref: { documentId: "nope", article: "1", subpart: null } }]).acceptedJson).toBe("[]");
  });
});

describe("کمربندهای ایمنی (موتورِ تزریق‌شده)", () => {
  const real: ClaimsEngine = { verifyCitations };
  const build = (engine: ClaimsEngine, claims: unknown = [A2, A2]) => buildClaimsView(idx, JSON.stringify(claims), ISO, false, engine);

  it("موتورِ واقعی از همین مسیر سبز است (شاهدِ مثبت برای آزمون‌های منفی)", () => {
    expect(build(real).ok).toBe(true);
  });
  it("کمتر/بیشتر بودنِ شمارِ حکم‌ها ⇒ خطای internal، نه نمایش", () => {
    const fewer: ClaimsEngine = { verifyCitations: (i, c, d, p) => verifyCitations(i, c.slice(1), d, p) };
    const r = build(fewer);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.kind).toBe("internal");
    const more: ClaimsEngine = { verifyCitations: (i, c, d, p) => verifyCitations(i, [...c, ...c], d, p) };
    expect(build(more).ok).toBe(false);
  });
  it("گزارشی که حکم را «پذیرفته» می‌داند ولی در فهرستِ accepted نیست ⇒ ردیف پذیرفته نمی‌شود", () => {
    const lying: ClaimsEngine = {
      verifyCitations: (i, c, d, p) => {
        const r = verifyCitations(i, c, d, p);
        return { ...r, accepted: [], rejected: r.verdicts, allAccepted: false };
      },
    };
    // شمارش می‌خواند (۰ + ۲ = ۲) ولی شاهدِ دوم نیست ⇒ هیچ ردیفی پذیرفته نیست
    const r = build(lying);
    expect(r.ok && r.value.counts.accepted).toBe(0);
    expect(r.ok && r.value.acceptedJson).toBe("[]");
  });
  it("بازبررسیِ خروجیِ امن که ردی دارد ⇒ internal (ناپایداریِ موتور هرگز سبز نمایش داده نمی‌شود)", () => {
    let calls = 0;
    const flaky: ClaimsEngine = {
      verifyCitations: (i, c, d, p) => {
        calls += 1;
        return calls === 1 ? verifyCitations(i, c, d, p) : verifyCitations(i, c, "1900-01-01", p);
      },
    };
    const r = build(flaky);
    expect(calls).toBe(2);
    expect(!r.ok && r.error.kind).toBe("internal");
  });
  it("وقتی هیچ پذیرفته‌ای نیست بازبررسی لازم نیست (یک بار صدا)", () => {
    let calls = 0;
    const counting: ClaimsEngine = { verifyCitations: (...a) => (calls += 1, verifyCitations(...a)) };
    build(counting, [{ ref: { documentId: "nope", article: "1", subpart: null } }]);
    expect(calls).toBe(1);
  });
});

describe("هم‌ارزی با خودِ ماژول (۲۰۰ ترکیبِ تعیینی)", () => {
  // مولدِ شبه‌تصادفیِ تعیینی (بی‌Math.random تا اجرا قابل‌بازتولید باشد).
  let seed = 20_270_101;
  const rnd = (n: number): number => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed % n;
  };
  const pick = <T,>(xs: readonly T[]): T => xs[rnd(xs.length)] as T;
  const docs = ["sample-law", "sample-law", "sample-law", "sample-single-act", "sample-regulation", "ghost"];
  const articles = ["2", "2", "2", "1", "2 مکرر", "واحده", "9", ""];
  const subs: readonly unknown[] = [null, null, undefined, undefined, { kind: "note", label: "1" }, { kind: "clause", label: "الف" }, { kind: "clause", label: "ز" }];
  const quotes: readonly unknown[] = [undefined, undefined, undefined, null, "متن ساختگی ماده ۲", "متن ساختگی ماده ۲", "عبارتِ ناموجودِ بلند", "", 7];
  const dates = ["1380/01/01", "1390/06/01", "1395/01/01", "1404/05/10", "1410/01/01"];

  const genClaim = (): unknown => {
    const r = rnd(10);
    if (r === 0) return pick([null, 3, "x", [], {}, { ref: 1 }]);
    const o: Record<string, unknown> = { ref: { documentId: pick(docs), article: pick(articles) } };
    const sub = pick(subs);
    if (sub !== undefined) (o["ref"] as Record<string, unknown>)["subpart"] = sub;
    const q = pick(quotes);
    if (q !== undefined) o["quote"] = q;
    if (r === 1) o["qoute"] = "x";
    return o;
  };

  it("هر ردیفِ سالم همان حکمِ verifyCitation را می‌گیرد؛ پذیرفته ⇒ ماژول هم پذیرفته؛ ردیفِ ناسالم هرگز پذیرفته نیست", () => {
    let acceptedTotal = 0;
    let rejectedTotal = 0;
    for (let t = 0; t < 200; t += 1) {
      const n = rnd(6);
      const raws = Array.from({ length: n }, genClaim);
      const date = pick(dates);
      const allow = rnd(2) === 0;
      const isoR = jalaliTextToIso(date);
      expect(isoR.ok).toBe(true);
      const iso = isoR.ok ? isoR.value : "";
      const r = run(raws, allow, date);
      expect(r.ok, `t=${t}`).toBe(true);
      if (!r.ok) continue;
      expect(r.value.items).toHaveLength(n);
      raws.forEach((raw, i) => {
        const item = r.value.items[i];
        const read = readClaim(raw);
        if (!read.ok) {
          expect(item?.accepted, `t=${t} i=${i} (ناسالم)`).toBe(false);
          rejectedTotal += 1;
          return;
        }
        const direct = verifyCitation(idx, read.claim, iso, { allowUnverified: allow });
        expect(item?.accepted, `t=${t} i=${i}`).toBe(direct.accepted);
        if (item?.accepted) acceptedTotal += 1;
        else rejectedTotal += 1;
      });
      expect(r.value.counts.accepted + r.value.counts.rejected).toBe(n);
      expect(JSON.parse(r.value.acceptedJson)).toHaveLength(r.value.counts.accepted);
    }
    // آزمون واقعاً هر دو شاخه را دیده است (نه صرفاً «همه رد»)
    expect(acceptedTotal).toBeGreaterThan(20);
    expect(rejectedTotal).toBeGreaterThan(50);
  });
});

describe("تاریخ", () => {
  it("همان ارجاع در تاریخِ پیش از اعتبار رد می‌شود (حکمِ زمانی از ماژول می‌آید)", () => {
    const claim = { ref: { documentId: "sample-law", article: "2 مکرر", subpart: null } };
    const early = run([claim], true, "1380/01/01");
    expect(early.ok && early.value.items[0]).toMatchObject({ accepted: false, label: "هنوز لازم‌الاجرا نبوده" });
    const now = run([claim], true, DATE);
    expect(now.ok && now.value.items[0]?.accepted).toBe(true);
    expect(now.ok && now.value.items[0]?.validity).toContain("تا کنون");
  });
  it("تاریخِ نامعتبر ⇒ خطای date و هیچ نتیجه‌ای", () => {
    for (const d of ["", "abc", "1404/13/01", "1404/07/31", "1404-05-10x"]) {
      const r = run([A2], false, d);
      expect(!r.ok && r.error.kind, d).toBe("date");
    }
  });
});

describe("runClaimsCheck · پایگاه و کش (ADR-0088)", () => {
  it("پایگاهِ نامعتبر ⇒ خطای corpus با مسائل", () => {
    const r = runClaimsCheck({ corpusJson: "{ not json", jalaliDate: DATE, claimsJson: JSON.stringify([A2]), allowUnverified: false });
    expect(!r.ok && r.error.kind).toBe("corpus");
    const r2 = runClaimsCheck({ corpusJson: "{}", jalaliDate: DATE, claimsJson: JSON.stringify([A2]), allowUnverified: false });
    expect(!r2.ok && r2.error.kind).toBe("corpus");
  });
  it("با/بی‌prepared نتیجهٔ یکسان؛ prepared ناهمخوان بی‌صدا نادیده و حکمِ corpusJson اعمال می‌شود", () => {
    const base = { corpusJson: CORPUS_JSON, jalaliDate: DATE, claimsJson: SAMPLE_CLAIMS_JSON, allowUnverified: false } as const;
    const plain = runClaimsCheck(base);
    expect(runClaimsCheck({ ...base, prepared: prepareCorpus(CORPUS_JSON) })).toEqual(plain);
    const emptyDocs = JSON.stringify({ documents: [] });
    const stale = runClaimsCheck({ ...base, prepared: prepareCorpus(emptyDocs) });
    expect(stale).toEqual(plain);
    // و برعکس: پایگاهِ بی‌سند با prepared درستِ خودش همه را رد می‌کند
    const none = runClaimsCheck({ ...base, corpusJson: emptyDocs, prepared: prepareCorpus(CORPUS_JSON) });
    expect(none.ok && none.value.counts.accepted).toBe(0);
  });
  it("prepared معتبر روی corpusJsonِ نامعتبر خطای corpus را پنهان نمی‌کند", () => {
    const r = runClaimsCheck({ corpusJson: "{", jalaliDate: DATE, claimsJson: JSON.stringify([A2]), allowUnverified: false, prepared: prepareCorpus(CORPUS_JSON) });
    expect(!r.ok && r.error.kind).toBe("corpus");
  });
});
