/**
 * آزمون‌های رندرِ سروریِ میزِ بازرسیِ پاسخِ مدل (`renderToStaticMarkup`، ADR-0090) و سویچِ سه‌حالتهٔ `CitationsModes`.
 * ⚠️ فقط **حالتِ نخستین** را می‌بیند؛ رفتارِ پویا (`useDeferredValue`، کلیک، تایپ) نه. شکافِ مرورگری ADR-0088/0089 هنوز باز است.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AnswerWorkbench } from "./answer/answer-workbench";
import { isoToJalaliText, type StoredCorpusState } from "./check-view";
import { CitationsModes } from "./modes-nav";

const TODAY = isoToJalaliText("2025-08-01");
const AS_OF_DAY = isoToJalaliText("2008-03-01");
const render = (today: string = TODAY, stored?: StoredCorpusState): string =>
  renderToStaticMarkup(createElement(AnswerWorkbench, stored === undefined ? { today } : { today, stored }));

const attrNames = (openTag: string): string[] => [...openTag.replace(/="[^"]*"/g, "").matchAll(/\s([a-zA-Z][\w-]*)(?=[\s>=/])/g)].map((m) => m[1] ?? "");
const buttonTag = (html: string, label: string): string => {
  const at = html.indexOf(`>${label}</button>`);
  expect(at, label).toBeGreaterThan(-1);
  const open = html.lastIndexOf("<button", at);
  return html.slice(open, html.indexOf(">", open) + 1);
};
const count = (html: string, needle: string): number => html.split(needle).length - 1;

const READY: StoredCorpusState = {
  kind: "ready",
  json: "{}",
  fingerprint: "abc123",
  bytes: 2,
  counts: { documents: 1, articles: 2, versions: 3, verifiedVersions: 1 },
};

describe("میزِ بازرسیِ پاسخ · رندرِ نخستین (امروز ≠ asOf)", () => {
  const html = render();

  it("نتیجه «کهنه شده» است، نه pass؛ هشدار با role=alert", () => {
    expect(html).toContain('data-testid="audit-outcome" data-outcome="drifted"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("پاسخ کهنه است");
    expect(html).not.toContain('data-outcome="pass"');
    expect(html).not.toContain("هم‌خوانیِ درونی سالم است");
  });
  it("دو ردیف، به‌ترتیب: کهنه‌شده سپس بازتولیدشده؛ وقتی تاریخ‌ها فرق دارند هر ردیف هر دو حکم را نشان می‌دهد", () => {
    expect(count(html, 'data-testid="audit-row"')).toBe(2);
    const first = html.indexOf('data-status="drifted"');
    const second = html.indexOf('data-status="ok"');
    expect(first).toBeGreaterThan(-1);
    expect(second).toBeGreaterThan(first);
    expect(count(html, "در تاریخِ پاسخ:")).toBe(2);
    expect(count(html, "در تاریخِ بازرسی:")).toBe(2);
  });
  it("مجموع‌ها با ردیف‌ها می‌خوانند و تاریخ‌ها هر دو نشان داده می‌شوند", () => {
    expect(html).toMatch(/ارجاعِ پاسخ[\s\S]*?۲/);
    expect(html).toMatch(/کهنه‌شده[\s\S]*?۱/);
    const dates = html.slice(html.indexOf('data-testid="dates"'));
    expect(dates.slice(0, 500)).toContain(AS_OF_DAY.replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)] as string));
    expect(html).not.toContain("رانش سنجیده نشد");
  });
  it("هیچ ناهم‌خوانیِ درونی‌ای برای نمونه نیست", () => {
    expect(html).not.toContain('data-testid="finding"');
  });
  it("برچسبِ منبع: نمونهٔ ساختگی بدونِ ارزشِ حقوقی؛ حالتِ نخستین تازه است", () => {
    const tag = html.slice(html.indexOf('data-testid="source-tag"'));
    expect(tag.slice(0, 400)).toContain("نمونهٔ ساختگی");
    expect(html).toContain('aria-busy="false"');
    expect(html).not.toContain('data-testid="stale-note"');
  });
  it("«بدونِ نقل‌قول» برای نمونه نیست (هر دو ارجاع نقل‌قول دارند) و «نقل‌قول سنجیده شد» هست", () => {
    expect(html).not.toContain('data-testid="no-quote-note"');
    expect(html).toContain("نقل‌قول سنجیده شد");
  });
  it("دو کادرِ ورودی: پاسخ و پایگاه؛ حالتِ بازبینیِ داخلی خاموش", () => {
    expect(count(html, "<textarea")).toBe(2);
    expect(html).toContain("حالتِ بازبینیِ داخلی");
    const box = html.slice(html.lastIndexOf("<input", html.indexOf("حالتِ بازبینیِ داخلی")), html.indexOf("حالتِ بازبینیِ داخلی"));
    expect(attrNames(box)).not.toContain("checked");
  });
});

describe("میزِ بازرسیِ پاسخ · رندرِ نخستین (امروز = asOf)", () => {
  const html = render(AS_OF_DAY);
  it("pass با role=status، یادآوریِ «ارجاع هست ≠ جمله نتیجه می‌شود»، و گفتنِ اینکه رانش سنجیده نشد", () => {
    expect(html).toContain('data-testid="audit-outcome" data-outcome="pass"');
    expect(html).not.toContain('role="alert"');
    expect(html).toContain("نه اینکه جمله‌های پاسخ از آن‌ها نتیجه می‌شود");
    expect(html).toContain("هر دو یکی‌اند؛ رانش سنجیده نشد");
    expect(count(html, 'data-status="ok"')).toBe(2);
    expect(count(html, "در تاریخِ بازرسی:")).toBe(0);
  });
});

describe("میزِ بازرسیِ پاسخ · منبعِ پایگاه", () => {
  it("بدونِ stored: کارتِ «منبعِ پایگاه» عرضه نمی‌شود", () => {
    expect(render()).not.toContain('aria-label="منبعِ پایگاه"');
  });
  it("با stored آماده: پیش‌فرض همچنان نمونهٔ ساختگی و ذخیره‌شده خودکار انتخاب نمی‌شود", () => {
    const html = render(TODAY, READY);
    expect(buttonTag(html, "نمونهٔ ساختگی / JSON دستی")).toContain('aria-pressed="true"');
    expect(buttonTag(html, "پایگاهِ ذخیره‌شده")).toContain('aria-pressed="false"');
    expect(attrNames(buttonTag(html, "پایگاهِ ذخیره‌شده"))).not.toContain("disabled");
    expect(html).toContain("نمونهٔ ساختگی — بدونِ ارزشِ حقوقی");
    expect(html).not.toContain("اثرِ انگشت abc123</span>");
  });
  it("با stored ناآماده: دکمهٔ ذخیره‌شده غیرفعال و نتیجه همچنان از نمونه است", () => {
    const states: StoredCorpusState[] = [{ kind: "empty" }, { kind: "not-migrated" }, { kind: "too-large", bytes: 2_000_000, maxBytes: 1_000_000 }, { kind: "unavailable", code: "TIMEOUT" }];
    for (const s of states) {
      const html = render(TODAY, s);
      expect(attrNames(buttonTag(html, "پایگاهِ ذخیره‌شده")), s.kind).toContain("disabled");
      expect(html, s.kind).toContain("نمونهٔ ساختگی — بدونِ ارزشِ حقوقی");
    }
  });
});

describe("میزِ بازرسیِ پاسخ · خطای ورودی", () => {
  it("تاریخِ نامعتبر: کارتِ خطا و هیچ نتیجه‌ای (نه «سالم»)", () => {
    const html = render("نه-تاریخ");
    expect(html).not.toContain('data-testid="audit-outcome"');
    expect(html).not.toContain('data-testid="audit-row"');
    expect(html).toContain("خطا");
  });
});

describe("سویچِ حالت‌ها · سه‌حالته", () => {
  it("سه پیوند؛ فقط حالتِ جاری aria-current=page دارد", () => {
    const labels = { text: "متنِ آزاد", claims: "ارجاعِ ساختاریافته", answer: "بازرسیِ پاسخِ مدل" } as const;
    for (const current of ["text", "claims", "answer"] as const) {
      const html = renderToStaticMarkup(createElement(CitationsModes, { current }));
      for (const href of ["/citations", "/citations/claims", "/citations/answer"]) expect(html).toContain(`href="${href}"`);
      expect(count(html, 'aria-current="page"')).toBe(1);
      expect(html.slice(html.indexOf('aria-current="page"')).slice(0, 600)).toContain(labels[current]);
      expect(count(html, "<a ")).toBe(3);
    }
  });
});
