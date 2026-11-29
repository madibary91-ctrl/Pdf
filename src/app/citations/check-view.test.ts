import { describe, expect, it } from "vitest";
import { checkText, DEFAULT_REDACTION, redactRejected, type TextCheck } from "@/modules/citation-verifier";
import { FICTIONAL_SAMPLE_CORPUS } from "@/modules/legal-kb-schema";
import {
  MAX_CHECK_TEXT_CHARS,
  MENTION_STATUS_LABEL,
  VERDICT_LABEL,
  buildCheckView,
  buildSegments,
  indexFromJson,
  isoToJalaliText,
  jalaliTextToIso,
  runCheck,
  type CheckInput,
  type CheckView,
  type MentionItem,
} from "./check-view";

const CORPUS = JSON.stringify(FICTIONAL_SAMPLE_CORPUS);
const base = (over: Partial<CheckInput>): CheckInput => ({ corpusJson: CORPUS, jalaliDate: "1404/04/25", text: "", allowUnverified: false, defaultDocumentId: "", ...over });
const view = (over: Partial<CheckInput>): CheckView => {
  const r = runCheck(base(over));
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
};
const joined = (v: CheckView): string => v.segments.map((s) => s.text).join("");

const MIXED =
  "طبق ماده ۲ قانون نمونه مهلت ثابت است و بنا بر ماده ۱ قانون نمونه نیز چنین است؛ ماده ۹ قانون نمونه هم این را تأیید می‌کند. " +
  "همچنین ماده ۱۰ آمده است و تبصره ۱ ماده ۲ قانون نمونه استثنا را بیان می‌کند.";

describe("citations/check-view · تاریخ", () => {
  it("جلالی → ISO (ارقام فارسی/لاتین) و خطای فارسی برای ورودی بد", () => {
    expect(jalaliTextToIso("1404/01/05")).toEqual({ ok: true, value: "2025-03-25" });
    expect(jalaliTextToIso("۱۴۰۴/۰۱/۰۵")).toEqual({ ok: true, value: "2025-03-25" });
    const bad = jalaliTextToIso("x");
    expect(bad.ok).toBe(false);
    const month = jalaliTextToIso("1404/13/01");
    expect(month.ok).toBe(false);
    if (!month.ok) expect(month.error.message).toMatch(/ماه/);
  });
  it("ISO → جلالیِ نمایشی؛ ورودیِ نامعتبر همان را برمی‌گرداند و نمی‌پرتابد", () => {
    expect(isoToJalaliText("2025-03-25")).toBe("۱۴۰۴/۰۱/۰۵");
    for (const s of ["zzz", "", "9999-99-99", "2025-3-5"]) expect(isoToJalaliText(s)).toBe(s);
  });
  it("رفت‌وبرگشتِ ISO ↔ جلالی روی چند تاریخِ مرجع", () => {
    for (const j of ["1379/10/12", "1395/04/25", "1399/12/30", "1404/06/31"]) {
      const iso = jalaliTextToIso(j);
      if (!iso.ok) continue;
      expect(isoToJalaliText(iso.value).replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c)))).toBe(j);
    }
  });
});

describe("citations/check-view · برچسب‌ها فهرستِ بسته و کامل‌اند", () => {
  it("هر حکمِ ماژول برچسبِ غیرخالی دارد", () => {
    const codes = ["valid", "unverified-source", "unknown-document", "unknown-article", "unknown-subpart", "not-yet-in-force", "no-longer-in-force", "gap", "quote-mismatch", "malformed"];
    expect(Object.keys(VERDICT_LABEL).sort()).toEqual([...codes].sort());
    for (const c of codes) expect(VERDICT_LABEL[c as keyof typeof VERDICT_LABEL].trim()).not.toBe("");
  });
  it("هر وضعیتِ شناسایی برچسبِ غیرخالی دارد", () => {
    const st = ["resolved", "no-document", "ambiguous-document", "unknown-document", "malformed", "unsupported-form"];
    expect(Object.keys(MENTION_STATUS_LABEL).sort()).toEqual([...st].sort());
    for (const s of st) expect(MENTION_STATUS_LABEL[s as keyof typeof MENTION_STATUS_LABEL].trim()).not.toBe("");
  });
});

describe("citations/check-view · سناریوی آمیخته", () => {
  const v = view({ text: MIXED });
  it("شمارش و حکمِ هر ارجاع", () => {
    expect(v.summary).toBe("has-rejected");
    expect(v.counts).toEqual({ total: 5, accepted: 2, rejected: 3 });
    expect(v.items.map((i) => [i.text, i.accepted, i.tone])).toEqual([
      ["ماده ۲ قانون نمونه", true, "ok"],
      ["ماده ۱ قانون نمونه", false, "warn"],
      ["ماده ۹ قانون نمونه", false, "risk"],
      ["ماده ۱۰", false, "risk"],
      ["تبصره ۱ ماده ۲ قانون نمونه", true, "ok"],
    ]);
    expect(v.items.map((i) => i.label)).toEqual([VERDICT_LABEL.valid, VERDICT_LABEL["unverified-source"], VERDICT_LABEL["unknown-article"], MENTION_STATUS_LABEL["no-document"], VERDICT_LABEL.valid]);
  });
  it("الحاقِ بخش‌ها دقیقاً متنِ اصلی است و بخش‌های ارجاع همان موارد ردیف‌اند", () => {
    expect(joined(v)).toBe(MIXED);
    const marks = v.segments.filter((s) => s.kind === "mention");
    expect(marks.map((s) => (s.kind === "mention" ? s.item.index : -1))).toEqual([0, 1, 2, 3, 4]);
  });
  it("متنِ پاک‌سازی‌شده: سه نشانه، ارجاع‌های پذیرفته می‌مانند، ردشده‌ها نمی‌مانند", () => {
    expect(v.redacted.split(DEFAULT_REDACTION)).toHaveLength(4);
    expect(v.redacted).toContain("ماده ۲ قانون نمونه");
    expect(v.redacted).toContain("تبصره ۱ ماده ۲ قانون نمونه");
    expect(v.redacted).not.toContain("ماده ۹");
    expect(v.redacted).not.toContain("ماده ۱۰");
    expect(v.redacted).not.toContain("ماده ۱ قانون نمونه");
  });
  it("پذیرفته هرگز قرمز نیست و ردشده هرگز سبز نیست", () => {
    for (const i of v.items) {
      if (i.accepted) expect(i.tone).not.toBe("risk");
      else expect(i.tone).not.toBe("ok");
    }
  });
  it("بازهٔ اعتبار به جلالی می‌آید و برای ارجاعِ بی‌نسخه تهی است", () => {
    expect(v.items[0]?.validity).toBe("از ۱۳۷۹/۱۰/۱۲ تا کنون");
    expect(v.items[2]?.validity).toBeNull();
    expect(v.items[3]?.validity).toBeNull();
  });
});

describe("citations/check-view · تأییدنشده", () => {
  it("پیش‌فرض رد؛ در حالتِ بازبینی پذیرفته ولی همیشه با برچسبِ تأییدنشده", () => {
    const off = view({ text: "ماده ۱ قانون نمونه" });
    expect(off.items[0]).toMatchObject({ accepted: false, tone: "warn", unverifiedEvidence: true });
    const on = view({ text: "ماده ۱ قانون نمونه", allowUnverified: true });
    expect(on.items[0]).toMatchObject({ accepted: true, tone: "warn", unverifiedEvidence: true });
    expect(on.summary).toBe("all-accepted");
    expect(on.redacted).toBe("ماده ۱ قانون نمونه");
  });
  it("نسخهٔ تأییدشده هرگز برچسبِ تأییدنشده نمی‌گیرد", () => {
    expect(view({ text: "ماده ۲ قانون نمونه" }).items[0]).toMatchObject({ accepted: true, tone: "ok", unverifiedEvidence: false });
  });
});

describe("citations/check-view · تاریخ معنا دارد", () => {
  const one = (jalaliDate: string, text = "ماده ۱ قانون نمونه") => view({ jalaliDate, text }).items[0] as MentionItem;
  it("شکاف، پیش از وضع، و پس از پایانِ اعتبار رد می‌شوند؛ نسخهٔ تأییدشدهٔ آن روز پذیرفته", () => {
    expect(one("1395/04/25")).toMatchObject({ accepted: false, label: VERDICT_LABEL.gap });
    expect(one("1370/04/25")).toMatchObject({ accepted: false, label: VERDICT_LABEL["not-yet-in-force"] });
    expect(one("1380/04/25")).toMatchObject({ accepted: true, label: VERDICT_LABEL.valid });
    expect(one("1404/04/25", "ماده واحده قانون ماده‌واحده‌ای نمونه")).toMatchObject({ accepted: false, label: VERDICT_LABEL["no-longer-in-force"] });
  });
});

describe("citations/check-view · شکست‌به‌سمت‌ایمنی در شناسایی", () => {
  it("شکلِ پشتیبانی‌نشده و قانونِ ناشناخته رد می‌شوند، نادیده گرفته نمی‌شوند", () => {
    const v = view({ text: "ماده ۲ قانون نمونه و مواد ۲ و ۳ قانون نمونه و ماده ۲ قانون ناشناخته" });
    expect(v.items.map((i) => [i.accepted, i.label])).toEqual([
      [true, VERDICT_LABEL.valid],
      [false, MENTION_STATUS_LABEL["unsupported-form"]],
      [false, MENTION_STATUS_LABEL["unknown-document"]],
    ]);
    expect(v.summary).toBe("has-rejected");
  });
  it("سندِ پیش‌فرض ارجاعِ بی‌نام را نسبت می‌دهد؛ سندِ ناموجود رد می‌کند", () => {
    expect(view({ text: "ماده ۲", defaultDocumentId: " sample-law " }).items[0]).toMatchObject({ accepted: true });
    expect(view({ text: "ماده ۲", defaultDocumentId: "nope" }).items[0]).toMatchObject({ accepted: false, label: VERDICT_LABEL["unknown-document"] });
    expect(view({ text: "ماده ۲", defaultDocumentId: "" }).items[0]).toMatchObject({ accepted: false, label: MENTION_STATUS_LABEL["no-document"] });
  });
  it("متنِ بی‌ارجاع «همه معتبرند» نیست: حالتِ none و متنِ دست‌نخورده", () => {
    const v = view({ text: "این متن هیچ ارجاعی ندارد." });
    expect(v.summary).toBe("none");
    expect(v.counts).toEqual({ total: 0, accepted: 0, rejected: 0 });
    expect(v.redacted).toBe("این متن هیچ ارجاعی ندارد.");
    expect(v.segments).toEqual([{ kind: "plain", text: "این متن هیچ ارجاعی ندارد." }]);
  });
  it("متنِ تهی: بدونِ بخش و بدونِ خطا", () => {
    const v = view({ text: "" });
    expect(v).toMatchObject({ summary: "none", segments: [], items: [], redacted: "" });
  });
});

describe("citations/check-view · خطاها شکست‌بسته‌اند", () => {
  it("پایگاهِ نامعتبر/JSON خراب ⇒ kind=corpus با مسائل و بدونِ هیچ نتیجه", () => {
    for (const corpusJson of ["{", "[]", JSON.stringify({ documents: "x" })]) {
      const r = runCheck(base({ corpusJson, text: "ماده ۲ قانون نمونه" }));
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.kind).toBe("corpus");
        if (r.error.kind === "corpus") expect(r.error.issues.length).toBeGreaterThan(0);
      }
    }
  });
  it("تاریخِ نامعتبر ⇒ kind=date با پیامِ فارسی", () => {
    const r = runCheck(base({ jalaliDate: "1404/02/31x", text: "ماده ۲ قانون نمونه" }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ kind: "date" });
    const r2 = runCheck(base({ jalaliDate: "1404/07/31", text: "x" }));
    expect(r2.ok).toBe(false);
  });
  it("متنِ بیش از سقف ⇒ kind=input؛ دقیقاً سقف پذیرفته", () => {
    const r = runCheck(base({ text: "a".repeat(MAX_CHECK_TEXT_CHARS + 1) }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.kind).toBe("input");
    expect(runCheck(base({ text: "a".repeat(MAX_CHECK_TEXT_CHARS) })).ok).toBe(true);
  });
  it("indexFromJson پایگاهِ معتبر می‌سازد", () => {
    expect(indexFromJson(CORPUS).ok).toBe(true);
    expect(indexFromJson("{").ok).toBe(false);
  });
});

describe("citations/check-view · buildSegments بازه‌های ناسازگار را رد می‌کند", () => {
  const idx = indexFromJson(CORPUS);
  if (!idx.ok) throw new Error("corpus");
  const text = "الف ماده ۲ قانون نمونه ب";
  const check = checkText(idx.value, text, "2025-07-16");
  const items = view({ text }).items;
  const mutate = (patch: (c: TextCheck["mentions"][number]["mention"]) => object): TextCheck => ({
    ...check,
    mentions: check.mentions.map((m) => ({ ...m, mention: { ...m.mention, ...patch(m.mention) } })),
  });
  it("پایه سالم است", () => {
    expect(buildSegments(text, check, items).ok).toBe(true);
  });
  it("متنِ ناهمخوان، خارج از متن، معکوس و ناصحیح ⇒ خطا", () => {
    expect(buildSegments(text, mutate((m) => ({ text: m.text + "x" })), items).ok).toBe(false);
    expect(buildSegments(text, mutate(() => ({ start: 0, end: 9999 })), items).ok).toBe(false);
    expect(buildSegments(text, mutate((m) => ({ start: m.end, end: m.start })), items).ok).toBe(false);
    expect(buildSegments(text, mutate((m) => ({ start: m.start + 0.5 })), items).ok).toBe(false);
  });
  it("هم‌پوشانی ⇒ خطا؛ ردیفِ ناموجود ⇒ خطا", () => {
    const m0 = check.mentions[0]!;
    const dup: TextCheck = { ...check, mentions: [m0, m0] };
    expect(buildSegments(text, dup, [items[0]!, items[0]!]).ok).toBe(false);
    expect(buildSegments(text, check, []).ok).toBe(false);
  });
});

describe("citations/check-view · کمربندِ دوم (موتورِ تزریقی)", () => {
  const idx = indexFromJson(CORPUS);
  if (!idx.ok) throw new Error("corpus");
  const input = { text: "ماده ۹ قانون نمونه", allowUnverified: false, defaultDocumentId: "" };
  const real = { checkText, redactRejected };
  it("پاک‌سازیِ ناکارا (متن را عوض نمی‌کند) ⇒ خطای internal، نه نمایشِ متنِ آلوده", () => {
    const r = buildCheckView(idx.value, input, "2025-07-16", { ...real, redactRejected: (t) => ({ ok: true, value: t }) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ kind: "internal" });
  });
  it("پاک‌سازیِ خطادار ⇒ خطای internal", () => {
    const r = buildCheckView(idx.value, input, "2025-07-16", { ...real, redactRejected: () => ({ ok: false, error: { code: "INVALID_INPUT", message: "x" } }) });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ kind: "internal", message: "x" });
  });
  it("نتیجهٔ ناهمخوان با متن (بازهٔ جابه‌جا) ⇒ خطای internal از بخش‌بندی", () => {
    const r = buildCheckView(idx.value, input, "2025-07-16", {
      ...real,
      checkText: (i, t, d, o) => {
        const c = checkText(i, t, d, o);
        return { ...c, mentions: c.mentions.map((m) => ({ ...m, mention: { ...m.mention, start: m.mention.start + 1 } })) };
      },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ kind: "internal" });
  });
  it("موتورِ واقعی مسیرِ سالم را می‌دهد", () => {
    expect(buildCheckView(idx.value, input, "2025-07-16").ok).toBe(true);
  });
});

describe("citations/check-view · ناوردایی‌ها روی ورودی‌های تصادفیِ تعیینی", () => {
  // PRNG ثابت (mulberry32) تا شکست بازتولیدپذیر باشد.
  const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const PIECES = [
    "ماده ۲ قانون نمونه", "ماده ۱ قانون نمونه", "ماده ۲ مکرر قانون نمونه", "تبصره ۱ ماده ۲ قانون نمونه", "بند الف ماده ۲ قانون نمونه",
    "ماده ۹۹ قانون نمونه", "ماده ۱۰", "مواد ۲ و ۳ قانون نمونه", "ماده ۰ قانون نمونه", "ماده واحده قانون ماده‌واحده‌ای نمونه",
    "ماده ۱ آیین‌نامهٔ اجرایی نمونه", "ماده ۲ قانون ناشناخته", "متن ساده", "، و ", ". ", " (توضیح) ", "\n", "«نقل»",
  ];
  const DATES = ["1370/01/01", "1379/10/12", "1385/05/05", "1389/03/11", "1395/04/25", "1397/01/01", "1404/04/25", "1410/01/01"];
  it("۳۰۰ ترکیب: الحاق = متن؛ شمارش‌ها سازگار؛ پاک‌سازی‌شده بی‌ردشده؛ پذیرفته‌ها دقیقاً زیرمجموعهٔ حکمِ ماژول", () => {
    const next = rng(20261229);
    const idx = indexFromJson(CORPUS);
    if (!idx.ok) throw new Error("corpus");
    for (let n = 0; n < 300; n++) {
      const parts = Array.from({ length: 1 + Math.floor(next() * 7) }, () => PIECES[Math.floor(next() * PIECES.length)]!);
      const text = parts.join(next() < 0.5 ? " " : "");
      const jalaliDate = DATES[Math.floor(next() * DATES.length)]!;
      const allowUnverified = next() < 0.5;
      const defaultDocumentId = next() < 0.3 ? "sample-law" : "";
      const r = runCheck(base({ text, jalaliDate, allowUnverified, defaultDocumentId }));
      const label = `#${n} ${JSON.stringify({ text, jalaliDate, allowUnverified, defaultDocumentId })}`;
      expect(r.ok, label).toBe(true);
      if (!r.ok) continue;
      const v = r.value;
      expect(joined(v), label).toBe(text);
      expect(v.counts.total, label).toBe(v.items.length);
      expect(v.counts.accepted + v.counts.rejected, label).toBe(v.counts.total);
      expect(v.items.filter((i) => i.accepted).length, label).toBe(v.counts.accepted);
      expect(v.summary, label).toBe(v.counts.total === 0 ? "none" : v.counts.rejected === 0 ? "all-accepted" : "has-rejected");
      // مرجعِ مستقل: همان ماژول مستقیم.
      const iso = jalaliTextToIso(jalaliDate);
      if (!iso.ok) throw new Error("date");
      const direct = checkText(idx.value, text, iso.value, { allowUnverified, defaultDocumentId: defaultDocumentId === "" ? null : defaultDocumentId });
      expect(v.items.map((i) => i.accepted), label).toEqual(direct.mentions.map((m) => m.accepted));
      // پاک‌سازی‌شده بی‌ردشده
      const again = checkText(idx.value, v.redacted, iso.value, { allowUnverified, defaultDocumentId: defaultDocumentId === "" ? null : defaultDocumentId });
      expect(again.ok, label).toBe(true);
      for (const i of v.items) {
        if (i.accepted) expect(i.tone, label).not.toBe("risk");
        else expect(i.tone, label).not.toBe("ok");
      }
    }
  });
});
