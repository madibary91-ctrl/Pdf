# rate-store-grants — CLIِ حقوقِ نقشِ زمانِ اجرای ذخیرهٔ نرخ

## هدف (یک جمله)
مدیرِ پایگاه با یک فرمانِ رسمی و تأییدپذیر (`plan` ← `apply` ← `verify`) نقشِ برنامهٔ ذخیرهٔ نرخ را دقیقاً به قراردادِ کمترین‌امتیاز (از جمله `UPDATE` ستونی و `DELETE` فقط روی `rate_state`، هرگز `TRUNCATE`) همگرا کند و هر رانشِ حق را بگیرد.

## زمینه (حداکثر چند خط)
«گام بعد ۱» در handoff 0099 و 0101: بلوکِ `GRANT`ِ README ی `rate-store-pg` (ADR-0099) فقط مستند است؛ CLIِ مهاجرت (ADR-0100) آماده است. الگو: `identity-grants` (ADR-0095). ADR-0103.

## ماژول و پوشه‌های مجاز
افزودن: `src/modules/rate-store-grants/` (لایهٔ ۵، بی‌وابستگی)، `tooling/cli/rate-store-grants.ts`، `tooling/cli/rate-store-grants-pg.ts`، سه آزمونِ `tooling/rate-store-grants-*.test.ts`، `docs/runbooks/rate-store-grants.md`، ADR-0103، این task، handoff 0102. ویرایش حداقلی: `registry.ts` (یک ردیف)، `git-discipline.ts` (`HIGH_RISK_MODULES`)، `package.json` (فقط اسکریپت)، `ci-tests.ts` (فقط کف)، `AGENTS.md`، `ARCHITECTURE.md` (همگام‌سازی)، `docs/high-risk-areas.md`، `docs/known-pitfalls.md`، یک جمله در README ی `rate-store-pg`.

## ممنوع
هر آزمونِ موجود، ویرایشِ ADR/handoff/task قبلی، `src/app`، `src/instrumentation*`، import از ماژولِ دیگر، و هر تغییر برای محدودیت‌های محیطیِ ویندوز (`ERR_IPC_CHANNEL_CLOSED`، `gate-floor.test.ts`، `schema-ensure-key-parity`).

## قرارداد
`runRateStoreGrants({argv, env, ports}) → {exitCode, report}` (هرگز نمی‌پرتابد)؛ کدهای خروج ۰..۸؛ شِما فقط از `RATE_PG_SCHEMA`. جزئیات: ADR-0103 و README ی ماژول.

## معیار پذیرش
- قرارداد ایستا ≡ بلوکِ `GRANT`ِ README ی `rate-store-pg` (آزمونِ ایستا) و ≡ حقوقِ مؤثرِ PG واقعی (آزمونِ کاتالوگ).
- کفایت (آداپتورِ واقعی با نقشِ apply-شده: `read`، `swap` دو مسیر، `purgeExpired`، `status`)، ضرورتِ تک‌تکِ شش حق، دقتِ حقِ زیادِ جدولی/ستونی/PUBLIC/عضویت (از جمله `TRUNCATE`)، نقشِ خطرناک/مالک، معلق، هم‌زمانی.
- فرایندِ واقعیِ `npm run rate-store:grants`: یک خطِ JSON، stderr خالی، بی‌نشتِ رشتهٔ اتصال.
- هیچ آزمونِ موجود تغییر نکرده؛ کفِ دروازه به شمارِ دقیقِ جدید بالا رفته؛ `ARCHITECTURE.md` با نگهبانِ ADR-0102 سبز.

## تست‌های مورد انتظار
عادی، مرزی (فهرست‌سفیدِ نقش/شِما با ۳۰۰۰ نامِ تصادفی، ۲۰۰۰ محیطِ تصادفی)، خطا (هر کدِ خروج)، نشت (قناری)، PG واقعی، فرایندِ واقعی.

## خارج از کار
اتصال به `src/app`، زمان‌بندیِ `purgeExpired`، سقفِ ردیف، نقشِ نگهداشتِ جدا، استخراجِ کیتِ مشترکِ CLIها.

## وابستگی‌ها
ADR-0099 / ADR-0100 / ADR-0095؛ task 0097 (rate-store-migrate)، task 0092 (identity-grants).

## فایل‌های مرجع برای خواندن
`src/modules/identity-grants/` و `tooling/identity-grants-*.test.ts` (الگو)، `src/modules/rate-store-pg/README.md` (بلوکِ GRANT)، `docs/runbooks/rate-store-migrate.md`.

## بازبینی و ریسک
`rate-store-grants` در `HIGH_RISK_MODULES` ⇒ تگِ `pre-risk/20270114-rate-store-grants` پیش از نوشتن و `Risk-Tag` در کامیت (G8)؛ بازبینیِ انسانیِ مالکِ امنیت و مالکِ پایگاه لازم است.

## تعریفِ «تمام شد»
آزمون‌های جدید و دروازهٔ کامل سبز، کف بالا رفته، سند و AGENTS.md روزآمد، یادداشتِ تحویل ۰۱۰۲، پچ و bundle در Gofile.
