# rate-purge-probe — پروبِ سلامتِ حلقهٔ نگهداشتِ ذخیرهٔ نرخ (برشِ ۰۱۰۵)

حلقهٔ نگهداشتِ ذخیرهٔ نرخ (ADR-0104) و بوتش (ADR-0105) وضعیتشان را فقط روی `status()` می‌دادند؛ حلقه‌ای که برای همیشه `42501` یا «مهاجرت‌نشده» می‌گرفت از بیرون دیده نمی‌شد. این ماژول آن وضعیت را به **سه پروبِ HTTP** ترجمه می‌کند: `/api/health/rate-purge/live`، `/startup` و `/ready`. ماژول **بی‌importِ هر ماژولِ دیگر** است؛ گلوی `src/instrumentation-rate-purge-probe.ts` نتیجهٔ بوت را روی ظرف به «منبعِ پروب» تبدیل می‌کند و این‌جا همه‌چیز دوباره اعتبارسنجی می‌شود.

## استفاده
```ts
import { installProbeSource, probeHttpResponse, probeRatePurge } from "@/modules/rate-purge-probe";
installProbeSource(globalThis, { read: () => ({ phase: "active", handle: "running", loop: { state: "idle", haltReason: null, inFlight: false, runs: 3, consecutiveFailures: 0, lastFailure: null, lastPgCode: null, saturated: false } }) });
probeHttpResponse(globalThis, "ready");   // Response ۲۰۰/۵۰۳، بی‌کش
probeRatePurge(globalThis, "ready");      // { httpStatus, body } برای آزمون/منطق
```
مسیرها: `GET /api/health/rate-purge/live`، `/startup` و `/api/health/rate-purge/ready` (همه `force-dynamic`؛ نازک). **`/api/health`ی پایه و پروب‌های تسویه/سیاست دست‌نخورده‌اند.** هیچ env تازه‌ای نیست.

## جدولِ تصمیم (کدِ بسته در `reason`)
| منبع/نمایش | `state` | `reason` | live | startup | ready |
|---|---|---|---|---|---|
| منبع نصب نیست (یا بوت اجرا نشد) | `unknown` | `NOT_BOOTED` | ۲۰۰ | ۵۰۳ | ۵۰۳ |
| `read()` پرتاب کرد (یا getterِ درونیِ نمایش) | `unknown` | `SOURCE_ERROR` | ۲۰۰ | ۵۰۳ | ۵۰۳ |
| نمایش نامعتبر (فازِ ناشناخته، فیلدِ ناقص/بیرون از مجموعهٔ بسته، شمارندهٔ نامعتبر، متنِ آزاد) | `unknown` | `INVALID_SNAPSHOT` | ۲۰۰ | ۵۰۳ | ۵۰۳ |
| `RATE_PURGE_LOOP` خاموش (صریح یا پیش‌فرض) | `disabled` | — | ۲۰۰ | ۲۰۰ | ۲۰۰ |
| بوت شکست خورد | `failed` | `INVALID_ENV` \| `INVALID_CONFIG` \| `STORE_INVALID` \| `DATABASE_UNAVAILABLE` \| `START_FAILED` | ۲۰۰ | ۵۰۳ | ۵۰۳ |
| دستگیره `starting` / `stopping` / `stopped` | همان | — | ۲۰۰ | ۵۰۳ | ۵۰۳ |
| `running` ولی بی‌حلقه | `running` | `LOOP_MISSING` | ۲۰۰ | ۵۰۳ | ۵۰۳ |
| حلقه `halted` (زمان‌بندی شکست خورد) | `running` | `LOOP_HALTED` | ۲۰۰ | ۵۰۳ | ۵۰۳ |
| حلقه `stopping` | `running` | `LOOP_STOPPING` | ۲۰۰ | ۵۰۳ | ۵۰۳ |
| حلقه `idle`/`running` و `consecutiveFailures ≥ ۳` | `running` | `LOOP_FAILING` | ۲۰۰ | **۲۰۰** | ۵۰۳ |
| حلقه `idle`/`running` و شکستِ پیاپی < ۳ | `running` | — | ۲۰۰ | ۲۰۰ | ۲۰۰ |

`saturated` (پسماندِ منقضی از ظرفیتِ پاک‌سازی بیشتر است) **فقط هشدار** در `detail.saturated` است؛ ready را ۵۰۳ نمی‌کند. بدنه همیشه `{probe, ok, state, reason, detail}` است؛ `detail` (فقط وقتی حلقه هست) هفت فیلدِ بسته دارد: `loopState, haltReason, runs, consecutiveFailures, lastFailure, lastPgCode, saturated`.

## ناورداها
- **هیچ مسیری از «نمی‌دانم» به ۲۰۰ نیست** (startup/ready). خاموشیِ **صریح** ۲۰۰ است ولی `state:"disabled"` می‌گوید «خاموش»، نه «سالم».
- **`live` همیشه ۲۰۰ است** (برای نوعِ معتبر): ریستارتِ فرایند نبودِ حقِ `DELETE`، مهاجرت‌نشدن یا قطعِ پایگاه را درمان نمی‌کند و وبِ سالم را نباید کشت. فقط نوعِ ناشناخته یا خطای غیرمنتظرهٔ خودِ پروب ⇒ ۵۰۳ با `{ok:false}`.
- **آستانهٔ ۳ شکستِ پیاپی** (`FAILING_THRESHOLD`): یک یا دو شکستِ گذرا (قطعِ لحظه‌ای) ready را ۵۰۳ نمی‌کند؛ شمارندهٔ حلقه با نخستین دورِ موفق صفر می‌شود و ready خودبه‌خود برمی‌گردد (بی‌کش؛ هر درخواست وضعیتِ زنده را می‌خواند).
- **اعتبارسنجیِ سخت:** ورودی `unknown`؛ فازها/حالت‌ها مجموعهٔ بسته‌اند؛ شمارنده‌ها عددِ صحیحِ ایمنِ نامنفی؛ `lastFailure` فقط الگوی `[A-Z][A-Z0-9_]{0,39}` و `lastPgCode` فقط پنج‌نویسهٔ `[0-9A-Z]`؛ فیلدِ بیگانه (مثل `totalPurged`) دور ریخته می‌شود؛ ویژگیِ ارثیِ prototype نتیجه را نمی‌سازد (`Object.hasOwn`)؛ getterِ پرتابگر ⇒ `SOURCE_ERROR`.
- **بی‌نشت:** متنِ خطا، رشتهٔ اتصال، نامِ متغیرِ env و `issues`ِ بوت هرگز به بدنه نمی‌رسند (فقط کدِ بسته).
- **جایگاه:** `Symbol.for("legal-platform.rate-purge-probe")` روی ظرف؛ مقدارِ بیگانه بازنویسی نمی‌شود؛ هیچ تابعی نمی‌پرتابد.
- بی‌import از هیچ ماژولِ دیگر؛ بی‌`process`/`globalThis`/`Date`/`console`/`fetch`/تایمر/SQL (آزمونِ منبع در `tooling/rate-purge-probe-purity.test.ts`). **کپی‌های عمدی** (کدهای شکستِ بوت، حالت‌های حلقه/دستگیره، کلیدهای وضعیت، الگوی کدِ شکستِ حلقه) را `tooling/rate-purge-probe-source.test.ts` با منبعِ حقیقتشان یکی می‌کند.

## محدودیت‌ها (صادقانه)
- **پلتفرم تا تصمیمِ مالک به این مسیرها وصل نیست** و `/api/health`ی پایه هیچ تغییری نکرد؛ «پروب هست» ≠ «کسی به آن وابسته است». اگر `startup` را به probeِ راه‌اندازیِ پلتفرم بدهید، حلقهٔ `halted` یا بوتِ شکست‌خورده ۵۰۳ می‌دهد؛ اگر `ready` را به readiness بدهید، شکستِ پیاپیِ حلقه (مثلاً `42501`) **ترافیکِ وب را هم می‌برد** — تصمیمِ مالک است.
- **حلقهٔ «زنده ولی ساکت» دیده نمی‌شود:** `status()` زمانِ آخرین دورِ موفق ندارد؛ پس حلقه‌ای که `running` است ولی تایمرش بی‌صدا گم شده (جز `halted`) سالم می‌نماید. پیش‌نیازش فیلدِ `lastSuccessAtMs` در حلقه است (برشِ جدا).
- **آستانهٔ ۳ ثابتِ کد است، نه env** (تصمیمِ عامل؛ تغییرش یک ثابت و آزمون‌هایش).
- **نصبِ منبع فقط در `registerRatePurge` است:** اگر `register()` پیش از آن بریزد، پروب `unknown`/۵۰۳ می‌ماند (شکست‌بسته). `next dev`/چند بسته: هر بسته‌ای که `register()` را اجرا کند منبع را جایگزین می‌کند (همان handle).
- هر نمونهٔ سرور وضعیتِ حلقهٔ خودش را می‌دهد (ADR-0104)؛ لاگِ شکستِ دوره‌ایِ دسته‌ها (با دبونس) هنوز نیست.
- `humanReview:false` عمداً (خطای بد اطمینانِ کاذب است نه حذفِ داده)؛ لطفاً مالک بازبینی کند (ADR-0106). جهش‌آزماییِ پایدار نیست.

## آزمون‌ها
`snapshot.test.ts` (اعتبارسنجیِ فیلد‌به‌فیلد و خصمانه) · `slot.test.ts` · `evaluate.test.ts` (جدولِ تصمیم، آستانه، بازیابی، شمای بسته) · `http.test.ts` (Response، بی‌کش، نشتِ قناری). و بیرونِ ماژول: `tooling/rate-purge-probe-purity.test.ts` (نگهبانِ منبع و رابطِ بسته)، `src/instrumentation-rate-purge-probe.test.ts` (نگاشتِ گلو)، `src/app/api/health/rate-purge/probes.test.ts` (مسیرها) و `tooling/rate-purge-probe-source.test.ts` (registry، مصرف‌کنندگان، برابریِ کپی‌ها، **سرتاسری با بوتِ واقعی**، مستندات).
