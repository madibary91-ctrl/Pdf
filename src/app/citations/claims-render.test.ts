/**
 * آزمون‌های رندرِ سروری (`renderToStaticMarkup`) برای میزِ ارجاعِ ساختاریافته و سویچِ حالت‌ها (ADR-0089).
 * بدونِ وابستگیِ تازه و بدونِ مرورگر: `react-dom/server` از قبل نصب است و Vitest فایلِ `.tsx` را می‌تواند بارگذاری کند
 * (فقط خودِ آزمون باید `.test.ts` باشد؛ از `createElement` استفاده می‌شود).
 * ⚠️ این **حالتِ نخستین** را می‌بیند؛ رفتارِ پویا (`useDeferredValue`، کلیک، کپی) را نه. آن شکافِ ADR-0088 هنوز باز است.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClaimsWorkbench } from "./claims/claims-workbench";
import type { StoredCorpusState } from "./check-view";
import { CitationsModes } from "./modes-nav";
import { CitationsWorkbench } from "./workbench";

const render = (stored?: StoredCorpusState): string => renderToStaticMarkup(createElement(ClaimsWorkbench, stored === undefined ? { today: "1404/05/10" } : { today: "1404/05/10", stored }));

/** نامِ صفت‌های یک تگِ باز؛ مقدارها حذف می‌شوند تا کلاسِ Tailwind `disabled:…` با صفتِ `disabled` اشتباه نشود. */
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

describe("میزِ ارجاعِ ساختاریافته · رندرِ نخستین", () => {
  const html = render();

  it("شش ردیفِ حکم از نمونهٔ ساختگی، به‌ترتیب، با برچسبِ پذیرفته/ردشده", () => {
    expect(count(html, 'data-testid="claim-row"')).toBe(6);
    expect(count(html, "پذیرفته</span>")).toBe(2);
    expect(count(html, "رد شد</span>")).toBe(4);
    const order = ["معتبر و تأییدشده", "منبعِ تأییدنشده", "ماده در پایگاه نیست", "نقل‌قول نمی‌خواند", "شکلِ ارجاع نامعتبر"].map((l) => html.indexOf(l));
    expect(order.every((n) => n > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
  it("غلطِ املایی qoute در ردیفِ نامعتبر به کاربر گفته می‌شود", () => {
    expect(html).toContain("qoute");
    expect(html).toContain("غلطِ املایی");
  });
  it("خلاصه هشدارِ ردشدن است نه «همه پذیرفته»؛ هشدارِ «بدونِ نقل‌قول» هست", () => {
    expect(html).toContain('role="alert"');
    expect(html).not.toContain("هر ۶ ارجاع پذیرفته شد");
    expect(html).toContain('data-testid="no-quote-note"');
    expect(html).toContain("بدونِ سنجشِ نقل‌قول");
  });
  it("برچسبِ منبع: نمونهٔ ساختگی بدونِ ارزشِ حقوقی", () => {
    const tag = html.slice(html.indexOf('data-testid="source-tag"'));
    expect(tag.slice(0, 400)).toContain("نمونهٔ ساختگی");
  });
  it("حالتِ نخستین تازه است: بی‌یادداشتِ کهنه، aria-busy=false، دکمهٔ کپی فعال (بی‌صفتِ disabled)", () => {
    expect(html).toContain('aria-busy="false"');
    expect(html).not.toContain('data-testid="stale-note"');
    expect(attrNames(buttonTag(html, "کپی خروجیِ امن"))).not.toContain("disabled");
  });
  it("کمک‌تابعِ صفت‌خوان واقعاً صفتِ disabled را می‌بیند (آزمونِ آزمون)", () => {
    expect(attrNames('<button type="button" disabled="" class="a disabled:opacity-50">')).toContain("disabled");
    expect(attrNames('<button type="button" class="a disabled:opacity-50">')).not.toContain("disabled");
  });
  it("خروجیِ امن فقط دو ارجاعِ پذیرفته را دارد و کادرِ ورودی نمونه را", () => {
    const pre = html.slice(html.indexOf('data-testid="accepted-json"'));
    const body = pre.slice(0, pre.indexOf("</pre>"));
    expect(count(body, "&quot;documentId&quot;")).toBe(2);
    expect(body).not.toContain("qoute");
    expect(count(html, "<textarea")).toBe(2); // ارجاع‌ها + JSON پایگاه
  });
  it("مجموع‌ها با ردیف‌ها می‌خوانند", () => {
    expect(html).toMatch(/ارجاعِ واردشده[\s\S]*?۶/);
    expect(html).toMatch(/ورودیِ نامعتبر[\s\S]*?۱/);
  });
});

describe("میزِ ارجاعِ ساختاریافته · منبعِ پایگاه", () => {
  it("بدونِ stored: کارتِ «منبعِ پایگاه» عرضه نمی‌شود", () => {
    expect(render()).not.toContain('aria-label="منبعِ پایگاه"');
  });
  it("با stored آماده: دو دکمه، پیش‌فرض همچنان نمونهٔ ساختگی، و پایگاهِ ذخیره‌شده خودکار انتخاب نمی‌شود", () => {
    const html = render(READY);
    expect(html).toContain('aria-label="منبعِ پایگاه"');
    expect(buttonTag(html, "نمونهٔ ساختگی / JSON دستی")).toContain('aria-pressed="true"');
    expect(buttonTag(html, "پایگاهِ ذخیره‌شده")).toContain('aria-pressed="false"');
    expect(attrNames(buttonTag(html, "پایگاهِ ذخیره‌شده"))).not.toContain("disabled");
    expect(html).toContain("نمونهٔ ساختگی — بدونِ ارزشِ حقوقی");
    expect(html).not.toContain("اثرِ انگشت abc123</span>");
  });
  it("با stored ناآماده (خالی/مهاجرت‌نشده/بزرگ/خطا): دکمهٔ ذخیره‌شده غیرفعال و دلیل گفته می‌شود", () => {
    const states: StoredCorpusState[] = [
      { kind: "empty" },
      { kind: "not-migrated" },
      { kind: "too-large", bytes: 2_000_000, maxBytes: 1_000_000 },
      { kind: "unavailable", code: "TIMEOUT" },
    ];
    for (const s of states) {
      const html = render(s);
      expect(attrNames(buttonTag(html, "پایگاهِ ذخیره‌شده")), s.kind).toContain("disabled");
      expect(html, s.kind).toContain("نمونهٔ ساختگی — بدونِ ارزشِ حقوقی");
    }
  });
});

describe("سویچِ حالت‌ها (CitationsModes)", () => {
  it("دو پیوند؛ فقط حالتِ جاری aria-current=page دارد", () => {
    for (const current of ["text", "claims"] as const) {
      const html = renderToStaticMarkup(createElement(CitationsModes, { current }));
      expect(html).toContain('href="/citations"');
      expect(html).toContain('href="/citations/claims"');
      expect(count(html, 'aria-current="page"')).toBe(1);
      const active = html.slice(html.indexOf('aria-current="page"'));
      expect(active.slice(0, 600)).toContain(current === "text" ? "متنِ آزاد" : "ارجاعِ ساختاریافته");
    }
  });
});

describe("میزِ متنِ آزادِ موجود (ADR-0086) · دودِ رندرِ نخستین (اضافه، بی‌تغییرِ آن)", () => {
  it("حالتِ نخستین رندر می‌شود: ناحیهٔ نتیجه تازه، بی‌یادداشتِ کهنه، دکمهٔ کپی فعال", () => {
    const html = renderToStaticMarkup(createElement(CitationsWorkbench, { today: "1404/05/10" }));
    expect(html).toContain('data-testid="result-region"');
    expect(html).toContain('aria-busy="false"');
    expect(html).not.toContain('data-testid="stale-note"');
    expect(attrNames(buttonTag(html, "کپی متنِ پاک‌سازی‌شده"))).not.toContain("disabled");
    expect(html).toContain("نمونهٔ ساختگی");
  });
});
