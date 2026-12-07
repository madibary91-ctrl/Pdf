# rate-purge-failure-log — لاگِ دبونس‌شدهٔ شکستِ دسته‌های حلقهٔ نگهداشتِ ذخیرهٔ نرخ

## هدف (یک جمله)
شکستِ پیاپیِ دسته‌های حلقهٔ نگهداشت (و توقفِ زمان‌بندی) را، با کدِ بسته و بدونِ سیلِ لاگ، در لاگِ فرایند دیدنی کنیم — بی‌آن‌که هیچ آزمونِ موجودی را عوض کنیم.

## زمینه (حداکثر چند خط)
«گام بعد ۱» در handoff 0106: «لاگِ شکستِ دوره‌ایِ دسته‌ها با دبونس». تا ADR-0107 شکستِ پیاپی فقط در پروب/`status()` بود. قیدِ آهنین: فهرستِ فایل‌های منبعِ ماژولِ بوت، `Object.keys` ی حلقه، شکلِ `status()` و گلوی `instrumentation-rate-purge.ts` با آزمون قفل‌اند.

## ماژول و پوشه‌های مجاز
ویرایش: `src/modules/rate-store-purge/{types,config,loop,index}.ts` (+README)، `src/modules/rate-store-purge-bootstrap/{types,bootstrap}.ts` (+README)، `AGENTS.md`، `ARCHITECTURE.md`، `docs/known-pitfalls.md`، `tooling/ci-tests.ts` (فقط کف). افزودن: سه فایلِ آزمونِ تازه، ADR-0108، این task، handoff 0107.

## ممنوع
هر آزمونِ موجود (هیچ‌کدام تغییر نمی‌کند؛ `Test-Change-Approved` لازم نیست)، فایلِ منبعِ تازه در ماژولِ بوت، `src/instrumentation*.ts`، `src/app`، `registry.ts`، env تازه، `Date`/`console` در ماژول‌ها، و هر تغییر برای محدودیت‌های محیطیِ ویندوز (`ERR_IPC_CHANNEL_CLOSED`، `gate-floor.test.ts`، `schema-ensure-key-parity`).

## قرارداد
حلقه: `onEvent?(event)` با `PurgeLoopEvent = batch | halted`؛ بوت: `purge.loop.failing` (۳، ۶، ۱۲، …)، `purge.loop.recovered` (فقط پس از failing)، `purge.loop.halted` (بی‌دبونس).

## معیار پذیرش
- بی‌شنونده: رفتار/شکلِ حلقه مثلِ پیش؛ شنوندهٔ پرتابگر/ردشونده هیچ فرقی در وضعیت/تأخیر/فراخوانی نمی‌سازد.
- رویداد پس از کاملِ‌شدنِ زمان‌بندی (شنوندهٔ `stop()`زن تایمرِ یتیم نمی‌گذارد)؛ ترتیبِ `batch` سپس `halted`؛ دستهٔ رهاشده رویدادِ دوم ندارد.
- شکستِ ۱ و ۲ بی‌لاگ؛ لاگ در ۳·۲^k؛ حجمِ لگاریتمی؛ recovered فقط پس از failing و یک‌بار؛ ساعتِ بد فقط فاصله‌ها را `null` می‌کند.
- هیچ مقدارِ بیگانه (متنِ خطا/رشتهٔ اتصال) در لاگ نیست.
- سرتاسری با بوتِ واقعی هم‌زمان با `LOOP_FAILING` ی پروب.
- کف به شمارِ دقیقِ جدید؛ `ARCHITECTURE.md` با نگهبانِ ADR-0102 سبز.

## تست‌های مورد انتظار
عادی، مرزی، خطا (هر ساعتِ بد، هر رویدادِ بد)، خصمانه (getter/emit پرتابگر)، ویژگیِ تصادفی، سرتاسری، جهش‌های دستی.

## خارج از کار
لاگِ «بدونِ موفقیتِ بیش از N» (ساکتِ زنده)، سقفِ ردیف/نقشِ نگهداشت، ترتیبِ خاموشیِ مشترک، وصلِ پلتفرم به مسیرها، `auth/*`، آداپتورِ پیامک.

## وابستگی‌ها
ADR-0107 / ADR-0106 / ADR-0105 / ADR-0104؛ task 0104.

## فایل‌های مرجع برای خواندن
`docs/handoffs/0106-rate-purge-freshness.md`، `src/modules/rate-store-purge/loop.ts`، `tooling/rate-store-purge-bootstrap-source.test.ts`.

## بازبینی و ریسک
`ci-tests.ts` مسیرِ پرریسک است ⇒ تگِ `pre-risk/20270119-rate-purge-failure-log` پیش از نوشتن و `Risk-Tag` در کامیت (G8). `humanReview:false` دست‌نخورده (ADR-0108 بند ۱۲؛ مالک بازبینی کند).

## تعریفِ «تمام شد»
آزمون‌های جدید و دروازهٔ کامل سبز، کف بالا رفته، سند و AGENTS.md روزآمد، یادداشتِ تحویل ۰۱۰۷، پچ و bundle در Gofile.
