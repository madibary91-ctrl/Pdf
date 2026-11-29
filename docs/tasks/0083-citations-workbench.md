# citations-workbench — میزِ راستی‌آزماییِ ارجاع در رابط (`/citations`)

## هدف (یک جمله)
کاربر/حقوقدان بتواند متنی را در مرورگر بدهد و برای هر ارجاعِ درون‌متن، حکمِ `citation-verifier` در تاریخِ انتخابی، متنِ علامت‌گذاری‌شده و متنِ پاک‌سازی‌شده را ببیند.

## زمینه
handoff 0084 «گام بعد» (زیرساخت) را عمداً کنار گذاشتم؛ ماژولِ `citation-verifier` (ADR-0011) تنها ماژولِ 🔴 بدونِ رابطِ کاربری بود. ADR-0086.

## ماژول و پوشه‌های مجاز
افزودن: `src/app/citations/` (`page.tsx`، `workbench.tsx`، `check-view.ts`، `check-view.test.ts`)، `tooling/citations-page-contract.test.ts`، `docs/adr/0086-citations-workbench.md`. ویرایشِ حداقلی: `src/app/_components/site-nav.tsx` (یک سطر)، `AGENTS.md`، `docs/known-pitfalls.md`.

## ممنوع
`src/modules/*`، `registry.ts`، `shared-types`، `src/db/*`، هر تستِ موجود، هر عددِ/نامِ قانونِ واقعی.

## قرارداد
ورودی: `CheckInput` (JSON پایگاه، تاریخِ جلالی، متن، `allowUnverified`، سندِ پیش‌فرض). خروجی: `Result<CheckView, CheckFailure>` — `src/app/citations/check-view.ts`.

## معیار پذیرش
- فقط `accepted` سبز/زرد است؛ هر چیزِ دیگر رد؛ بی‌ارجاع ≠ همه‌معتبر.
- الحاقِ بخش‌ها = متنِ اصلی؛ بازه‌ی ناسازگار ⇒ خطا؛ متنِ پاک‌سازی‌شده دوباره سنجیده می‌شود.
- بی‌شبکه/ذخیره‌سازی/HTMLِ خام؛ `allowUnverified` پیش‌فرض خاموش.

## تست‌های مورد انتظار
واحد (۲۹)، قرارداد (۱۴) — نک. ADR-0086 «اثبات».

## خارج از کار
اتصال به `legal-kb-store`، ورودیِ ساختاریافته، آزمونِ مرورگری، داده‌ی واقعیِ قانون.

## وابستگی‌ها
`citation-verifier` (done)، `legal-kb-schema` (done)، `jalali-date` (done).

## فایل‌های مرجع برای خواندن
`src/modules/citation-verifier/README.md`، `src/app/kb-schema/workbench.tsx` (الگوی میز).
