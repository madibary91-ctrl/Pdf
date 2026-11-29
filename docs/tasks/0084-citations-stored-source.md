# citations-stored-source — اتصالِ فقط‌خواندنیِ میزِ `/citations` به `legal-kb-store`

## هدف (یک جمله)
حقوقدان بتواند در `/citations` به‌جای JSONِ دستی، ارجاع‌ها را روی پایگاهِ ذخیره‌شده (با ستونِ تأییدِ حقوقدان) بسنجد، بدونِ آنکه صفحه چیزی در پایگاه بنویسد یا بسازد.

## زمینه
handoff 0085 «گام بعد» ۱؛ ADR-0087. آزمون‌های قفل‌شدهٔ ADR-0086 (importهای میز، بی‌`fetch`) نباید عوض شوند.

## ماژول و پوشه‌های مجاز
افزودن: `src/app/citations/stored-corpus.ts`، `stored-corpus.test.ts`، `stored-corpus-source.ts`، `tooling/citations-stored-source-contract.test.ts`، `docs/adr/0087-citations-stored-source.md`. ویرایشِ حداقلی: `src/app/citations/{check-view.ts,workbench.tsx,page.tsx}` (افزودنی)، `tooling/ci-tests.ts` (فقط کف)، `AGENTS.md`، `docs/known-pitfalls.md`.

## ممنوع
`src/modules/*`، `registry.ts`، `shared-types`، `src/db/*`، هر تستِ موجود، هر نوشتن/مهاجرت در پایگاه، هر دادهٔ واقعیِ قانون.

## قرارداد
`loadStoredCorpus(reader, options) → Promise<StoredCorpusState>` (هرگز پرتاب نمی‌کند)؛ `getStoredCorpusState(schema?)`؛ `describeStored(state)`.

## معیار پذیرش
- فقط `readCorpus`؛ هر شکست/مهلت/دادهٔ خراب/حجمِ بیش‌ازسقف ⇒ حالتِ بستهٔ «در دسترس نیست».
- نبودِ `DATABASE_URL` صفحه را نمی‌اندازد.
- پیش‌فرضِ میز نمونهٔ ساختگی؛ پایگاهِ ذخیره‌شده فقط با کنشِ صریح؛ هر نتیجه برچسبِ منبع/اثرِ انگشت دارد.
- حکمِ میز روی پایگاه = حکمِ همان متن روی JSON.

## تست‌های مورد انتظار
واحد + پایگاهِ واقعی (۲۷)، قرارداد (۱۱) — نک. ADR-0087 «اثبات».

## خارج از کار
Route Handler، احرازِ هویت، ورودیِ ساختاریافته، بارگذاریِ قانونِ واقعی، آزمونِ مرورگری، تغییرِ تستِ موجود.

## وابستگی‌ها
`legal-kb-store` (done)، `legal-kb-schema` (done)، 0083 `citations-workbench` (done).

## فایل‌های مرجع برای خواندن
`src/modules/legal-kb-store/README.md`، `docs/adr/0086-citations-workbench.md`.
