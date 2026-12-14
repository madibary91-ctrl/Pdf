# rate-store-purge-bootstrap — اتصالِ حلقهٔ نگهداشتِ ذخیرهٔ نرخ به بوتِ برنامه (برشِ ۰۱۰۴)

`rate-store-purge` (ADR-0104) حلقهٔ آزموده است ولی **هیچ‌کس آن را نمی‌ساخت**؛ بدونِ آن `rate_state` در تولید بی‌کران رشد می‌کند. این ماژول مرزِ برنامه است: env ← اعتبارسنجی ← پایگاه ← ذخیرهٔ PG ← حلقه ← singleton ← خاموشیِ مرتب. **پیش‌فرض خاموش است** (بدونِ `RATE_PURGE_LOOP=on` هیچ رفتاری عوض نمی‌شود). گلوی Node در `src/instrumentation-rate-purge.ts` است و `register()` آن را پس از تسویه و سیاست، در try/catchِ جدا صدا می‌زند.

## استفاده (استقرار)
```
RATE_PURGE_LOOP=on
RATE_PURGE_INTERVAL_MS=60000                  # الزامی: فاصلهٔ پایانِ یک دور تا آغازِ دورِ بعد
RATE_PURGE_ATTEMPT_DEADLINE_MS=10000          # الزامی: سقفِ انتظار برای یک دسته
RATE_PURGE_STORE_STATEMENT_TIMEOUT_MS=2000    # الزامی: statement/lock timeout ی ذخیره؛ رابطه: 3×این ≤ ATTEMPT_DEADLINE
# اختیاری (پیش‌فرض‌ها از rate-store-purge): RATE_PURGE_BATCH_LIMIT, RATE_PURGE_MAX_BATCHES_PER_RUN, RATE_PURGE_DRAIN_PAUSE_MS,
#   RATE_PURGE_RETRY_MS, RATE_PURGE_MAX_RETRY_MS, RATE_PURGE_JITTER_PERCENT (۱..۵۰؛ نبودن = بی‌لرزش), RATE_PURGE_SCHEMA (پیش‌فرض rate_limit)
```
ترتیبِ استقرار: `rate-store:migrate up` ← `rate-store:grants apply/verify` ← **سپس** `RATE_PURGE_LOOP=on` (همان زنجیرهٔ ADR-0103). نمونهٔ کدِ سمتِ ماژول: `startRatePurgeBootstrap({env, store: globalThis, openDatabase, timer, clock, [random, signals, log]})` ← `{status:"disabled"|"started"|"failed"}`؛ `getRatePurge(globalThis)?.status()` وضعیتِ زنده را می‌دهد.

## ناورداها
- **شکست‌بسته:** `RATE_PURGE_LOOP` فقط `on`/`off`/نبود؛ `ON`/`true`/`1` ⇒ `INVALID_ENV` (نه حدس). با `on`، سه عددِ بالا الزامی‌اند (بی‌پیش‌فرضِ حدسی؛ ADR-0104 بند ۵) و هر کلیدِ ناشناختهٔ `RATE_PURGE_*` خطاست (غلطِ املاییِ `INTERVAL_MSS` بی‌صدا پذیرفته نمی‌شد). `off` ⇒ حتی ظرف/پایگاه لمس نمی‌شود. فقط رقمِ لاتینِ مثبت؛ مقدار هرگز در پیام نمی‌آید.
- **اعتبارسنجیِ کاملِ بی‌پایگاه:** پیش از هر اتصال، یک حلقهٔ آزمایشیِ هرگز-شروع‌نشده و یک ذخیرهٔ آزمایشی (با پایگاهِ ساختگیِ هرگز-صدا-نخورده) ساخته می‌شود؛ بازه‌ها و رابطهٔ ۳× و نامِ شِما را همان ماژول‌ها می‌سنجند (منبعِ حقیقتِ یگانه) ⇒ `INVALID_CONFIG` با نامِ **متغیرِ env**. پیکربندیِ بد هیچ اتصالی از استخر نمی‌گیرد.
- **singleton همگام:** ادعای ظرف (`Symbol.for("legal-platform.rate-store-purge")` روی `globalThis`) پیش از اولین `await` است ⇒ دو بوتِ هم‌زمان یک پایگاه و یک حلقه (دومی `created:false`)؛ مقدارِ بیگانهٔ زیرِ کلید بازنویسی نمی‌شود (`STORE_INVALID`).
- **شکستِ بوت نشت نمی‌کند:** `openDatabase` پرتاب/نتیجهٔ ناقص ⇒ `DATABASE_UNAVAILABLE`؛ `timer.after` پرتاب ⇒ `START_FAILED` (`SCHEDULE_FAILED`)؛ در هر دو اجاره‌ای که گرفته شده `release` می‌شود و ظرف پاک می‌شود تا بوتِ بعدی بتواند دوباره بسازد. پیام/رشتهٔ اتصال/کلید بیرون نمی‌رود (فقط کدِ بسته و نامِ متغیر).
- **شکستِ زمانِ اجرا بلعیده نمی‌شود:** حلقه زنده می‌ماند (پس‌رو) و `status().loop.lastFailure` (`NOT_MIGRATED`، `DB_ERROR`، …) و `lastPgCode` (مثلاً **`42501`** = نقشِ برنامه حقِ `DELETE` ندارد ⇒ `rate-store:grants verify`) و `saturated` را نشان می‌دهد؛ ماژول هرگز مهاجرت نمی‌کند و حقی نمی‌دهد (آزمونِ PG: شِمای مهاجرت‌نشده ← `NOT_MIGRATED` ← پس از migrate همان حلقه خوب می‌شود).
- **خاموشیِ مرتب:** `SIGTERM`/`SIGINT` (منبعِ تزریقی) یا `handle.stop()` ⇒ شنونده‌ها برداشته، حلقه می‌ایستد (حداکثر تا `ATTEMPT_DEADLINE_MS`؛ `abandonedInFlight`)، سپس **فقط `release`** ی اجاره. هم‌زمان‌ها یک وعده‌اند؛ `stop` در حینِ بوت بوت را `START_FAILED/stopped-during-start` می‌کند و هیچ دسته‌ای نمی‌آید.
- **هرگز `close` و هرگز `exit`:** استخرِ `@/db` مالکِ برنامه/میزبان‌هاست؛ `handle.stop()` ی دستی نباید وبِ زنده را بی‌پایگاه کند (آزمونِ PG: پس از stop استخر هنوز کار می‌کند). خروجِ فرایند با Next یا میزبان‌های تسویه/سیاست است.
- بی‌import جز دو رابطِ عمومیِ `rate-store-pg` و `rate-store-purge`؛ هیچ `process`/`Date`/`Math.random`/`setTimeout`/`console` در ماژول نیست (آزمونِ منبع در `tooling/rate-store-purge-bootstrap-source.test.ts`).

## محدودیت‌ها (صادقانه)
- **پروبِ سلامت آمد (برشِ ۰۱۰۵، ADR-0106) ولی پلتفرم به آن وصل نیست:** `/api/health/rate-purge/{live,startup,ready}` (ماژولِ `rate-purge-probe`) `status()` را با اعتبارسنجیِ سخت می‌خواند (گلوی `src/instrumentation-rate-purge-probe.ts` پس از بوت منبع را نصب می‌کند)؛ `/api/health`ی پایه هنوز به حلقه وصل نیست و «حلقهٔ زنده ولی ساکت» دیده نمی‌شود (`status()` زمانِ آخرین موفقیت ندارد).
- **لاگِ شکستِ دسته‌ها دبونس‌شده است (ADR-0108)،** نه یک خط به‌ازای هر دسته: `purge.loop.failing` در شکستِ پیاپیِ ۳، ۶، ۱۲، … (نه ۱ و ۲). «ساکتِ زنده» با گزینهٔ اختیاریِ `staleWatchEveryMs` در لاگ هم دیدنی است (ADR-0109)؛ بی‌آن فقط در پروب (`LOOP_STALE`).
- **اجارهٔ استخر تا خاموشیِ حلقه نگه داشته می‌شود:** با `SIGTERM` هم‌زمان میزبان‌های تسویه/سیاست و این حلقه خاموش می‌شوند؛ اگر حلقه آخرین اجاره‌دار باشد `pool.end()` را کسی صدا نمی‌زند (فرایند به‌هرحال با `exit` میزبان/Next تمام می‌شود). ترتیبِ خاموشیِ میان سه مصرف‌کننده تضمین نشده.
- **`stop()` در حینِ `openDatabase` ی هرگز-تمام‌نشونده منتظر می‌ماند** (زمان‌سنجی برای بازکردنِ پایگاه نیست؛ `openSharedDatabase` فقط import پویا و اجارهٔ بی‌اتصال است).
- **چند نمونهٔ سرور هر کدام حلقهٔ خود را دارند** (ADR-0104)؛ انتخابِ «یک نمونه» تصمیمِ بعدی است.
- `humanReview:false` عمداً (مثلِ ماژولِ حلقه)؛ لطفاً مالک بازبینی کند (ADR-0105 بند ۷). جهش‌آزماییِ پایدار نیست.

## آزمون‌ها
`env.test.ts` (سیاستِ env، مرزِ ورودیِ خصمانه، نشتِ مقدار) · `bootstrap.test.ts` (خاموش، شکست‌بسته، singleton و هم‌زمانی، پاک‌سازیِ شکستِ بوت، خاموشیِ مرتب و سیگنال، stop در حینِ بوت، بی‌نشت) · و در `tooling/`: `rate-store-purge-bootstrap-source.test.ts` (registry، نگهبانِ منبع، مستندات) و `rate-store-purge-bootstrap.pg.test.ts` (PG واقعی با زمان‌سنج و گلوی واقعی). گلو: `src/instrumentation-rate-purge.test.ts` و `src/instrumentation.rate-purge.test.ts`.

## ساعتِ حلقه (ADR-0107)
بوت همان ساعتِ تزریقیِ خودش (`clock.now`) را — فقط اگر شکلش درست باشد — به حلقه می‌دهد تا `status().loop` سه مهرِ زمانِ کهنگی (`lastSuccessAtMs`/`dueAtMs`/`observedAtMs`) را بدهد؛ ساعتِ خراب را ذخیره گزارش می‌کند و حلقه بی‌مهر ساخته می‌شود (`issues` ی بوت عوض نمی‌شود). تفسیرِ کهنگی با پروب است (`rate-purge-probe`).

## لاگِ شکستِ دسته‌ها (ADR-0108)
بوت به حلقهٔ **واقعی** (نه حلقهٔ آزمایشیِ اعتبارسنجی) `onEvent` می‌دهد و `createPurgeFailureLog` (داخلِ `bootstrap.ts`؛ فایلِ تازه نه، چون فهرستِ فایل‌های منبع با آزمون قفل است) آن را به سه رویدادِ بسته ترجمه می‌کند: `purge.loop.failing {code, pgCode, consecutiveFailures, sinceLastSuccessMs}` در شکستِ پیاپیِ `3·2^k` (لگاریتمی)، `purge.loop.recovered {failedBatches, downMs}` فقط پس از دوره‌ای که `failing` لاگ شده بود (یک بار)، و `purge.loop.halted {reason}` (بی‌دبونس). کدِ نامعتبر ⇒ `UNKNOWN`، SQLSTATE نامعتبر ⇒ `null`؛ ساعتِ بد فقط فاصله‌ها را `null` می‌کند و دبونس را عوض نمی‌کند؛ هیچ متنِ خطایی نمی‌آید. گلوی `instrumentation-rate-purge.ts` دست‌نخورده است و رویدادها را با `scope:"rate-purge"` چاپ می‌کند. آزمون: `failure-log.test.ts` + `tooling/rate-purge-failure-log.test.ts`.

## ناظرِ کهنگی: «زنده ولی ساکت» در لاگ (ADR-0109)
گزینهٔ **اختیاریِ** `staleWatchEveryMs` (عددِ صحیحِ ۱۰۰۰ تا ۳٬۶۰۰٬۰۰۰ میلی‌ثانیه؛ گلوی `instrumentation-rate-purge.ts` مقدارِ ۳۰٬۰۰۰ می‌دهد). نبودنش ⇒ هیچ زمان‌سنجِ اضافه؛ مقدارِ نامعتبر ⇒ `INVALID_CONFIG` با issueِ `staleWatchEveryMs` پیش از هر اتصال. ناظر (`createPurgeStaleWatch` داخلِ `bootstrap.ts`) با `timer`ِ همان پیکربندی هر `staleWatchEveryMs` یک بار `loop.status()` را می‌خواند (پس از `loop.start()` ی موفق و فقط برای حلقهٔ واقعی):
- حلقهٔ `running` با `observedAtMs − dueAtMs > STALE_LOG_GRACE_MS` (۳۰٬۰۰۰؛ همان تعریفِ `LOOP_STALE`) ⇒ `purge.loop.stalled {overdueMs, lastSuccessAgeMs, consecutiveChecks}` در بررسیِ ساکتِ ۱، ۲، ۴، ۸، … (لگاریتمی)؛
- بازگشت به تازه پس از `stalled` ⇒ یک `purge.loop.unstalled {staleChecks, staleForMs}`؛ خروجِ حلقه از `running` دوره را بی‌صدا می‌بندد؛
- مهرِ نامعتبر/`null`، `read` پرتابگر ⇒ آن بررسی نادیده (نه ساکت، نه تازه)؛ زمان‌سنج نپذیرفت ⇒ `purge.watch.halted {SCHEDULE_FAILED}`؛ حلقهٔ `running` بی‌مهرِ زمان ⇒ `{NO_TIMING}`؛ هر دو یک‌بار و ناظر می‌ایستد؛
- `stop()`/سیگنال ناظر را پیش از حلقه برمی‌دارد؛ ناظر هرگز رفتارِ حلقه را عوض نمی‌کند و هیچ متنِ خطایی لاگ نمی‌شود.
