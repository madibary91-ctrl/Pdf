/**
 * نمونهٔ **ساختگی** برای میزِ بازرسیِ پاسخِ مدل (ADR-0090) — هیچ ارزشِ حقوقی ندارد و فقط به «پایگاهِ نمونهٔ ساختگی» (`sample-law`) می‌خورد.
 * شکلِ `Answer`ِ ارکستراتور (تنها کلیدهایی که میز می‌خواند + چند کلیدِ نادیده). `asOf` عمداً قدیمی است تا «رانش» دیده شود:
 * ماده ۱ در ۲۰۰۸ نسخهٔ تأییدشدهٔ نخست را داشت، ولی نسخهٔ امروزِ آن در نمونه هنوز تأییدنشده است؛ ماده ۲ همیشه معتبر و تأییدشده است.
 */
export const SAMPLE_ANSWER = {
  status: "answered",
  text: "پاسخِ ساختگی برای آزمایش؛ بندِ نخست [S1] و بندِ دوم [S2]. بدونِ ارزشِ حقوقی.",
  withheldReason: null,
  citations: [
    { id: "S1", documentId: "sample-law", article: "1", label: "قانون نمونه · ماده ۱", quotes: ["متن ساختگی ماده ۱، نسخهٔ نخست"] },
    { id: "S2", documentId: "sample-law", article: "2", label: "قانون نمونه · ماده ۲", quotes: ["متن ساختگی ماده ۲"] },
  ],
  rejections: [],
  unsupportedNumbers: [],
  asOf: "2008-03-01",
  promptVersion: "sample",
} as const;

export const SAMPLE_ANSWER_JSON = JSON.stringify(SAMPLE_ANSWER, null, 2);
