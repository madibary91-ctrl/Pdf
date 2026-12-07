# rate-purge-probe — پروبِ سلامتِ حلقهٔ نگهداشتِ ذخیرهٔ نرخ

## هدف (یک جمله)
وضعیتِ حلقهٔ نگهداشتِ نرخ (بوتِ شکست‌خورده، خاموشِ صریح، halted، شکستِ پیاپی با آخرین SQLSTATE، saturated) را روی سه مسیرِ `/api/health/rate-purge/{live,startup,ready}` دیدنی کنیم، بی‌آن‌که `/api/health`ی پایه یا هیچ آزمونِ موجودی را عوض کنیم.

## زمینه (حداکثر چند خط)
«گام بعد ۱» در handoff 0104: «پروبِ ready و پایش». تصمیمِ «آیا حلقهٔ ناسالم ready را ۵۰۳ کند؟» به عامل واگذار شد (ADR-0106 بند ۴). الگو: `health/policy/*` (ADR-0076) با ماژولی که به منبعِ حقیقت import نمی‌دهد.

## ماژول و پوشه‌های مجاز
افزودن: `src/modules/rate-purge-probe/` (لایهٔ ۶، بی‌وابستگی)، `src/instrumentation-rate-purge-probe.ts` (+آزمون)، `src/app/api/health/rate-purge/{live,startup,ready}/route.ts` (+`probes.test.ts`)، `tooling/rate-purge-probe-source.test.ts`، ADR-0106، این task، handoff 0105. ویرایش حداقلی: `src/instrumentation-rate-purge.ts` (گرفتنِ نتیجهٔ بوت و یک فراخوانیِ انتشار)، `registry.ts` (یک ردیف + یک عبارتِ کهنه)، `ci-tests.ts` (فقط کف)، `AGENTS.md`، `ARCHITECTURE.md`، `docs/known-pitfalls.md`، README ی ماژولِ بوت (یک بندِ کهنه).

## ممنوع
هر آزمونِ موجود (هیچ‌کدام تغییر نمی‌کند)، `src/instrumentation.ts`، `/api/health`ی پایه و پروب‌های تسویه/سیاست، ماژولِ بوت و حلقه (کد)، import از ماژولِ بوت/حلقه/ذخیره در پروب یا مسیرهای `src/app` (نگهبان‌های «وصل‌نشدن» قرمز می‌شوند)، env تازه، و هر تغییر برای محدودیت‌های محیطیِ ویندوز (`ERR_IPC_CHANNEL_CLOSED`، `gate-floor.test.ts`، `schema-ensure-key-parity`).

## قرارداد
`probeHttpResponse(store, kind) → Response`؛ `probeRatePurge(store, kind) → {httpStatus, body:{probe,ok,state,reason,detail}}`؛ `installProbeSource(store, {read})`؛ هیچ‌کدام نمی‌پرتابد. جدولِ تصمیم: README ی ماژول و ADR-0106.

## معیار پذیرش
- هر «نمی‌دانم» ⇒ startup/ready ۵۰۳؛ خاموشِ صریح ۲۰۰ با `state:"disabled"`؛ live همیشه ۲۰۰.
- ready: ۲۰۰ فقط با دستگیرهٔ running و حلقهٔ idle/running و کمتر از ۳ شکستِ پیاپی؛ halted/stopping/failing/missing ⇒ ۵۰۳ با دلیلِ بسته؛ saturated هشدار؛ بازیابی بی‌کش.
- بدنهٔ بسته؛ نشتِ قناری (متنِ خطا، رشتهٔ اتصال، فیلدِ بیگانه، `issues`) صفر؛ getter/prototype خصمانه بی‌پرتاب.
- سرتاسری با بوتِ واقعی: خاموش، env نامعتبر، پیکربندیِ ناسازگار، پایگاهِ در دسترس نیست، زمان‌سنجِ پرتابگر، شروعِ سالم ← ناسالم ← بازیابی ← stop، دو بوتِ هم‌زمان.
- برابریِ کپی‌های عمدی با منبعِ حقیقت؛ هیچ آزمونِ موجود تغییر نکرده؛ کفِ دروازه به شمارِ دقیقِ جدید بالا رفته؛ `ARCHITECTURE.md` با نگهبانِ ADR-0102 سبز.

## تست‌های مورد انتظار
عادی، مرزی، خطا (هر کدِ بسته)، نشت (قناری)، خصمانه (getter/prototype)، سرتاسری با بوتِ واقعی، جهش‌های دستی.

## خارج از کار
وصلِ پلتفرم به مسیرها یا `/api/health`ی پایه، `lastSuccessAtMs` در حلقه (تشخیصِ «زنده ولی ساکت»)، لاگِ شکستِ دوره‌ای با دبونس، سقفِ ردیف/نقشِ نگهداشت، ترتیبِ خاموشی، routeهای `auth/*`.

## وابستگی‌ها
ADR-0105 / ADR-0104 / ADR-0076؛ task 0102.

## فایل‌های مرجع برای خواندن
`src/modules/tool-policy-bootstrap/http.ts` (الگو)، `src/app/api/health/policy/`، `src/instrumentation-rate-purge.ts`، `docs/handoffs/0104-rate-store-purge-bootstrap.md`.

## بازبینی و ریسک
`registry.ts` و `ci-tests.ts` مسیرِ پرریسک‌اند ⇒ تگِ `pre-risk/20270117-rate-purge-probe` پیش از نوشتن و `Risk-Tag` در کامیت (G8). خودِ ماژول `humanReview:false` (ADR-0106 بند ۱۱؛ مالک بازبینی کند).

## تعریفِ «تمام شد»
آزمون‌های جدید و دروازهٔ کامل سبز، کف بالا رفته، سند و AGENTS.md روزآمد، یادداشتِ تحویل ۰۱۰۵، پچ و bundle در Gofile.
