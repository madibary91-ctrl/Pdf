# citations-answer-audit — بازرسیِ مستقلِ پاسخِ ارکستراتور در `/citations/answer`

## هدف (یک جمله)
یک `Answer`ِ ارکستراتور (JSON) مستقل از ادعای خودش بازرسی شود: هم‌خوانیِ درونی، بازتولیدِ هر ارجاع در `asOf`، و کهنه‌شدنِ آن در تاریخِ بازرسی؛ با همان اصلِ «فقط accepted سبز است» و «ارجاعِ نامعتبر هرگز خروجی نمی‌شود».

## زمینه
handoff 0088 «گام بعد» ۴ («اتصالِ خروجیِ `ai-orchestrator` به میزِ ساختاریافته»). ADR-0090. آزمون‌های قفل‌شدهٔ ADR-0086…0089 (فهرستِ importهای دو میزِ موجود) نباید عوض شوند؛ پس صفحهٔ جدا و مدِ سومِ سویچ.

## ماژول و پوشه‌های مجاز
افزودن: `src/app/citations/{answer-audit.ts,answer-audit.test.ts,answer-sample.ts,answer-render.test.ts}`، `src/app/citations/answer/{page.tsx,answer-workbench.tsx}`، `tooling/{citations-answer-parity.test.ts,citations-answer-contract.test.ts}`، `docs/adr/0090-citations-answer-audit.md`. ویرایشِ حداقلی: `src/app/citations/modes-nav.tsx` (مدِ سوم)، `tooling/ci-tests.ts` (فقط کف)، `AGENTS.md`، `docs/known-pitfalls.md`.

## ممنوع
`src/modules/*`، `registry.ts`، `shared-types`، `src/db/*`، `workbench.tsx`، `claims-workbench.tsx`، `claims-view.ts`، `check-view.ts`، `site-nav.tsx`، هر تستِ موجود، وابستگیِ تازه، import از `@/modules/ai-orchestrator` در بستهٔ مرورگر، رفتارِ نوشتن/مهاجرتِ پایگاه، ساختنِ «نسخهٔ پاک‌شدهٔ قابلِ کپی» از پاسخِ ردشده.

## قرارداد
بدونِ تغییرِ قرارداد. `runAnswerAudit(input) → Result<AnswerAudit, CheckFailure>`، `readAnswer(json)`، `buildAnswerAudit(index, answer, isoCheckedOn, allowUnverified, engine?)`، `integrityFindings(answer)`.

## معیار پذیرش
- پاسخِ نمایش‌داده‌شدهٔ بی‌ارجاع، نشانهٔ بی‌پشتوانه، ارجاعِ بی‌نشانه، `quotes`ِ نبوده/غلطِ‌املایی و ارجاعِ بازتولیدنشده هرگز `pass` نمی‌شوند.
- پاسخِ نمایش‌داده‌نشدهٔ سالم «معتبر» نیست؛ `nothing-to-audit` است.
- هر ردیفِ سالم همان حکمِ `verifyCitation` را می‌گیرد (۲۰۰ پاسخِ تعیینی)؛ `pass` ⇔ هیچ یافته و هر ردیف در هر دو تاریخ پذیرفته.
- `Answer`ِ ارکستراتورِ واقعی در هر پنج وضعیت از مرزِ ورودی می‌گذرد و دست‌کاریِ آن گرفته می‌شود.
- دستورِ نشانه‌ها و علامتِ حذف با ماژول parity دارند.

## تست‌های مورد انتظار
واحد (۲۵۰) + رندرِ سروری (۱۳) + parity/ارکستراتورِ واقعی (۱۳) + قرارداد (۲۴) — جمعاً ۳۰۰ — نک. ADR-0090 «اثبات».

## خارج از کار
آزمونِ مرورگری، احرازِ هویت، اتصالِ زندهٔ ارکستراتور به رابط، تغییرِ `citation-verifier`/`ai-orchestrator`، سخت‌گیریِ کلیدِ ناشناخته در خودِ ماژول، تغییرِ تستِ موجود.

## وابستگی‌ها
0086 `citations-claims` (done)، 0085 `citations-perf` (done)، 0084 `citations-stored-source` (done)؛ ماژول‌های `ai-orchestrator` و `citation-verifier` (فقط خواندنی، از طریقِ آزمون).

## فایل‌های مرجع برای خواندن
`src/modules/ai-orchestrator/README.md`، `src/modules/ai-orchestrator/markers.ts`، `docs/adr/0089-citations-claims.md`، `src/app/citations/claims-view.ts`.
