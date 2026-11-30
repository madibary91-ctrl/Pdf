# rate-store-purge — حلقهٔ نگهداشتِ دوره‌ایِ ذخیرهٔ نرخ

## هدف (یک جمله)
`purgeExpired` ی `rate-store-pg` را با یک حلقهٔ آزموده، کران‌دار، مهلت‌دار و قابل‌پایش دوره‌ای اجرا کنیم تا رشدِ `rate_state` بی‌صدا نماند و حقِ `DELETE` (ADR-0103) مصرفِ واقعی داشته باشد.

## زمینه (حداکثر چند خط)
«گام بعد ۱» در handoff 0102. README ی `rate-store-pg` فقط یک `setInterval` که شکست را می‌بلعد پیشنهاد کرده بود. الگو: `tool-policy-refresher` (ADR-0072). ADR-0104.

## ماژول و پوشه‌های مجاز
افزودن: `src/modules/rate-store-purge/` (لایهٔ ۵، بی‌وابستگی، خالص)، `tooling/rate-store-purge-purity.test.ts`، `tooling/rate-store-purge-source.test.ts`، `tooling/rate-store-purge-contract.pg.test.ts`، ADR-0104، این task، handoff 0103. ویرایش حداقلی: `registry.ts` (یک ردیف)، `ci-tests.ts` (فقط کف)، `AGENTS.md`، `ARCHITECTURE.md` (همگام‌سازی)، `docs/known-pitfalls.md`، یک جمله در README ی `rate-store-pg`، و **یک خطِ لنگر** در `tooling/architecture-map.repo.test.ts` (با `Test-Change-Approved`).

## ممنوع
هر آزمونِ موجود (جز همان لنگر)، ویرایشِ ADR/handoff/task قبلی، `src/app`، `src/instrumentation*`، تغییرِ حقوق/مهاجرتِ ذخیره، import از ماژولِ دیگر، حذفِ ردیفِ زنده، و هر تغییر برای محدودیت‌های محیطیِ ویندوز (`ERR_IPC_CHANNEL_CLOSED`، `gate-floor.test.ts`، `schema-ensure-key-parity`).

## قرارداد
`createRatePurgeLoop(options) → {ok:true,value:{start,stop,status}} | {ok:false,error}`؛ هرگز نمی‌پرتابد. جزئیات: ADR-0104 و README ی ماژول.

## معیار پذیرش
- دور/دسته/سقف/`saturated`، پس‌رو، لرزشِ فقط‌کاهشی، مهلتِ هر دسته، نتیجهٔ نامعتبر، شکستِ زمان‌بندی، `stop` قطعی (آزمون‌های واحد + مدل‌محورِ ۴۰۰ دنباله).
- PG واقعی: پسماندِ منقضی دسته‌دسته پاک و زنده‌ها سالم؛ `NOT_MIGRATED` و `42501` با کدِ بسته و بازیابی؛ دو نمونهٔ هم‌زمان بی‌شمارشِ دوباره؛ زمان‌سنجِ واقعیِ Node.
- کران‌ها/کدها ≡ `rate-store-pg`؛ سازگاریِ ساختاری با `PgRateStore` و زمان‌سنجِ ریشه (`tsc`)؛ به `src/app` وصل نیست.
- هیچ آزمونِ موجود تغییر نکرده جز لنگرِ بالا؛ کفِ دروازه به شمارِ دقیقِ جدید بالا رفته؛ `ARCHITECTURE.md` با نگهبانِ ADR-0102 سبز.

## تست‌های مورد انتظار
عادی، مرزی (هر کران)، خطا (هر کدِ بسته، کدِ ناشناخته/پروتوتایپ)، نشت (قناری)، مدل‌محور، PG واقعی، زمان‌سنجِ واقعی.

## خارج از کار
اتصال به `src/app`/بوت/`/api/health`، سقفِ تعدادِ ردیف، نقشِ نگهداشتِ جدا، انتخابِ «یک نمونه»، لاگ/متریک.

## وابستگی‌ها
ADR-0099 / ADR-0103 / ADR-0072؛ task 0100 (rate-store-grants).

## فایل‌های مرجع برای خواندن
`src/modules/tool-policy-refresher/` (الگو)، `src/modules/rate-store-pg/store.ts` (`purgeExpired`)، `docs/handoffs/0102-rate-store-grants.md`.

## بازبینی و ریسک
`registry.ts` و `ci-tests.ts` مسیرِ پرریسک‌اند ⇒ تگِ `pre-risk/20270115-rate-store-purge` پیش از نوشتن و `Risk-Tag` در کامیت (G8). خودِ ماژول `humanReview:false` (دلیل: ADR-0104 بند ۹).

## تعریفِ «تمام شد»
آزمون‌های جدید و دروازهٔ کامل سبز، کف بالا رفته، سند و AGENTS.md روزآمد، یادداشتِ تحویل ۰۱۰۳، پچ و bundle در Gofile.
