/**
 * قراردادِ «بازرسِ پاسخ (`/citations/answer`، ADR-0090) ↔ تولیدکنندهٔ واقعیِ آن (`ai-orchestrator`)»:
 *  ۱) دستورِ نشانه‌های `[S1]` و علامتِ حذف در مدلِ رابط کپیِ آگاهانهٔ ماژول است (تا بستهٔ مرورگر ارکستراتورِ سنگین را نکشد)؛ این‌جا برابری قفل است.
 *  ۲) `Answer`ِ **واقعی** (ارکستراتورِ واقعی + راستی‌آزمای واقعی روی نمونهٔ ساختگی، با جستجوگر/دروازهٔ ساختگیِ آزمونِ خودِ ماژول)
 *     از مرزِ سخت‌گیرِ بازرس می‌گذرد و در هر پنج وضعیت حکمِ درست می‌گیرد؛ دست‌کاریِ همان پاسخ گرفته می‌شود.
 * نبودِ این آزمون یعنی تغییرِ شکلِ `Answer` یا دستورِ نشانه‌ها بی‌صدا بازرس را از کار می‌اندازد (یا بدتر: ردِ پاسخِ سالم / پذیرشِ پاسخِ معیوب).
 */
import { describe, expect, it } from "vitest";
import { createCitationChecker, createOrchestrator, idsOf, REDACTION_MARK, scanMarkers, type Answer, type AnswerPolicy } from "@/modules/ai-orchestrator";
import { FICTIONAL_SAMPLE_CORPUS, buildCorpusIndex, loadCorpus, type CorpusIndex } from "@/modules/legal-kb-schema";
import { ORCHESTRATOR_REDACTION_MARK, buildAnswerAudit, readAnswer, scanMarkerIds, type AnswerAudit } from "../src/app/citations/answer-audit";
import { fakeGateway, fakeSearcher, replyJson, type FakeArticle } from "../src/modules/ai-orchestrator/test-kit";

function sampleIndex(): CorpusIndex {
  const loaded = loadCorpus(FICTIONAL_SAMPLE_CORPUS);
  if (!loaded.ok) throw new Error("نمونهٔ ساختگی باید معتبر باشد");
  return buildCorpusIndex(loaded.value);
}
const INDEX = sampleIndex();

describe("پیمانِ علامتِ حذف و دستورِ نشانه‌ها با ai-orchestrator", () => {
  it("علامتِ حذف دقیقاً همان است", () => {
    expect(ORCHESTRATOR_REDACTION_MARK).toBe(REDACTION_MARK);
  });
  it("برابریِ scanMarkerIds با scanMarkers/idsOf روی نمونه‌های دستی", () => {
    const samples = ["", "بی‌نشانه", "[S1]", "[S1] [S1]", "[S1, S2] و [S3]", "[S۱]", "[s1]", "[S1 S2]", "[S01]", "[S0]", "[S1000]", "[S100]", "[S1,]", "[S1،S2]", "[ S 4 ]", "[S1\n]", `[S1${"x".repeat(60)}]`, "[S", "S1]", "[[S1]]", "[S٣]", "x[S9]y[S10]z[S٠]"];
    for (const t of samples) {
      const m = scanMarkers(t);
      expect(scanMarkerIds(t), JSON.stringify(t)).toEqual({ ids: idsOf(m), malformed: m.filter((x) => x.ids === null).length });
    }
  });
  it("برابری روی ۵۰۰ رشتهٔ تعیینیِ تصادفی از تکه‌های نشانه‌مانند", () => {
    const FRAGS = ["[S1]", "[S2, S3]", "[S۱]", "[s1]", "[S1 S2]", "[S12]", "[S0]", " متن ", "\n", "[S", "]", "[S1،S2]", "[ S 4 ]", "[S1,S2]", "[S100]", "[S1000]", "[S٣]", "S1", "،", ","];
    let s = 90;
    const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    let withMalformed = 0;
    let withValid = 0;
    for (let k = 0; k < 500; k += 1) {
      const t = Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => FRAGS[Math.floor(rnd() * FRAGS.length)] as string).join("");
      const m = scanMarkers(t);
      const mine = scanMarkerIds(t);
      expect(mine, JSON.stringify(t)).toEqual({ ids: idsOf(m), malformed: m.filter((x) => x.ids === null).length });
      if (mine.malformed > 0) withMalformed += 1;
      if (mine.ids.length > 0) withValid += 1;
    }
    expect(withMalformed).toBeGreaterThan(50);
    expect(withValid).toBeGreaterThan(50);
  });
});

// ───────────── ارکستراتورِ واقعی ─────────────

const ART1: FakeArticle = {
  documentId: "sample-law",
  article: "1",
  validFrom: "2001-01-01",
  validTo: "2010-06-01",
  text: "متن ساختگی ماده ۱، نسخهٔ نخست. بدون ارزش حقوقی.",
  verified: true,
};
const QUESTION = "متن ساختگی ماده نسخهٔ نخست";
const ASK = { question: QUESTION, asOf: "2008-03-01", model: "legal-chat", maxOutputTokens: 800 };
const GOOD = { answer: "پاسخِ ساختگی [S1].", insufficient: false, citations: [{ source: "S1", quote: "متن ساختگی ماده ۱، نسخهٔ نخست" }] };

async function realAnswer(reply: unknown, over: { articles?: readonly FakeArticle[]; policy?: AnswerPolicy } = {}): Promise<Answer> {
  const made = createOrchestrator({
    searcher: fakeSearcher(over.articles ?? [ART1]),
    gateway: fakeGateway(() => replyJson(reply)),
    checker: createCitationChecker({ current: () => INDEX }),
    policy: over.policy ?? { onRejectedCitation: "withhold", requireQuotes: true },
  });
  if (!made.ok) throw new Error(`config: ${made.error.code}`);
  const r = await made.value.ask(ASK);
  if (!r.ok) throw new Error(`ask: ${r.error.code}`);
  return r.value;
}
const auditOf = (answerJson: string, on: string, allow = false): AnswerAudit => {
  const a = readAnswer(answerJson);
  if (!a.ok) throw new Error(`read: ${JSON.stringify(a.error)}`);
  const r = buildAnswerAudit(INDEX, a.value, on, allow);
  if (!r.ok) throw new Error(`audit: ${JSON.stringify(r.error)}`);
  return r.value;
};

describe("Answerِ واقعی از بازرس می‌گذرد", () => {
  it("answered: هم‌خوان، در asOf بازتولید می‌شود (pass)، و امروز کهنه است (drifted)", async () => {
    const a = await realAnswer(GOOD);
    expect(a.status).toBe("answered");
    const json = JSON.stringify(a);
    const same = auditOf(json, "2008-03-01");
    expect(same.findings).toEqual([]);
    expect(same.outcome).toBe("pass");
    expect(same.rows).toHaveLength(1);
    expect(same.rows[0]?.replay.quoteChecked).toBe(true);
    const today = auditOf(json, "2025-08-01");
    expect(today.outcome).toBe("drifted");
    expect(today.rows[0]?.status).toBe("drifted");
  });
  it("Result پیچیدهٔ ارکستراتور هم همان نتیجه را می‌دهد", async () => {
    const a = await realAnswer(GOOD);
    expect(auditOf(JSON.stringify({ ok: true, value: a }), "2008-03-01").outcome).toBe("pass");
  });
  it("answered-redacted (سیاست redact، یک ارجاعِ جعلی کنار یک ارجاعِ درست): علامتِ حذف در متن، هم‌خوان و pass", async () => {
    const a = await realAnswer(
      { answer: "درست [S1] و جعلی [S9].", insufficient: false, citations: [{ source: "S1", quote: "متن ساختگی ماده ۱، نسخهٔ نخست" }] },
      { policy: { onRejectedCitation: "redact", requireQuotes: true } },
    );
    expect(a.status).toBe("answered-redacted");
    expect(a.text).toContain(REDACTION_MARK);
    const r = auditOf(JSON.stringify(a), "2008-03-01");
    expect(r.findings).toEqual([]);
    expect(r.outcome).toBe("pass");
  });
  it("withheld / model-abstained / no-sources ⇒ nothing-to-audit (هرگز pass)", async () => {
    const withheld = await realAnswer({ answer: "فقط جعلی [S9].", insufficient: false, citations: [{ source: "S9", quote: "x" }] });
    expect(withheld.status).toBe("withheld");
    const abstained = await realAnswer({ answer: "", insufficient: true });
    expect(abstained.status).toBe("model-abstained");
    const none = await realAnswer(GOOD, { articles: [] });
    expect(none.status).toBe("no-sources");
    for (const a of [withheld, abstained, none]) {
      const r = auditOf(JSON.stringify(a), "2008-03-01");
      expect(r.findings, a.status).toEqual([]);
      expect(r.outcome, a.status).toBe("nothing-to-audit");
    }
  });
  it("هر پنج وضعیتِ بسته‌ی ارکستراتور شناخته می‌شود (ANSWER_STATUSES ↔ نوعِ واقعی)", async () => {
    const got = new Set<string>();
    got.add((await realAnswer(GOOD)).status);
    got.add((await realAnswer({ answer: "ب [S1] [S9]", insufficient: false, citations: [{ source: "S1", quote: "متن ساختگی ماده ۱، نسخهٔ نخست" }] }, { policy: { onRejectedCitation: "redact", requireQuotes: true } })).status);
    got.add((await realAnswer({ answer: "x [S9]", insufficient: false, citations: [{ source: "S9", quote: "x" }] })).status);
    got.add((await realAnswer({ answer: "", insufficient: true })).status);
    got.add((await realAnswer(GOOD, { articles: [] })).status);
    expect([...got].sort()).toEqual(["answered", "answered-redacted", "model-abstained", "no-sources", "withheld"]);
    for (const s of got) expect(readAnswer(JSON.stringify({ status: s, text: null, citations: [], asOf: "2008-03-01" })).ok, s).toBe(true);
  });
});

describe("دست‌کاریِ یک Answerِ واقعی گرفته می‌شود", () => {
  const tamper = async (f: (o: Record<string, unknown>) => void): Promise<string> => {
    const o = JSON.parse(JSON.stringify(await realAnswer(GOOD))) as Record<string, unknown>;
    f(o);
    return JSON.stringify(o);
  };
  it("حذفِ ورودیِ ارجاع ⇒ نشانه‌ای بی‌پشتوانه در متن ⇒ fail", async () => {
    const r = auditOf(await tamper((o) => (o["citations"] = [])), "2008-03-01");
    expect(r.outcome).toBe("fail");
    expect(r.findings.map((f) => f.code)).toEqual(expect.arrayContaining(["status-citations", "marker-unbacked"]));
  });
  it("حذفِ نشانه از متن ⇒ ارجاعِ بی‌نشانه ⇒ fail", async () => {
    const r = auditOf(await tamper((o) => (o["text"] = "پاسخِ بی‌نشانه")), "2008-03-01");
    expect(r.outcome).toBe("fail");
    expect(r.findings.map((f) => f.code)).toContain("citation-not-in-text");
  });
  it("تغییرِ ماده یا نقل‌قول ⇒ بازتولید نشد ⇒ fail", async () => {
    const art = auditOf(await tamper((o) => ((o["citations"] as { article: string }[])[0]!.article = "9")), "2008-03-01");
    expect(art.outcome).toBe("fail");
    expect(art.rows[0]?.status).toBe("not-reproduced");
    const quote = auditOf(await tamper((o) => ((o["citations"] as { quotes: string[] }[])[0]!.quotes = ["عبارتی که هرگز در این ماده نبوده است"])), "2008-03-01");
    expect(quote.rows[0]?.status).toBe("not-reproduced");
  });
  it("ورودیِ ارجاع بدونِ quotes یا با غلطِ املایی از مرزِ ورودی رد می‌شود (نه «بدونِ سنجش»)", async () => {
    const dropped = await tamper((o) => delete (o["citations"] as Record<string, unknown>[])[0]!["quotes"]);
    expect(readAnswer(dropped).ok).toBe(false);
    const typo = await tamper((o) => {
      const c = (o["citations"] as Record<string, unknown>[])[0]!;
      c["qoutes"] = c["quotes"];
      delete c["quotes"];
    });
    expect(readAnswer(typo).ok).toBe(false);
  });
  it("وضعیتِ answered با متنِ حذف‌شده ⇒ علامتِ حذفِ ناهم‌خوان", async () => {
    const r = auditOf(await tamper((o) => (o["text"] = `${o["text"] as string} ${REDACTION_MARK}`)), "2008-03-01");
    expect(r.findings.map((f) => f.code)).toContain("redaction-mark-unexpected");
    expect(r.outcome).toBe("fail");
  });
});
