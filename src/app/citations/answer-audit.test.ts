/**
 * آزمون‌های مدلِ بازرسیِ پاسخِ مدل (ADR-0090): مرزِ ورودی، هم‌خوانیِ درونی، ادعاها، بازتولید/رانش، کمربندها و هم‌ارزی با `verifyCitation`.
 * پایگاهِ آزمون همان نمونهٔ **ساختگی**ِ `legal-kb-schema` است؛ هیچ حکمِ حقوقی از حافظه نیست.
 */
import { describe, expect, it } from "vitest";
import { verifyCitation } from "@/modules/citation-verifier";
import { FICTIONAL_SAMPLE_CORPUS, type CorpusIndex } from "@/modules/legal-kb-schema";
import { SAMPLE_ANSWER, SAMPLE_ANSWER_JSON } from "./answer-sample";
import {
  FINDING_LABEL,
  MAX_ANSWER_CITATIONS,
  MAX_ANSWER_JSON_CHARS,
  MAX_ANSWER_TEXT_CHARS,
  MAX_QUOTES_PER_CITATION,
  ORCHESTRATOR_REDACTION_MARK,
  buildAnswerAudit,
  claimsOf,
  integrityFindings,
  isCalendarIso,
  readAnswer,
  runAnswerAudit,
  scanMarkerIds,
  type AnswerAudit,
  type AnswerRead,
  type AuditEngine,
  type FindingCode,
} from "./answer-audit";
import { indexFromJson, isoToJalaliText, prepareCorpus } from "./check-view";
import { MAX_CLAIMS, MAX_CLAIM_QUOTE_CHARS, buildClaimsView } from "./claims-view";

const CORPUS_JSON = JSON.stringify(FICTIONAL_SAMPLE_CORPUS);
const unwrapIndex = (): CorpusIndex => {
  const r = indexFromJson(CORPUS_JSON);
  if (!r.ok) throw new Error("نمونهٔ ساختگی باید معتبر باشد");
  return r.value;
};
const INDEX = unwrapIndex();
const NOW = "2025-08-01";

const mutate = (over: Record<string, unknown>): string => JSON.stringify({ ...SAMPLE_ANSWER, ...over });
const read = (json: string): AnswerRead => {
  const r = readAnswer(json);
  if (!r.ok) throw new Error(`read failed: ${JSON.stringify(r.error)}`);
  return r.value;
};
const SAMPLE = read(SAMPLE_ANSWER_JSON);
const audit = (a: AnswerRead, on = NOW, allow = false, engine?: AuditEngine): AnswerAudit => {
  const r = buildAnswerAudit(INDEX, a, on, allow, engine);
  if (!r.ok) throw new Error(`audit failed: ${JSON.stringify(r.error)}`);
  return r.value;
};
const msg = (json: string): string => {
  const r = readAnswer(json);
  if (r.ok) throw new Error("expected input failure");
  if (r.error.kind === "corpus") throw new Error("unexpected corpus failure");
  return r.error.message;
};
const withCitations = (citations: unknown[], text = "ب [S1] [S2] [S3] [S4]"): string => mutate({ citations, text });
const cit = (id: string, over: Record<string, unknown> = {}) => ({ id, documentId: "sample-law", article: "2", label: "x", quotes: ["متن ساختگی ماده ۲"], ...over });
const codes = (a: AnswerRead): FindingCode[] => integrityFindings(a).map((f) => f.code);

describe("isCalendarIso", () => {
  it("تاریخ‌های معتبر و نامعتبرِ تقویمی", () => {
    for (const ok of ["2008-03-01", "2024-02-29", "2000-02-29", "0001-01-01", "2025-12-31"]) expect(isCalendarIso(ok), ok).toBe(true);
    for (const bad of ["2023-02-29", "1900-02-29", "2025-13-01", "2025-00-10", "2025-04-31", "2025-1-01", "2025-01-1", "", "2025/01/01", "0000-01-01", " 2025-01-01", "2025-01-01T00:00"]) expect(isCalendarIso(bad), bad).toBe(false);
  });
});

describe("readAnswer · مرزِ ورودی", () => {
  it("نمونهٔ ساختگی خوانده می‌شود و شکلِ متعارف می‌دهد", () => {
    expect(SAMPLE.status).toBe("answered");
    expect(SAMPLE.asOf).toBe("2008-03-01");
    expect(SAMPLE.citations.map((c) => c.id)).toEqual(["S1", "S2"]);
    expect(SAMPLE.citations[0]?.quotes).toEqual(["متن ساختگی ماده ۱، نسخهٔ نخست"]);
    expect(SAMPLE.withheldReason).toBeNull();
  });
  it("Result پیچیدهٔ ارکستراتور باز می‌شود؛ ok:false و شکلِ ناقص رد می‌شود", () => {
    expect(readAnswer(JSON.stringify({ ok: true, value: SAMPLE_ANSWER })).ok).toBe(true);
    expect(msg(JSON.stringify({ ok: false, error: { code: "X" } }))).toContain("ok:false");
    expect(msg(JSON.stringify({ ok: true }))).toContain("{ ok: true, value: Answer }");
    expect(msg(JSON.stringify({ ok: true, value: SAMPLE_ANSWER, extra: 1 }))).toContain("{ ok: true, value: Answer }");
    expect(msg(JSON.stringify({ ok: "yes", value: SAMPLE_ANSWER }))).toContain("ok:false");
  });
  it("شکستِ کلیِ ورودی: JSON نامعتبر، غیرشیء، بیش از سقف", () => {
    expect(msg("{not json")).toContain("معتبر نیست");
    for (const raw of ["[]", "null", "1", '"s"', "true"]) expect(msg(raw), raw).toContain("شیء");
    expect(msg("x".repeat(MAX_ANSWER_JSON_CHARS + 1))).toContain(String(MAX_ANSWER_JSON_CHARS));
  });
  it("هر چهار کلیدِ الزامی لازم است (نبودن ≠ null)", () => {
    for (const k of ["status", "text", "citations", "asOf"]) {
      const o: Record<string, unknown> = { ...SAMPLE_ANSWER };
      delete o[k];
      expect(msg(JSON.stringify(o)), k).toContain(`«${k}»`);
    }
  });
  it("status فهرستِ بسته است", () => {
    for (const s of ["ANSWERED", "ok", "", 1, null]) expect(readAnswer(mutate({ status: s })).ok, String(s)).toBe(false);
    for (const s of ["answered", "answered-redacted", "no-sources", "model-abstained", "withheld"]) expect(readAnswer(mutate({ status: s })).ok, s).toBe(true);
  });
  it("text: متن یا null؛ سقف", () => {
    expect(readAnswer(mutate({ text: null })).ok).toBe(true);
    for (const t of [1, {}, [], true]) expect(readAnswer(mutate({ text: t })).ok).toBe(false);
    expect(readAnswer(mutate({ text: "x".repeat(MAX_ANSWER_TEXT_CHARS + 1) })).ok).toBe(false);
    expect(readAnswer(mutate({ text: "x".repeat(MAX_ANSWER_TEXT_CHARS) })).ok).toBe(true);
  });
  it("asOf باید تاریخِ تقویمیِ معتبر باشد", () => {
    for (const d of ["2023-02-29", "2008-3-1", "1387/12/11", "", 20080301, null]) expect(readAnswer(mutate({ asOf: d })).ok, String(d)).toBe(false);
    expect(readAnswer(mutate({ asOf: "2024-02-29" })).ok).toBe(true);
  });
  it("withheldReason: نبودن = null؛ مقدارِ نامعتبر رد", () => {
    const o: Record<string, unknown> = { ...SAMPLE_ANSWER };
    delete o["withheldReason"];
    expect(read(JSON.stringify(o)).withheldReason).toBeNull();
    expect(read(mutate({ status: "withheld", text: null, withheldReason: "citation-rejected", citations: [] })).withheldReason).toBe("citation-rejected");
    for (const r of ["other", 1, true, ""]) expect(readAnswer(mutate({ withheldReason: r })).ok, String(r)).toBe(false);
  });
  it("citations: آرایه و سقفِ تعداد", () => {
    for (const c of [null, {}, "x", 1]) expect(readAnswer(mutate({ citations: c })).ok).toBe(false);
    const many = (n: number) => Array.from({ length: n }, (_, i) => cit(`S${i + 1}`, { quotes: [] }));
    expect(readAnswer(withCitations(many(MAX_ANSWER_CITATIONS))).ok).toBe(true);
    expect(msg(withCitations(many(MAX_ANSWER_CITATIONS + 1)))).toContain(String(MAX_ANSWER_CITATIONS));
  });
  it("کلیدِ ناشناخته در ارجاع رد می‌شود (غلطِ املاییِ quotes بی‌صدا بدونِ سنجشِ نقل‌قول می‌شد)", () => {
    const o: Record<string, unknown> = cit("S1");
    delete o["quotes"];
    o["qoutes"] = ["متن ساختگی ماده ۲"];
    expect(msg(withCitations([o]))).toContain("qoutes");
    expect(msg(withCitations([cit("S1", { quote: "x" })]))).toContain("«quote»");
    expect(msg(withCitations([JSON.parse('{"id":"S1","documentId":"d","article":"1","quotes":[],"__proto__":{"x":1}}')]))).toContain("__proto__");
  });
  it("quotes الزامی است (ولو تهی) و باید آرایهٔ متن باشد", () => {
    const o: Record<string, unknown> = cit("S1");
    delete o["quotes"];
    expect(msg(withCitations([o]))).toContain("quotes الزامی");
    for (const q of [null, "متن", {}, 1]) expect(readAnswer(withCitations([cit("S1", { quotes: q })])).ok, String(q)).toBe(false);
    expect(readAnswer(withCitations([cit("S1", { quotes: [] })])).ok).toBe(true);
    for (const q of [[1], [null], [["x"]], ["a", 2]]) expect(readAnswer(withCitations([cit("S1", { quotes: q })])).ok, JSON.stringify(q)).toBe(false);
  });
  it("سقفِ نقل‌قول: طول (مرز) و تعداد (مرز) و جمعِ ادعاها", () => {
    expect(readAnswer(withCitations([cit("S1", { quotes: ["x".repeat(MAX_CLAIM_QUOTE_CHARS)] })])).ok).toBe(true);
    expect(readAnswer(withCitations([cit("S1", { quotes: ["x".repeat(MAX_CLAIM_QUOTE_CHARS + 1)] })])).ok).toBe(false);
    expect(readAnswer(withCitations([cit("S1", { quotes: Array.from({ length: MAX_QUOTES_PER_CITATION }, () => "q") })])).ok).toBe(true);
    expect(readAnswer(withCitations([cit("S1", { quotes: Array.from({ length: MAX_QUOTES_PER_CITATION + 1 }, () => "q") })])).ok).toBe(false);
    const heavy = Array.from({ length: MAX_ANSWER_CITATIONS }, (_, i) => cit(`S${i + 1}`, { quotes: Array.from({ length: MAX_QUOTES_PER_CITATION }, () => "q") }));
    expect(heavy.length * MAX_QUOTES_PER_CITATION).toBeGreaterThan(MAX_CLAIMS);
    expect(msg(withCitations(heavy))).toContain(String(MAX_CLAIMS));
  });
  it("فیلدهای ارجاع: id، documentId، article، label", () => {
    for (const id of ["s1", "S0", "S01", "S1000", "1", "", 1, null]) expect(readAnswer(withCitations([cit("S1", { id })])).ok, String(id)).toBe(false);
    for (const id of ["S1", "S9", "S10", "S999"]) expect(readAnswer(withCitations([cit("S1", { id })])).ok, id).toBe(true);
    for (const d of ["", 1, null]) expect(readAnswer(withCitations([cit("S1", { documentId: d })])).ok).toBe(false);
    for (const a of [1, null]) expect(readAnswer(withCitations([cit("S1", { article: a })])).ok).toBe(false);
    expect(readAnswer(withCitations([cit("S1", { article: "" })])).ok).toBe(true); // داوری با ماژول است
    expect(readAnswer(withCitations([cit("S1", { label: 1 })])).ok).toBe(false);
    const noLabel: Record<string, unknown> = cit("S1");
    delete noLabel["label"];
    expect(read(withCitations([noLabel])).citations[0]?.label).toBeNull();
    for (const c of [null, 1, "x", []]) expect(readAnswer(withCitations([c])).ok).toBe(false);
  });
  it("کلیدهای ناشناختهٔ سطحِ بالا نادیده‌اند (چیزی از آن‌ها خوانده نمی‌شود)", () => {
    expect(readAnswer(mutate({ retrieval: { passages: 1 }, accounting: null, future: 1 })).ok).toBe(true);
  });
  it("پیام‌های خطا متنِ پاسخ را بازتاب نمی‌دهند", () => {
    const secret = "SECRET-ANSWER-TEXT-9931";
    expect(msg(mutate({ text: secret, status: "bad" }))).not.toContain(secret);
    expect(msg(mutate({ text: secret, citations: [cit("S1", { quote: secret })] }))).not.toContain(secret);
  });
});

describe("scanMarkerIds", () => {
  it("نشانه‌های معتبر، گروهی، تکراری، و مخدوش", () => {
    expect(scanMarkerIds("الف [S1] ب [S2, S3] ج [S1]")).toEqual({ ids: ["S1", "S2", "S3"], malformed: 0 });
    expect(scanMarkerIds("[S۱] [s1] [S1 S2] [S01] [S1,]")).toEqual({ ids: [], malformed: 5 });
    expect(scanMarkerIds("بی‌نشانه")).toEqual({ ids: [], malformed: 0 });
    expect(scanMarkerIds("[S1،S2]")).toEqual({ ids: ["S1", "S2"], malformed: 0 });
  });
  it("نشانه‌ای که به خط جدید می‌خورد یا بیش از ۴۰ نویسه است نشانه نیست", () => {
    expect(scanMarkerIds("[S1\n]").malformed).toBe(0);
    expect(scanMarkerIds(`[S1${"x".repeat(60)}]`).malformed).toBe(0);
  });
});

describe("integrityFindings · هم‌خوانیِ درونی", () => {
  it("نمونهٔ سالم یافته‌ای ندارد", () => {
    expect(integrityFindings(SAMPLE)).toEqual([]);
  });
  it("هر کد یافتهٔ خودش را دارد و برچسبِ فارسی (شاهدِ مثبت)", () => {
    const cases: [FindingCode, Record<string, unknown>][] = [
      ["status-text", { text: "   " }],
      ["status-text", { text: null }],
      ["status-text", { status: "withheld", withheldReason: "citation-rejected", citations: [] }], // text باقی مانده
      ["status-citations", { citations: [], text: "بی‌نشانه" }],
      ["status-citations", { status: "model-abstained", text: null }], // ارجاع باقی مانده
      ["withheld-reason", { withheldReason: "citation-rejected" }],
      ["withheld-reason", { status: "withheld", text: null, citations: [], withheldReason: null }],
      ["duplicate-id", { citations: [cit("S1"), cit("S1")], text: "[S1]" }],
      ["marker-malformed", { text: "ب [S1] [S2] و [s3]" }],
      ["marker-unbacked", { text: "ب [S1] [S2] [S7]" }],
      ["citation-not-in-text", { text: "ب [S1]" }],
      ["redaction-mark-unexpected", { text: `ب [S1] [S2] ${ORCHESTRATOR_REDACTION_MARK}` }],
    ];
    for (const [code, over] of cases) {
      const got = codes(read(mutate(over)));
      expect(got, `${code} ${JSON.stringify(over)}`).toContain(code);
      expect(FINDING_LABEL[code].length).toBeGreaterThan(3);
    }
  });
  it("شاهدِ منفی: حالتِ درستِ هر وضعیت یافته نمی‌دهد", () => {
    expect(codes(read(mutate({ status: "answered-redacted", text: `ب [S1] [S2] ${ORCHESTRATOR_REDACTION_MARK}` })))).toEqual([]);
    expect(codes(read(mutate({ status: "withheld", text: null, citations: [], withheldReason: "no-valid-citation" })))).toEqual([]);
    expect(codes(read(mutate({ status: "no-sources", text: null, citations: [] })))).toEqual([]);
    expect(codes(read(mutate({ status: "model-abstained", text: null, citations: [] })))).toEqual([]);
    expect(codes(read(mutate({ text: "ب [S1, S2]" })))).toEqual([]);
  });
  it("یافته‌ها نامِ شناسه‌ها را می‌دهند و متن را بازتاب نمی‌دهند", () => {
    const secret = "SECRET-BODY-7781";
    const f = integrityFindings(read(mutate({ text: `${secret} [S1] [S2] [S9]` }))).find((x) => x.code === "marker-unbacked");
    expect(f?.ids).toEqual(["S9"]);
    expect(JSON.stringify(f)).not.toContain(secret);
  });
  it("شناسه‌های تکراری هر کدام یک‌بار گزارش می‌شوند", () => {
    const a = read(withCitations([cit("S1"), cit("S1"), cit("S1"), cit("S2"), cit("S2")], "[S1] [S2]"));
    expect(integrityFindings(a).find((f) => f.code === "duplicate-id")?.ids).toEqual(["S1", "S2"]);
  });
});

describe("claimsOf", () => {
  it("هر نقل‌قول یک ادعا؛ بی‌نقل‌قول یک ادعای بی‌quote؛ ترتیب و مبدأ حفظ می‌شود", () => {
    const a = read(withCitations([cit("S1", { quotes: ["الف", "ب"] }), cit("S2", { quotes: [] }), cit("S3", { quotes: ["پ"], article: "1" })]));
    const { claims, origins } = claimsOf(a);
    expect(claims).toEqual([
      { ref: { documentId: "sample-law", article: "2", subpart: null }, quote: "الف" },
      { ref: { documentId: "sample-law", article: "2", subpart: null }, quote: "ب" },
      { ref: { documentId: "sample-law", article: "2", subpart: null } },
      { ref: { documentId: "sample-law", article: "1", subpart: null }, quote: "پ" },
    ]);
    expect(origins).toEqual([
      { citationId: "S1", quoteIndex: 0 },
      { citationId: "S1", quoteIndex: 1 },
      { citationId: "S2", quoteIndex: null },
      { citationId: "S3", quoteIndex: 0 },
    ]);
  });
  it("ادعای بی‌نقل‌قول کلیدِ quote ندارد (نه null/خالی)", () => {
    const { claims } = claimsOf(read(withCitations([cit("S1", { quotes: [] })])));
    expect("quote" in (claims[0] as object)).toBe(false);
  });
  it("هر ادعا از مرزِ سخت‌گیرِ میزِ ارجاع می‌گذرد (هیچ ردیفِ malformed ساخته نمی‌شود)", () => {
    const a = read(withCitations([cit("S1", { quotes: ["الف", "ب"] }), cit("S2", { quotes: [] })]));
    const v = buildClaimsView(INDEX, JSON.stringify(claimsOf(a).claims), "2025-08-01", false);
    expect(v.ok && v.value.counts.malformedInput).toBe(0);
  });
});

describe("buildAnswerAudit · بازتولید و رانش", () => {
  it("نمونه: در تاریخِ خودِ پاسخ، همه بازتولید می‌شوند ⇒ pass (و رانش سنجیده نمی‌شود)", () => {
    const r = audit(SAMPLE, "2008-03-01");
    expect(r.outcome).toBe("pass");
    expect(r.sameDate).toBe(true);
    expect(r.rows.map((x) => [x.citationId, x.status, x.now])).toEqual([["S1", "ok", null], ["S2", "ok", null]]);
    expect(r.counts).toMatchObject({ citations: 2, claims: 2, ok: 2, drifted: 0, notReproduced: 0, okWithoutQuote: 0 });
    expect(r.findings).toEqual([]);
  });
  it("نمونه امروز: ماده ۱ کهنه شده (نسخهٔ امروزش تأییدنشده)، ماده ۲ پایدار ⇒ drifted", () => {
    const r = audit(SAMPLE, NOW);
    expect(r.outcome).toBe("drifted");
    expect(r.sameDate).toBe(false);
    expect(r.rows.map((x) => x.status)).toEqual(["drifted", "ok"]);
    expect(r.rows[0]?.replay.accepted).toBe(true);
    expect(r.rows[0]?.now?.accepted).toBe(false);
    expect(r.counts).toMatchObject({ ok: 1, drifted: 1, notReproduced: 0 });
  });
  it("«تأییدنشده هم بپذیر» رانشِ نقل‌قول را پنهان نمی‌کند: متنِ نسخهٔ امروزِ ماده ۱ عوض شده و نقل‌قولِ قدیمی دیگر در آن نیست", () => {
    const r = audit(SAMPLE, NOW, true);
    expect(r.outcome).toBe("drifted");
    expect(r.rows[0]?.now?.label).toBe("نقل‌قول نمی‌خواند");
  });
  it("همان ارجاعِ بی‌نقل‌قول با «تأییدنشده هم بپذیر» امروز پذیرفته می‌شود ⇒ pass (و بدونِ نقل‌قول شمرده می‌شود)", () => {
    const a = read(withCitations([cit("S1", { article: "1", quotes: [] })], "[S1]"));
    expect(audit(a, NOW, false).outcome).toBe("drifted");
    const r = audit(a, NOW, true);
    expect(r.outcome).toBe("pass");
    expect(r.counts.okWithoutQuote).toBe(1);
  });
  it("ارجاعِ ناموجود/تأییدنشده در تاریخِ پاسخ ⇒ بازتولید نشد ⇒ fail (حتی اگر امروز پذیرفته می‌شد)", () => {
    const a = read(withCitations([cit("S1", { documentId: "no-such-law" }), cit("S2")], "[S1] [S2]"));
    const r = audit(a, "2008-03-01");
    expect(r.outcome).toBe("fail");
    expect(r.rows.map((x) => x.status)).toEqual(["not-reproduced", "ok"]);
    // ماده ۲ مکرر فقط از ۲۰۱۲ هست: در asOf=۲۰۰۸ بازتولید نمی‌شود حتی با allowUnverified.
    const b = read(withCitations([cit("S1", { article: "2 مکرر", quotes: [] }), cit("S2")], "[S1] [S2]"));
    expect(audit(b, "2008-03-01", true).rows[0]?.status).toBe("not-reproduced");
  });
  it("بازتولیدنشده بر «کهنه‌شده» می‌چربد (fail > drifted)", () => {
    const a = read(withCitations([cit("S1", { article: "1", quotes: ["متن ساختگی ماده ۱، نسخهٔ نخست"] }), cit("S2", { documentId: "zzz" })], "[S1] [S2]"));
    const r = audit(a, NOW);
    expect(r.rows.map((x) => x.status)).toEqual(["drifted", "not-reproduced"]);
    expect(r.outcome).toBe("fail");
  });
  it("نقل‌قولِ نادرست ⇒ بازتولید نشد؛ ارجاعِ بی‌نقل‌قول ⇒ پذیرفته ولی «بدونِ سنجشِ نقل‌قول» شمرده می‌شود", () => {
    const bad = read(withCitations([cit("S1", { quotes: ["عبارتی که در این ماده نیست"] })], "[S1]"));
    expect(audit(bad, "2008-03-01").outcome).toBe("fail");
    const noQuote = read(withCitations([cit("S1", { quotes: [] })], "[S1]"));
    const r = audit(noQuote, "2008-03-01");
    expect(r.outcome).toBe("pass");
    expect(r.counts.okWithoutQuote).toBe(1);
    expect(r.rows[0]?.replay.quoteChecked).toBe(false);
  });
  it("چند نقل‌قول ⇒ چند ردیف با مبدأِ درست؛ یک نقل‌قولِ بد کلِ پاسخ را fail می‌کند", () => {
    const a = read(withCitations([cit("S1", { quotes: ["متن ساختگی ماده ۲", "عبارتِ جعلیِ بلندِ بی‌ربط"] })], "[S1]"));
    const r = audit(a, "2008-03-01");
    expect(r.rows.map((x) => [x.quoteIndex, x.status])).toEqual([[0, "ok"], [1, "not-reproduced"]]);
    expect(r.outcome).toBe("fail");
    expect(r.counts.citations).toBe(1);
    expect(r.counts.claims).toBe(2);
  });
  it("ناهم‌خوانیِ درونی حتی با ارجاع‌های کاملاً بازتولیدشده ⇒ fail (هرگز pass)", () => {
    const a = read(mutate({ text: "ب [S1] [S2] [S7]" }));
    const r = audit(a, "2008-03-01");
    expect(r.rows.every((x) => x.status === "ok")).toBe(true);
    expect(r.findings.map((f) => f.code)).toEqual(["marker-unbacked"]);
    expect(r.outcome).toBe("fail");
  });
  it("پاسخِ نمایش‌داده‌شدهٔ بی‌ارجاع ⇒ fail با یافتهٔ status-citations، نه pass", () => {
    const r = audit(read(mutate({ citations: [], text: "پاسخی بی‌ارجاع" })), "2008-03-01");
    expect(r.outcome).toBe("fail");
    expect(r.rows).toEqual([]);
    expect(r.findings.map((f) => f.code)).toContain("status-citations");
  });
  it("پاسخِ نمایش‌داده‌نشده: سالم ⇒ nothing-to-audit (نه pass)؛ ناهم‌خوان ⇒ fail", () => {
    for (const status of ["no-sources", "model-abstained"]) {
      const r = audit(read(mutate({ status, text: null, citations: [] })), NOW);
      expect(r.outcome, status).toBe("nothing-to-audit");
      expect(r.rows).toEqual([]);
    }
    expect(audit(read(mutate({ status: "withheld", text: null, citations: [], withheldReason: "no-valid-citation" })), NOW).outcome).toBe("nothing-to-audit");
    expect(audit(read(mutate({ status: "withheld", text: null, citations: [] })), NOW).outcome).toBe("fail");
    expect(audit(read(mutate({ status: "no-sources", text: "متنِ باقی‌مانده", citations: [] })), NOW).outcome).toBe("fail");
    expect(audit(read(mutate({ status: "model-abstained", text: null })), NOW).outcome).toBe("fail"); // ارجاعِ باقی‌مانده
  });
  it("answered-redacted با علامتِ حذف مثل answered سنجیده می‌شود", () => {
    const a = read(mutate({ status: "answered-redacted", text: `ب [S1] [S2] ${ORCHESTRATOR_REDACTION_MARK}` }));
    expect(audit(a, "2008-03-01").outcome).toBe("pass");
  });
  it("تاریخِ بازرسی قبل از asOf هم سنجیده می‌شود (۲۰۰۰: هنوز هیچ‌کدام از دو ماده در کار نبود)", () => {
    const r = audit(SAMPLE, "2000-01-01");
    expect(r.rows.map((x) => x.status)).toEqual(["drifted", "drifted"]);
    expect(r.rows.map((x) => x.now?.label)).toEqual(["هنوز لازم‌الاجرا نبوده", "هنوز لازم‌الاجرا نبوده"]);
    expect(r.outcome).toBe("drifted");
  });
});

describe("buildAnswerAudit · کمربندها (موتورِ تزریقی)", () => {
  const real: AuditEngine = { buildClaimsView };
  it("همان تاریخ ⇒ یک سنجش؛ تاریخِ دیگر ⇒ دو سنجش با تاریخ‌های درست", () => {
    const calls: string[] = [];
    const spy: AuditEngine = { buildClaimsView: (i, j, d, u) => (calls.push(d), real.buildClaimsView(i, j, d, u)) };
    audit(SAMPLE, "2008-03-01", false, spy);
    expect(calls).toEqual(["2008-03-01"]);
    calls.length = 0;
    audit(SAMPLE, NOW, false, spy);
    expect(calls).toEqual(["2008-03-01", NOW]);
  });
  it("allowUnverified بی‌تغییر به هر دو سنجش می‌رسد", () => {
    const seen: boolean[] = [];
    const spy: AuditEngine = { buildClaimsView: (i, j, d, u) => (seen.push(u), real.buildClaimsView(i, j, d, u)) };
    audit(SAMPLE, NOW, true, spy);
    audit(SAMPLE, NOW, false, spy);
    expect(seen).toEqual([true, true, false, false]);
  });
  it("شکستِ موتور (در هر یک از دو سنجش) بی‌تغییر بالا می‌آید و نتیجه‌ای نمایش داده نمی‌شود", () => {
    const boom: AuditEngine = { buildClaimsView: () => ({ ok: false, error: { kind: "input", message: "خرابِ موتور" } }) };
    const r = buildAnswerAudit(INDEX, SAMPLE, NOW, false, boom);
    expect(r).toEqual({ ok: false, error: { kind: "input", message: "خرابِ موتور" } });
    let n = 0;
    const second: AuditEngine = { buildClaimsView: (i, j, d, u) => (++n === 2 ? { ok: false, error: { kind: "internal", message: "دومی خراب" } } : real.buildClaimsView(i, j, d, u)) };
    expect(buildAnswerAudit(INDEX, SAMPLE, NOW, false, second)).toEqual({ ok: false, error: { kind: "internal", message: "دومی خراب" } });
  });
  it("شمارِ ردیفِ ناهم‌خوانِ موتور (کمتر/بیشتر، در هر دو سنجش) ⇒ internal", () => {
    const short: AuditEngine = {
      buildClaimsView: (i, j, d, u) => {
        const v = real.buildClaimsView(i, j, d, u);
        return v.ok ? { ok: true, value: { ...v.value, items: v.value.items.slice(1) } } : v;
      },
    };
    const long: AuditEngine = {
      buildClaimsView: (i, j, d, u) => {
        const v = real.buildClaimsView(i, j, d, u);
        return v.ok ? { ok: true, value: { ...v.value, items: [...v.value.items, ...v.value.items] } } : v;
      },
    };
    for (const e of [short, long]) {
      const r = buildAnswerAudit(INDEX, SAMPLE, NOW, false, e);
      expect(r.ok).toBe(false);
      expect(!r.ok && r.error.kind).toBe("internal");
    }
    let n = 0;
    const onlyNow: AuditEngine = {
      buildClaimsView: (i, j, d, u) => {
        const v = real.buildClaimsView(i, j, d, u);
        return ++n === 2 && v.ok ? { ok: true, value: { ...v.value, items: v.value.items.slice(1) } } : v;
      },
    };
    expect(buildAnswerAudit(INDEX, SAMPLE, NOW, false, onlyNow).ok).toBe(false);
  });
  it("موتورِ دروغ‌گو که همه چیز را «پذیرفته» بداند، یافتهٔ درونی را پنهان نمی‌کند", () => {
    const liar: AuditEngine = {
      buildClaimsView: (i, j, d, u) => {
        const v = real.buildClaimsView(i, j, d, u);
        return v.ok ? { ok: true, value: { ...v.value, items: v.value.items.map((x) => ({ ...x, accepted: true, tone: "ok" as const })) } } : v;
      },
    };
    const a = read(mutate({ text: "بدونِ هیچ نشانه" }));
    expect(buildAnswerAudit(INDEX, a, "2008-03-01", false, liar)).toMatchObject({ ok: true, value: { outcome: "fail" } });
  });
});

describe("runAnswerAudit · مسیرِ کامل", () => {
  const base = { corpusJson: CORPUS_JSON, jalaliDate: isoToJalaliText(NOW), answerJson: SAMPLE_ANSWER_JSON, allowUnverified: false };
  it("جلالی ⇒ ISO و نتیجهٔ drifted برای نمونه", () => {
    const r = runAnswerAudit(base);
    expect(r.ok && r.value.checkedOn).toBe(NOW);
    expect(r.ok && r.value.outcome).toBe("drifted");
  });
  it("ترتیبِ شکست‌ها: پایگاه ⇒ تاریخ ⇒ پاسخ", () => {
    const bad = { ...base, corpusJson: "{}", jalaliDate: "نه", answerJson: "نه" };
    expect(runAnswerAudit(bad)).toMatchObject({ ok: false, error: { kind: "corpus" } });
    expect(runAnswerAudit({ ...bad, corpusJson: CORPUS_JSON })).toMatchObject({ ok: false, error: { kind: "date" } });
    expect(runAnswerAudit({ ...bad, corpusJson: CORPUS_JSON, jalaliDate: base.jalaliDate })).toMatchObject({ ok: false, error: { kind: "input" } });
  });
  it("تاریخِ جلالیِ ناممکن رد می‌شود", () => {
    expect(runAnswerAudit({ ...base, jalaliDate: "1404/13/01" })).toMatchObject({ ok: false, error: { kind: "date" } });
  });
  it("prepared فقط با برابریِ دقیقِ JSON به‌کار می‌رود، وگرنه نادیده", () => {
    const stale = prepareCorpus("{}"); // کهنه: JSON دیگر
    const r = runAnswerAudit({ ...base, prepared: stale });
    expect(r.ok).toBe(true);
    const good = prepareCorpus(CORPUS_JSON);
    expect(runAnswerAudit({ ...base, prepared: good })).toEqual(runAnswerAudit(base));
  });
  it("پایگاهِ نامعتبر هرگز پاسخ را «سالم» نشان نمی‌دهد", () => {
    const r = runAnswerAudit({ ...base, corpusJson: JSON.stringify({ documents: [{ id: "" }] }) });
    expect(r.ok).toBe(false);
  });
});

// ───────────── هم‌ارزی با verifyCitation روی پاسخ‌های تعیینیِ تصادفی ─────────────

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;

const ARTICLES = ["1", "2", "2", "2", "2 مکرر", "9"] as const;
const DOCS = ["sample-law", "sample-law", "sample-law", "sample-law", "sample-law", "no-such-law"] as const;
const QUOTES = ["متن ساختگی ماده ۲", "متن ساختگی ماده ۱، نسخهٔ نخست", "متن ساختگی ماده ۱، نسخهٔ سوم", "عبارتِ جعلیِ بی‌ربط برای ماده", ""] as const;
const DATES = ["2000-01-01", "2001-06-01", "2008-03-01", "2012-01-01", "2016-06-01", "2019-01-01", NOW] as const;

function randomAnswer(r: () => number): AnswerRead {
  const n = 1 + Math.floor(r() * 4);
  const citations = Array.from({ length: n }, (_, i) => {
    const good = r() < 0.55; // شاخهٔ «سالم» تا پاسخ‌های pass هم بسیار دیده شوند
    return {
      id: `S${i + 1}`,
      documentId: good ? "sample-law" : pick(r, DOCS),
      article: good ? "2" : pick(r, ARTICLES),
      label: null,
      quotes: Array.from({ length: Math.floor(r() * 3) }, () => (good ? "متن ساختگی ماده ۲" : pick(r, QUOTES))),
    };
  });
  return { status: "answered", text: citations.map((c) => `ادعا [${c.id}]`).join(" "), withheldReason: null, asOf: pick(r, DATES), citations };
}

describe("بازرسی ≡ verifyCitation (۲۰۰ پاسخِ تعیینیِ تصادفی)", () => {
  const rnd = lcg(90);
  const seen = { accepted: 0, rejected: 0, pass: 0, drifted: 0, fail: 0, multiQuote: 0 };
  for (let k = 0; k < 200; k += 1) {
    const a = randomAnswer(rnd);
    const on = pick(rnd, DATES);
    const allow = rnd() < 0.3;
    it(`پاسخ ${k}`, () => {
      const r = audit(a, on, allow);
      const { claims, origins } = claimsOf(a);
      expect(r.rows).toHaveLength(claims.length);
      let allOkBothDates = true;
      r.rows.forEach((row, i) => {
        const claim = claims[i] as Parameters<typeof verifyCitation>[1];
        const direct = verifyCitation(INDEX, claim, a.asOf, { allowUnverified: allow });
        expect(row.replay.accepted, `replay ${i}`).toBe(direct.accepted);
        expect(row.citationId).toBe(origins[i]?.citationId);
        const directNow = on === a.asOf ? null : verifyCitation(INDEX, claim, on, { allowUnverified: allow });
        expect(row.now === null ? null : row.now.accepted).toBe(directNow === null ? null : directNow.accepted);
        const expectStatus = !direct.accepted ? "not-reproduced" : directNow === null || directNow.accepted ? "ok" : "drifted";
        expect(row.status).toBe(expectStatus);
        if (expectStatus !== "ok") allOkBothDates = false;
        if (direct.accepted) seen.accepted += 1;
        else seen.rejected += 1;
      });
      // ناوردا: pass ⇔ همه‌چیز در هر دو تاریخ پذیرفته (متنِ این مولد همیشه هم‌خوان است).
      expect(r.findings).toEqual([]);
      expect(r.outcome === "pass").toBe(allOkBothDates);
      if (a.citations.some((c) => c.quotes.length > 1)) seen.multiQuote += 1;
      seen[r.outcome === "nothing-to-audit" ? "fail" : r.outcome] += 1;
    });
  }
  it("پوششِ مولد: هر دو شاخه و هر سه نتیجه دیده شد (تا آزمونِ بالا تهی نشود)", () => {
    expect(seen.accepted).toBeGreaterThan(20);
    expect(seen.rejected).toBeGreaterThan(20);
    expect(seen.pass).toBeGreaterThan(5);
    expect(seen.drifted).toBeGreaterThan(5);
    expect(seen.fail).toBeGreaterThan(5);
    expect(seen.multiQuote).toBeGreaterThan(5);
  });
});
