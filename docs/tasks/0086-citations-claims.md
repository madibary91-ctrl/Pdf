# citations-claims — میزِ ارجاعِ ساختاریافته در `/citations/claims`

## هدف (یک جمله)
لایهٔ ۱ی `citation-verifier` (`verifyCitations`) در رابط قابلِ‌استفاده شود: ورودیِ JSONِ ساختاریافته ⇒ حکمِ هر ارجاع ⇒ خروجیِ امنِ بازبررسی‌شده، با همان اصولِ «فقط accepted سبز است» و «ارجاعِ نامعتبر هرگز خروجی نمی‌شود».

## زمینه
README ماژولِ `citation-verifier` («دو لایهٔ دفاع») و handoff 0087 «گام بعد» ۲. ADR-0089. آزمون‌های قفل‌شدهٔ ADR-0086/0087/0088 (فهرستِ importهای `workbench.tsx`، ممنوعیتِ `verifyCitation` در آن) نباید عوض شوند؛ بنابراین حالتِ دوم صفحهٔ جداست.

## ماژول و پوشه‌های مجاز
افزودن: `src/app/citations/{claims-view.ts,claims-view.test.ts,claims-sample.ts,claims-render.test.ts,modes-nav.tsx}`، `src/app/citations/claims/{page.tsx,claims-workbench.tsx}`، `tooling/citations-claims-contract.test.ts`، `docs/adr/0089-citations-claims.md`. ویرایشِ حداقلی: `src/app/citations/check-view.ts` (فقط `export` کردنِ `validityText`)، `src/app/citations/page.tsx` (یک خط: سویچِ حالت‌ها)، `tooling/ci-tests.ts` (فقط کف)، `AGENTS.md`، `docs/known-pitfalls.md`.

## ممنوع
`src/modules/*`، `registry.ts`، `shared-types`، `src/db/*`، `workbench.tsx`، `site-nav.tsx`، هر تستِ موجود، وابستگیِ تازه، تغییرِ برچسب‌ها/رنگ‌ها یا سقف‌های میزِ متن، رفتارِ نوشتن/مهاجرتِ پایگاه.

## قرارداد
بدونِ تغییرِ قرارداد. `runClaimsCheck(input) → Result<ClaimsView, CheckFailure>` و `buildClaimsView(index, json, iso, allowUnverified, engine?)`؛ `CheckFailure` همان نوعِ میزِ متن.

## معیار پذیرش
- کلیدِ ناشناخته (از جمله `qoute`) هرگز پذیرفته نمی‌شود و ردیفِ ردشده می‌ماند؛ شمارِ ردیف‌ها همیشه با ورودی برابر است.
- فهرستِ تهی «همه معتبرند» نشان داده نمی‌شود.
- هر ردیفِ سالم همان حکمِ `verifyCitation` را می‌گیرد؛ خروجیِ امن به‌تنهایی دوباره کاملاً پذیرفته می‌شود وگرنه خطا.
- «پذیرفته» بدونِ نقل‌قول صریح علامت می‌خورد؛ نتیجهٔ کهنه قابلِ‌کپی نیست.

## تست‌های مورد انتظار
واحد (۳۵) + رندرِ سروری (۱۳) + قرارداد (۲۲) — نک. ADR-0089 «اثبات».

## خارج از کار
آزمونِ مرورگری، احرازِ هویت، تغییرِ ماژولِ `citation-verifier`، اتصال به `ai-orchestrator`، تغییرِ تستِ موجود.

## وابستگی‌ها
0085 `citations-perf` (done)، 0084 `citations-stored-source` (done)، 0083 `citations-workbench` (done).

## فایل‌های مرجع برای خواندن
`src/modules/citation-verifier/README.md`، `docs/adr/0088-citations-perf.md`، `src/app/citations/check-view.ts`.
