/**
 * نمونهٔ **ساختگی** برای میزِ ارجاعِ ساختاریافته (ADR-0089) — هیچ ارزشِ حقوقی ندارد و فقط به «پایگاهِ نمونهٔ ساختگی» (`sample-law`) می‌خورد.
 * شش حالتِ نمایندهٔ ارجاع: معتبر با نقل‌قول، معتبر بی‌نقل‌قول، تبصره، منبعِ تأییدنشده، مادهٔ ناموجود، نقل‌قولِ نادرست، و ورودیِ دارای غلطِ املایی.
 */
export const SAMPLE_CLAIMS = [
  { ref: { documentId: "sample-law", article: "2", subpart: null }, quote: "متن ساختگی ماده ۲" },
  { ref: { documentId: "sample-law", article: "2", subpart: { kind: "note", label: "1" } } },
  { ref: { documentId: "sample-law", article: "1", subpart: null } },
  { ref: { documentId: "sample-law", article: "9", subpart: null } },
  { ref: { documentId: "sample-law", article: "2", subpart: null }, quote: "عبارتی که در این ماده وجود ندارد" },
  { ref: { documentId: "sample-law", article: "2", subpart: null }, qoute: "متن ساختگی ماده ۲" },
] as const;

export const SAMPLE_CLAIMS_JSON = JSON.stringify(SAMPLE_CLAIMS, null, 2);
