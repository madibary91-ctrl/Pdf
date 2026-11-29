# citations-perf — کارایی و تازگیِ نتیجه در میزِ `/citations`

## هدف (یک جمله)
هزینهٔ هر نویسه در میز از «بازسازیِ کاملِ پایگاه» به «فقط بررسیِ متن» برسد، بی‌آنکه نتیجهٔ کهنه‌ای قابلِ‌کپی یا بی‌علامت بماند.

## زمینه
handoff 0086 «گام بعد» ۱ و بندِ «پیامد»ِ ADR-0087 (هزینهٔ ویرایشِ متن اندازه‌گیری نشده). ADR-0088. آزمون‌های قفل‌شدهٔ ADR-0086/0087 نباید عوض شوند (`runCheck({ corpusJson: activeJson,`، فهرستِ importهای میز).

## ماژول و پوشه‌های مجاز
افزودن: `src/app/citations/prepared-corpus.test.ts`، `tooling/citations-perf-contract.test.ts`، `docs/adr/0088-citations-perf.md`. ویرایشِ حداقلی: `src/app/citations/{check-view.ts,workbench.tsx}` (افزودنی)، `tooling/ci-tests.ts` (فقط کف)، `AGENTS.md`، `docs/known-pitfalls.md`.

## ممنوع
`src/modules/*`، `registry.ts`، `shared-types`، `src/db/*`، هر تستِ موجود، importِ تازه در `workbench.tsx`، کشِ سراسری، تایمر/دبونس، وابستگیِ تازه، تغییرِ سقف‌ها یا برچسب‌ها.

## قرارداد
`prepareCorpus(json) → PreparedCorpus`؛ `CheckInput.prepared?` فقط راهنمای کش است (برابریِ دقیقِ JSON وگرنه نادیده)؛ امضا و رفتارِ بی‌`prepared`ِ `runCheck` بی‌تغییر.

## معیار پذیرش
- `runCheck` با/بی‌`prepared` برای هر ورودی نتیجهٔ یکسان می‌دهد؛ `prepared`ِ نامربوط هرگز حکم یا خطای اعتبارسنجی را عوض نمی‌کند.
- با کشِ منطبق هیچ `JSON.parse`ای در بررسیِ متن نیست.
- کادرهای ورودی بی‌درنگ‌اند؛ نتیجهٔ کهنه علامت دارد و کپی نمی‌شود.
- اعدادِ اندازه‌گیریِ واقعی (و محدودیتِ نبودِ مرورگر) در ADR ثبت است.

## تست‌های مورد انتظار
واحد (۱۲) + قرارداد (۹) — نک. ADR-0088 «اثبات».

## خارج از کار
Web Worker، ورودیِ ساختاریافته، آزمونِ مرورگری، احرازِ هویت، تغییرِ سقف‌ها، تغییرِ تستِ موجود.

## وابستگی‌ها
0084 `citations-stored-source` (done)، 0083 `citations-workbench` (done).

## فایل‌های مرجع برای خواندن
`docs/adr/0087-citations-stored-source.md`، `docs/adr/0086-citations-workbench.md`، `src/app/citations/check-view.ts`.
