# rate-purge-freshness — کهنگیِ «زنده ولی ساکت» برای حلقهٔ نگهداشتِ ذخیرهٔ نرخ

## هدف (یک جمله)
حلقه‌ای که `running` است، شکستی نشمرده و `halted` هم نیست ولی بی‌صدا ساکت شده را از بیرون (روی `/api/health/rate-purge/ready`) دیدنی کنیم، بی‌آن‌که هیچ آزمونِ موجودی را عوض کنیم.

## زمینه (حداکثر چند خط)
«گام بعد ۱» در handoff 0105: «`lastSuccessAtMs` در حلقه + کهنگی در پروب». ADR-0106 صریح گفت «پروب زنده‌ولی‌ساکت را نمی‌بیند». قیدِ آهنین: آزمون‌های موجود (ازجمله `Object.keys` ی حلقه، شکلِ دقیقِ `status()` در حالتِ بی‌ساعت، هشت‌کلیدیِ `LoopView`، هفت‌کلیدیِ `detail`، فهرستِ بستهٔ exportهای پروب و فراخوانیِ دقیقِ `publishRatePurgeProbe(globalThis, outcome)`) نباید بشکنند؛ طراحی از همین قیدها بیرون آمد (ADR-0107).

## ماژول و پوشه‌های مجاز
ویرایش: `src/modules/rate-store-purge/{types,config,loop}.ts` (+README)، `src/modules/rate-store-purge-bootstrap/bootstrap.ts` (فقط انتقالِ ساعتِ تزریقیِ خودش به حلقه)، `src/modules/rate-purge-probe/{types,snapshot,evaluate,index}.ts` (+README)، `src/instrumentation-rate-purge-probe.ts`، `AGENTS.md`، `ARCHITECTURE.md`، `docs/known-pitfalls.md`، `tooling/ci-tests.ts` (فقط کف). افزودن: چهار فایلِ آزمونِ تازه، ADR-0107، این task، handoff 0106.

## ممنوع
هر آزمونِ موجود (هیچ‌کدام تغییر نمی‌کند؛ `Test-Change-Approved` لازم نیست)، `src/instrumentation.ts`، `src/instrumentation-rate-purge.ts`، مسیرهای `src/app`، `registry.ts`، `/api/health`ی پایه، env تازه، `Date`/`performance` در ماژولِ حلقه، و هر تغییر برای محدودیت‌های محیطیِ ویندوز (`ERR_IPC_CHANNEL_CLOSED`، `gate-floor.test.ts`، `schema-ensure-key-parity`) و تستِ ناپایدارِ `settlement-bootstrap/bootstrap.test.ts`.

## قرارداد
حلقه: `clock?: {now(): number}`؛ با آن `status()` سه کلیدِ `lastSuccessAtMs | dueAtMs | observedAtMs` می‌گیرد (بی‌آن نمی‌گیرد). پروب: کلیدِ اختیاریِ `timing:{nowMs,dueAtMs,lastSuccessAtMs}` کنارِ `loop` ← `detail.freshness` و `LOOP_STALE` (فقط ready).

## معیار پذیرش
- بی‌ساعت: شکلِ `status()` و رفتارِ حلقه و پروب دقیقاً مثلِ پیش؛ ساعتِ بد هرگز حلقه را نمی‌شکند و زمان‌بندی را عوض نمی‌کند (آزمونِ همارزی).
- `dueAtMs` همیشه برابرِ نزدیک‌ترین زمان‌سنجِ زنده (آزمونِ ویژگیِ تصادفی)؛ `lastSuccessAtMs` یکنوا و ≤ `observedAtMs`.
- مرزِ دقیقِ `> ۳۰ ثانیه`؛ فقط `running`؛ ترتیبِ `HALTED/STOPPING ⇒ FAILING ⇒ STALE`؛ `timing` نامعتبر ⇒ `INVALID_SNAPSHOT`.
- سرتاسری با بوتِ واقعی: ساکت ⇒ ۵۰۳ ⇒ بازیابی؛ ساعتِ بد؛ stop.
- هیچ آزمونِ موجود تغییر نکرده؛ کف به شمارِ دقیقِ جدید؛ `ARCHITECTURE.md` با نگهبانِ ADR-0102 سبز.

## تست‌های مورد انتظار
عادی، مرزی، خطا (هر ساعتِ بد)، خصمانه (getter/prototype)، ویژگیِ تصادفی، سرتاسری با بوتِ واقعی، جهش‌های دستی.

## خارج از کار
لاگِ شکستِ دوره‌ایِ دسته‌ها با دبونس، سقفِ ردیف/نقشِ نگهداشت، ترتیبِ خاموشیِ مشترک، وصلِ پلتفرم به مسیرها، `auth/*`، آداپتورِ پیامک.

## وابستگی‌ها
ADR-0106 / ADR-0105 / ADR-0104؛ task 0103.

## فایل‌های مرجع برای خواندن
`docs/handoffs/0105-rate-purge-probe.md`، `src/modules/rate-store-purge/loop.ts`، `src/modules/rate-purge-probe/evaluate.ts`، `tooling/rate-purge-probe-source.test.ts`.

## بازبینی و ریسک
`ci-tests.ts` مسیرِ پرریسک است ⇒ تگِ `pre-risk/20270118-rate-purge-freshness` پیش از نوشتن و `Risk-Tag` در کامیت (G8). `humanReview:false` برای ماژول‌ها دست‌نخورده (ADR-0107 بند ۱۱؛ مالک بازبینی کند).

## تعریفِ «تمام شد»
آزمون‌های جدید و دروازهٔ کامل سبز، کف بالا رفته، سند و AGENTS.md روزآمد، یادداشتِ تحویل ۰۱۰۶، پچ و bundle در Gofile.
