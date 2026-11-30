# rate-store-purge-bootstrap — اتصالِ حلقهٔ نگهداشتِ ذخیرهٔ نرخ به بوتِ برنامه

## هدف (یک جمله)
حلقهٔ `rate-store-purge` (ADR-0104) را با env شکست‌بسته و پیش‌فرضِ خاموش به بوتِ Next وصل کنیم، بی‌آن‌که پیکربندیِ بد اتصالی بگیرد، شکستِ بوت اجاره‌ای نشت دهد یا خاموشی استخرِ مشترک را ببندد.

## زمینه (حداکثر چند خط)
«گام بعد ۱» در handoff 0103. الگو: `tool-policy-bootstrap`/`settlement-bootstrap` (ADR-0076) بدونِ میزبانِ سنگین. ADR-0105.

## ماژول و پوشه‌های مجاز
افزودن: `src/modules/rate-store-purge-bootstrap/` (لایهٔ ۶)، `src/instrumentation-rate-purge.ts` (+آزمون)، `src/instrumentation.rate-purge.test.ts`، `tooling/rate-store-purge-bootstrap-source.test.ts`، `tooling/rate-store-purge-bootstrap.pg.test.ts`، ADR-0105، این task، handoff 0104. ویرایش حداقلی: `src/instrumentation.ts` (یک try/catch)، `registry.ts` (یک ردیف + یک عبارتِ کهنه)، `ci-tests.ts` (فقط کف)، `AGENTS.md`، `ARCHITECTURE.md`، `docs/known-pitfalls.md`، یک جمله در README ی `rate-store-purge`، و دو فایلِ آزمونِ موجود (با `Test-Change-Approved`، ADR-0105 بند ۸).

## ممنوع
هر آزمونِ موجود جز دو فایلِ بالا، ویرایشِ ADR/handoff/task قبلی، `src/app` و `/api/health`، تغییرِ حقوق/مهاجرتِ ذخیره، `close`/`exit` در ماژول، و هر تغییر برای محدودیت‌های محیطیِ ویندوز (`ERR_IPC_CHANNEL_CLOSED`، `gate-floor.test.ts`، `schema-ensure-key-parity`).

## قرارداد
`startRatePurgeBootstrap(config) → {status:"disabled"} | {status:"started",created,handle} | {status:"failed",code,issues}`؛ هرگز نمی‌پرتابد. `handle = {status(), stop()}`؛ `getRatePurge(store)`. جزئیات: ADR-0105 و README.

## معیار پذیرش
- خاموشِ پیش‌فرض بی‌اثر؛ env نامعتبر/ناقص/ناشناخته ⇒ شکست با نامِ متغیر؛ پیکربندیِ بد بی‌اتصال؛ singleton هم‌زمان؛ شکستِ بوت ⇒ release و ظرفِ پاک؛ stop مرتب/سیگنال/در حینِ بوت/idempotent؛ release نه close؛ بی‌نشتِ مقدار/متن.
- PG واقعی: پسماندِ منقضی پاک و زنده سالم؛ `NOT_MIGRATED` دیده و بازیابی؛ نامِ شِمای بد بی‌اتصال؛ گلوی واقعی؛ استخر پس از stop زنده.
- هیچ آزمونِ موجود تغییر نکرده جز دو فایلِ مصوب؛ کفِ دروازه به شمارِ دقیقِ جدید بالا رفته؛ `ARCHITECTURE.md` با نگهبانِ ADR-0102 سبز.

## تست‌های مورد انتظار
عادی، مرزی، خطا (هر کدِ بسته)، نشت (قناری)، هم‌زمانی، جهش‌های دستی، PG واقعی.

## خارج از کار
پروبِ ready و `/api/health`، لاگِ شکستِ دوره‌ایِ دسته‌ها، سقفِ ردیف، نقشِ نگهداشتِ جدا، انتخابِ «یک نمونه»، ترتیبِ خاموشیِ میانِ مصرف‌کنندگانِ استخر، routeهای `auth/*`.

## وابستگی‌ها
ADR-0104 / ADR-0099 / ADR-0103 / ADR-0076؛ task 0101.

## فایل‌های مرجع برای خواندن
`src/modules/tool-policy-bootstrap/` (الگو)، `src/instrumentation-policy.ts`، `src/db/pool-lease.ts`، `docs/handoffs/0103-rate-store-purge.md`.

## بازبینی و ریسک
`registry.ts`، `ci-tests.ts` و `src/instrumentation.ts` مسیرِ پرریسک‌اند ⇒ تگِ `pre-risk/20270116-rate-store-purge-bootstrap` پیش از نوشتن و `Risk-Tag` در کامیت (G8). خودِ ماژول `humanReview:false` (ADR-0105 بند ۷؛ مالک بازبینی کند).

## تعریفِ «تمام شد»
آزمون‌های جدید و دروازهٔ کامل سبز، کف بالا رفته، سند و AGENTS.md روزآمد، یادداشتِ تحویل ۰۱۰۴، پچ و bundle در Gofile.
