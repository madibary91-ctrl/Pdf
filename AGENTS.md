# راهنمای عامل‌ها (AGENTS.md)

**پروژه:** پلتفرم هوش مصنوعی حقوقی فارسی (وب مستقل + دسکتاپ ویندوز) با یک موتور مشترک.
منابع اصلی: «سند جامع ساخت پلتفرم حقوقی» و «راهنمای ساخت ماژولار و تکه‌تکه با عامل‌های هوش مصنوعی».
پروژه راست‌به‌چپ، فارسی، با تقویم جلالی است.

## نقشهٔ پوشه‌ها
| مسیر | محتوا |
|---|---|
| `src/modules/<name>/` | ماژول‌ها؛ هر کدام `index.ts` (رابط عمومی)، `README.md`، `*.test.ts` |
| `ARCHITECTURE.md` | **نقشهٔ ۵‌دقیقه‌ای** (درختِ ماژول‌ها، وابستگی/export، خلاصهٔ ADRها، وضعیت و بدهی)؛ فهرستِ راهنماست نه منبعِ حقیقت — **از این‌جا شروع کنید** (ADR-0101)؛ **با آزمون به مخزن قفل است** (`tooling/architecture-map.repo.test.ts`؛ ADR-0102): هر ADR/تحویل/task/فایلِ آزمونِ تازه یا تغییرِ کف/import باید شمارنده‌ها و جدول‌هایش را هم عوض کند |
| `src/modules/registry.ts` | **منبع حقیقت** لایه‌ها و وابستگی‌های مجاز |
| `src/app/` | رابط Next.js (فقط مصرف‌کنندهٔ ماژول‌ها) |
| `tooling/` | بررسی خودکار مرزها |
| `docs/` | `adr/`، `tasks/`، `handoffs/`، `known-pitfalls.md`، `high-risk-areas.md`، `glossary.md` |

## دستورها
```
npx vitest run                 # همهٔ تست‌ها + بررسی مرزها (باید سبز باشد)
node tooling/ci-tests.ts        # همان دروازهٔ CI: نیازمند پایگاه (KB_TEST_DATABASE_URL/DATABASE_URL)؛ هیچ تستی نباید رد شود
npx tsc --noEmit               # تایپ
npm run build                  # ساخت
node tooling/git-discipline.ts install   # یک‌بار پس از کلون: فعال‌سازی هوک‌های انضباط گیت
npm run backlog:cost -- --format=text   # هزینهٔ خواندنِ پایشِ پسماند (پایگاهِ غیرتولیدی؛ ADR-0044)
DATABASE_URL=… npm run policy:migrate -- status   # مهاجرتِ شِمای سیاستِ ابزار با نقشِ مهاجرتِ جدا؛ `up --create-schema` شِما را فقط با فلگِ صریح می‌سازد (ADR-0080)
DATABASE_URL=… npm run policy:grants -- verify --role=NAME   # حقوقِ نقشِ زمانِ اجرای سیاستِ ابزار (کمترین امتیاز)؛ `plan` بی‌اتصال دستورها را چاپ می‌کند و `apply` همگرا می‌کند و دوباره می‌خواند (ADR-0081)
# ترتیبِ استقرارِ نقش‌ها (migrate ← CREATE ROLE ← grants apply ← grants verify ← برنامه) و عیب‌یابیِ میزبان: docs/runbooks/tool-policy-roles.md (ADR-0082)
POLICY_DATABASE_URL=…   # (اختیاری) رشتهٔ اتصالِ نقشِ زمانِ اجرا فقط برای میزبانِ سیاستِ ابزار؛ نبود ⇒ استخرِ مشترکِ امروز؛ نامعتبر ⇒ شکست‌بسته، هرگز بازگشت به استخرِ مشترک (ADR-0083)
# هر استخرِ `pg` باید شنوندهٔ `error` داشته باشد (وگرنه قطعِ اتصال فرایند را می‌اندازد): استخرِ مشترکِ `@/db` از `installPoolErrorGuard` (`src/db/pool-error-guard.ts`) استفاده می‌کند؛ لاگ فقط `{scope:"db",type:"db.pool.error",code}` (ADR-0084)
# استخرِ اختصاصیِ میزبانِ سیاست (`POLICY_DATABASE_URL`) هم خطای کلاینتِ اجاره‌شده را می‌گیرد: `watchClients` در `src/instrumentation-policy-db.ts` (شنوندهٔ `connect` ⇒ `error`ِ کلاینت؛ گزارشگرِ حذفِ‌تکرار؛ شکست‌بسته)؛ لاگ همان `pool.error` با کدِ کوتاه (ADR-0085)
# میزِ راستی‌آزماییِ ارجاع در رابط: صفحهٔ `/citations` (`src/app/citations/`)؛ منطقِ خالص در `check-view.ts` (فقط رابط‌های عمومیِ citation-verifier/legal-kb-schema/jalali-date)؛ فقط `accepted` سبز/زرد است، «بی‌ارجاع» ≠ «همه معتبر»، پایگاهِ پیش‌فرض ساختگی است؛ پردازش فقط در مرورگر (ADR-0086)
# منبعِ «پایگاهِ ذخیره‌شده» در همان میز: `stored-corpus.ts` (خواننده تزریقی؛ فقط `readCorpus`) و `stored-corpus-source.ts` (سیم‌کشیِ `@/db` پویا)؛ پیش‌فرض نمونهٔ ساختگی، حالت‌های بسته (`ready`/`empty`/`not-migrated`/`too-large`/`unavailable`)، اثرِ انگشتِ محتوا روی هر نتیجه؛ هرگز مهاجرت/نوشتن (ADR-0087)
# کارایی/تازگیِ میز: `prepareCorpus` + `CheckInput.prepared` (راهنمای کش؛ فقط با برابریِ دقیقِ JSON، وگرنه نادیده)، `useDeferredValue` فقط برای متن، و نتیجهٔ کهنه علامت‌دار و غیرِقابلِ‌کپی؛ بی‌تایمر/کشِ سراسری (ADR-0088)
# میزِ ارجاعِ ساختاریافته (لایهٔ ۱ی citation-verifier): صفحهٔ `/citations/claims` (`src/app/citations/claims/`)؛ منطقِ خالص در `claims-view.ts`؛ **کلیدِ ناشناخته رد می‌شود** (`verifyCitation` آن را نادیده می‌گیرد؛ غلطِ املاییِ `qoute` بی‌صدا بی‌سنجشِ نقل‌قول پذیرفته می‌شد)، فهرستِ تهی ≠ «همه معتبرند»، «پذیرفته» بدونِ نقل‌قول علامت می‌خورد، خروجیِ امن دوباره راستی‌آزمایی می‌شود؛ `workbench.tsx`ی میزِ متن دست‌نخورده (آزمون‌هایش importهایش را قفل کرده‌اند)؛ آزمونِ رندرِ سروری با `renderToStaticMarkup` از فایلِ `.test.ts` شدنی است (ADR-0089)
# بازرسیِ مستقلِ پاسخِ `ai-orchestrator`: صفحهٔ `/citations/answer` (`src/app/citations/answer/`)؛ منطقِ خالص در `answer-audit.ts`؛ سه لایه: هم‌خوانیِ درونیِ `Answer` (وضعیت↔متن↔ارجاع↔نشانهٔ `[S1]`)، بازتولیدِ هر ارجاع در `asOf` و رانش (پذیرفته در `asOf` و ردشده امروز ⇒ `drifted`)؛ `fail` > `drifted` > `pass`، پاسخِ نمایش‌داده‌نشده `nothing-to-audit` است نه «معتبر»، `quotes` الزامی و کلیدِ ناشناختهٔ ارجاع رد می‌شود؛ هرگز `@/modules/ai-orchestrator` را در بستهٔ مرورگر import نکنید (دستورِ `[S1]` کپی است و `tooling/citations-answer-parity.test.ts` برابری را با ماژول قفل می‌کند)؛ «پذیرفته» ≠ «جمله از ماده نتیجه می‌شود» (ADR-0090)
# نگهبانِ بستهٔ مرورگر: `tooling/client-bundle.ts` (+ آزمون‌های `client-bundle.test.ts` و `client-bundle.repo.test.ts`) گرافِ importِ **گذرا** را از هر فایلِ `"use client"` دنبال می‌کند؛ پایگاه/`node:*`/`pg`/ماژولِ `pure:false`ِ registry/پکیجِ خارج از فهرستِ سفیدِ مرورگر/importِ حل‌نشدنی/`import(expr)` ⇒ قرمز (شکست‌بسته، با زنجیرهٔ علت)؛ `import type` نشت نیست؛ ورودیِ کلاینتِ تازه یا پکیجِ تازه در رابط ⇒ این آزمون را قرمز می‌کند و فهرستِ سفید فقط با ADR بزرگ می‌شود؛ مدل‌نکردنِ props/tree-shaking محدودیتِ شناخته است (ADR-0091)
# هستهٔ هویت: `src/modules/identity/` (ورود با پیامکِ یک‌بارمصرف ← نشستِ مات ← `authenticate(token,{tenantId})` ← `authorize`)؛ پورت‌های تزریقی (`IdentityStore`/`SmsSender`/`CryptoPort`/`Clock`) و فقط `system.ts` به `node:crypto`/`Date` دست می‌زند؛ **رد به‌طورِ پیش‌فرض و شکست‌بسته**: یک‌بارمصرفی و سقفِ تلاش با CAS (`swapChallenge`) در ذخیره، مستأجر از عضویتِ زنده، نقشِ ناشناخته/غیرفعال ⇒ `FORBIDDEN` با پیامِ یکسان، بی‌نشتیِ شماره/کد/توکن/متنِ استثنا؛ هنوز به `src/app` وصل نیست و آداپتورِ PG/پیامک/کوکی نیست؛ مجموعهٔ نقش/مجوز و پیش‌فرض‌ها **انتخابِ عامل** است (ADR-0092)
# آداپتورِ PG هویت: `src/modules/identity-store-pg/` (`createPgIdentityStore(drizzle(pool),{schema})` ← `IdentityStore`؛ `migrate()`/`status()`؛ شِما را خودتان بسازید)؛ CAS = `UPDATE … WHERE id AND version AND ستون‌های ثابت`، ماشینِ حالتِ چالش/ابطالِ نشست/عدم‌TRUNCATE با **تریگرِ پایگاه** هم اجرا می‌شود، نقضِ تریگر **می‌پرتابد** (`false` فقط «CAS باخت»)، متنِ خطای pg (شماره/هشِ توکن) هرگز بیرون نمی‌رود، نقشِ برنامه فقط بلوکِ `GRANT`ِ README (بی‌DELETE/TRUNCATE؛ آزمون‌شده)؛ قراردادِ ذخیره در `tooling/identity-store-pg-contract.pg.test.ts` و سرویس روی PG در `tooling/identity-store-pg-service.pg.test.ts`؛ هنوز به `src/app` وصل نیست و CLI/نگهداشت/FK نیست (ADR-0093)
# مهاجرت‌دهندهٔ هویت: `src/modules/identity-migrate/` + گلوی `tooling/cli/identity-migrate.ts` (`DATABASE_URL=… npm run identity:migrate -- status|up [--create-schema] [--timeout-ms=N]`؛ شِما فقط از `IDENTITY_PG_SCHEMA`، نبودن = `identity`، هر `IDENTITY_PG_*`ِ ناشناخته خطا)؛ کدهای خروج ۰ تا ۸ هم‌معنای `policy:migrate`؛ `up` پیش از نوشتن می‌سنجد (دفترِ دست‌کاری/قید یا تریگرِ خاموش ⇒ ۵ بی‌نوشتن)، `CREATE SCHEMA` فقط در گلو و فقط با `--create-schema`، نقشِ برنامه فقط `status` می‌زند؛ ترتیبِ استقرار: `docs/runbooks/identity-migrate.md`؛ ماژول SQL/pg/process ندارد و کپیِ سازگارشدهٔ `tool-policy-migrate` است، نه کدِ مشترک؛ هنوز به `src/app` وصل نیست و `identity:grants` نیست (ADR-0094)
# حقوقِ نقشِ برنامهٔ هویت: `src/modules/identity-grants/` + گلوی `tooling/cli/identity-grants.ts` (`npm run identity:grants -- plan|verify|apply --role=NAME [--timeout-ms=N]`؛ `DATABASE_URL`ِ نقشِ مدیر، شِما فقط از `IDENTITY_PG_SCHEMA`)؛ قراردادِ ایستا ≡ بلوکِ `GRANT`ِ README ی `identity-store-pg` (آزمونِ ایستا + کاتالوگِ PG واقعی)، **`UPDATE` فقط ستونی** (`attempts,status,version` در چالش؛ `last_seen_at_ms,revoked_at_ms` در نشست)، هرگز `DELETE`/`TRUNCATE`/`CREATE`؛ `verify` حقوقِ **مؤثر** (جدولی، ستونی، PUBLIC، عضویت، دنباله) را می‌سنجد و حقِ زیاد = خطا (۵)، `apply` بی‌نوشتن پیش از اطمینان و با خواندنِ دوباره، نقشِ خطرناک/مالک ⇒ ۸؛ نقش نمی‌سازد/رمز نمی‌گذارد؛ ترتیب: `docs/runbooks/identity-grants.md`؛ هنوز به `src/app` وصل نیست و نگهداشت/پیامک/HTTP نیست (ADR-0095)
# هستهٔ HTTPِ هویت: `src/modules/identity-http/` (`createIdentityHttp({config:{csrfSecret,allowedOrigins[,secure,sameSite]},identity,crypto,clock})` ← `requestOtp/verifyOtp/session/logout/logoutEverywhere/authenticateRequest`؛ ورودی `{method,headers:{get},body}` و خروجی `{status,headers,setCookie[],body}` فریم‌ورک‌-مستقل)؛ کوکیِ `__Host-sid` (`HttpOnly; Secure; SameSite=Lax`، بی‌`Domain`، `None` هرگز)، **دو کوکیِ هم‌نام ⇒ رد**، نشستِ مرده ⇒ ۴۰۱ + پاک‌کردنِ کوکی ولی خطای زیرساخت (۵۰۰/۴۰۳) کوکی را نگه می‌دارد؛ هر متدِ غیر از `GET`/`HEAD` نیازمندِ `Origin` برابرِ دقیق با `allowedOrigins` (و `Sec-Fetch-Site` اگر آمد `same-origin`)، JSON-فقط و CSRFِ `x-csrf-token` (`HMAC(csrfSecret,"csrf.v1|"+توکن)`؛ رازِ **جدا** از رازِ identity)؛ فقط `import type` از identity؛ خطای سرویس فقط با ویژگی‌های **خودی** و فیلدهای بسته بازتاب می‌شود (`ownField`)؛ هنوز به `src/app` وصل نیست و محدودکنندهٔ IP/پیامک/کلاینتِ بی‌Origin نیست (ADR-0096)
# آداپتورِ وبِ هویت: `src/modules/identity-web/` (`createIdentityWeb({http,[maxBodyBytes,tenantOf,onEvent]})` ← `requestOtp/verifyOtp/session/logout/logoutEverywhere` (`Request`→`Response`) و `authenticate(request)`؛ `http` خروجیِ `createIdentityHttp`؛ بی‌Next و بی‌import از ماژولِ دیگر، فقط **پورتِ ساختاریِ** شش‌تابعی که `tsc` روی `tooling/identity-web-e2e.test.ts` با هستهٔ واقعی قفل می‌کند)؛ فقط ترجمه: سقفِ **بایتِ واقعیِ جریان** (پیش‌فرض ۱۰۲۴؛ ۴۱۳؛ `Content-Length` فقط ردِ زودهنگام)، UTF-8 سخت/BOM رد، بدنه **فقط** برای `POST` با `Origin` و `Content-Type` و فقط در `requestOtp/verifyOtp` خوانده می‌شود (ترتیبِ ADR-0096 دست‌نخورده)، هر `Set-Cookie` یک سرایند، پاسخِ نامعتبر ⇒ ۵۰۰ ثابتِ بی‌کوکی، پرتابِ `tenantOf` ⇒ ۵۰۰ (شکست‌بسته)، هرگز نمی‌پرتابد؛ هرگز `request.json()/text()/clone()` (آزمونِ منبع)؛ هنوز به `src/app` وصل نیست و محدودکنندهٔ نرخ/مهلتِ کندخوانی/پیامک نیست (ADR-0097)
# محدودکنندهٔ نرخِ هویت: `src/modules/identity-ratelimit/` (`createRateLimiter({store,clock,rules:{نام:{burst,refillMs}}})` ← `check/checkAll`؛ `createMemoryRateStore`، `createClientIpResolver({kind:"header",name}|{kind:"forwarded-for",trustedProxies:N})`، `createRateLimitGuard({limiter,subjectsOf})` ← `guard(handler)`)؛ GCRA با CAS اتمیکِ `RateStore` تزریقی (برد فقط `=== true`)، **هر ناهنجاری ⇒ `unavailable` (نه مجاز) ⇒ ۵۰۳**، ردّ ⇒ ۴۲۹ + `Retry-After` **پیش از خواندنِ بدنه**؛ ردّ‌ها وضعیت را تمدید نمی‌کنند و مقدارِ آینده‌ی ذخیره ترمیم می‌شود؛ ذخیرهٔ حافظه در ظرفیتِ پر کلیدِ تازه را ردّ می‌کند (بیرون‌اندازی نمی‌کند)؛ IP فقط عضوِ N‌امِ از راستِ `x-forwarded-for` یا سرایندِ تک‌مقداریِ پروکسی، IPv6 به /64، مبهم ⇒ `null`؛ بی‌import از ماژولِ دیگر و نگهبانِ منبع در `tooling/identity-ratelimit-purity.test.ts`؛ هنوز به `src/app` وصل نیست و محدودیتِ هر **شماره** (SMS-pumping)/ذخیرهٔ مشترک نیست (ADR-0098)
# ذخیرهٔ مشترکِ نرخ: `src/modules/rate-store-pg/` (`createPgRateStore(drizzle(pool),{clock[,schema,statementTimeoutMs]})` ← `{read,swap,purgeExpired,migrate,status}`؛ شِما را خودتان بسازید؛ پیش‌فرض `rate_limit`)؛ پورتِ **ساختاریِ** `RateStore` بی‌importِ ماژولِ دیگر (`tooling/rate-store-pg-contract.pg.test.ts` با `tsc` و اجرا قفلش می‌کند)؛ `swap` = یک دستورِ اتمیکِ شرطی (`INSERT … ON CONFLICT DO UPDATE … WHERE expires_at_ms <= now` یا `UPDATE … WHERE tat_ms=expected`)، برد فقط با دقیقاً یک ردیف، زندگی با **ساعتِ تزریقی**، هر خطا ⇒ `RatePgFailure` ثابتِ بی‌IP/SQL (محدودکننده ⇒ `unavailable`)، تریگرِ ضدِ TRUNCATE و نوشتنِ بسته در جلسهٔ `replica`، `purgeExpired` با `SKIP LOCKED`، نقشِ برنامه فقط بلوکِ `GRANT`ِ README (`UPDATE` ستونی؛ `DELETE` فقط برای purge)؛ IP در کلید می‌ماند و جدول سقفِ ردیف ندارد؛ هنوز به `src/app` وصل نیست و CLIِ مهاجرت/حقوق نیست (ADR-0099)
# مهاجرت‌دهندهٔ ذخیرهٔ نرخ: `src/modules/rate-store-migrate/` + گلوی `tooling/cli/rate-store-migrate.ts` (`DATABASE_URL=… npm run rate-store:migrate -- status|up [--create-schema] [--timeout-ms=N]`؛ شِما فقط از `RATE_PG_SCHEMA`، نبودن = `rate_limit`، هر `RATE_PG_*`ِ ناشناخته خطا)؛ کپیِ سازگارشدهٔ `identity-migrate` با همان کدهای خروج ۰ تا ۸؛ `up` پیش از نوشتن می‌سنجد (دفترِ دست‌کاری/قید یا **تریگرِ ضدِ TRUNCATEِ خاموش** ⇒ ۵ بی‌نوشتن)، `CREATE SCHEMA` فقط در گلو و فقط با `--create-schema`؛ **ساعتِ ابزار عمداً می‌پرتابد** (`NO_CLOCK`؛ `status`/`migrate` ساعت نمی‌خوانند) و `status` سقفِ سمتِ پایگاهِ ۳۰ ثانیه دارد؛ ترتیبِ استقرار: `docs/runbooks/rate-store-migrate.md`؛ هنوز به `src/app` وصل نیست و `rate-store:grants`/زمان‌بندیِ `purgeExpired` نیست (ADR-0100)
# حقوقِ نقشِ برنامهٔ ذخیرهٔ نرخ: `src/modules/rate-store-grants/` + گلوی `tooling/cli/rate-store-grants.ts` (`npm run rate-store:grants -- plan|verify|apply --role=NAME [--timeout-ms=N]`؛ `DATABASE_URL`ِ نقشِ مدیر، شِما فقط از `RATE_PG_SCHEMA`، نبودن = `rate_limit`)؛ کپیِ سازگارشدهٔ `identity-grants`؛ قراردادِ ایستا ≡ بلوکِ `GRANT`ِ README ی `rate-store-pg` (آزمونِ ایستا + کاتالوگِ PG واقعی): `rate_state` = `SELECT, INSERT, DELETE` و `UPDATE (tat_ms, expires_at_ms)` **فقط ستونی**، دفتر فقط `SELECT`، **هرگز `TRUNCATE`** (بازنشانیِ سقفِ همهٔ مهاجمان) و `DELETE` فقط روی `rate_state` (`purgeExpired`)؛ `verify` حقوقِ **مؤثر** (PUBLIC/عضویت/ستونی) را می‌سنجد و حقِ زیاد = خطا (۵)، `apply` بی‌نوشتن پیش از اطمینان و با خواندنِ دوباره (حقِ از PUBLIC ⇒ ۶)، نقشِ خطرناک/مالک ⇒ ۸؛ نقش نمی‌سازد؛ ترتیب: `docs/runbooks/rate-store-grants.md`؛ هنوز به `src/app` وصل نیست و زمان‌بندیِ `purgeExpired` نیست (ADR-0103)
# حلقهٔ نگهداشتِ ذخیرهٔ نرخ: `src/modules/rate-store-purge/` (`createRatePurgeLoop({store,timer,intervalMs,attemptDeadlineMs,storeStatementTimeoutMs[,batchLimit,maxBatchesPerRun,drainPauseMs,retryMs,maxRetryMs,jitterRatio,random]})` ← `start/stop/status`؛ پورت‌های ساختاری: `purgeExpired(limit)` و `after/cancel`)؛ دورِ چنددسته‌ای با سقفِ دسته‌های پیاپی (بارِ پایگاه کران‌دار؛ رسیدن به سقف با دستهٔ پُر ⇒ `saturated` نه بی‌صدا)، پس‌رویِ نمایی با لرزشِ فقط‌کاهشی، مهلتِ هر دسته (دستهٔ رهاشده در پایگاه زنده می‌ماند و نتیجه‌اش دورریخته می‌شود)، فقط عددِ صحیحِ `۰..batchLimit` موفقیت است، `lastFailure` کدِ بسته و `lastPgCode` فقط SQLSTATE (`42501` = حقِ DELETE نیست)، شکستِ زمان‌بندی ⇒ `halted`؛ **ردیفِ زنده را هرگز نمی‌برد** و سقفِ ردیف/نقشِ نگهداشتِ جدا تصمیمِ مالک است؛ هنوز به `src/app` وصل نیست (ADR-0104)
```

## قواعد (خلاصه؛ جزئیات در ADR-0001)
1. **یک ماژول، یک مسئولیت.** نیاز به «و» در توضیح = دو ماژول.
2. **وابستگی فقط رو به پایین** و فقط به آنچه در `registry.ts` اعلام شده. چرخه ممنوع.
3. **فقط از رابط عمومی import کنید:** `@/modules/x` — هرگز `@/modules/x/internal`.
4. **ماژول خالص I/O ندارد** (فایل، شبکه، پایگاه داده، ساعت سیستم، Next/React).
5. **اعتبارسنجی روی مرزها؛** توابع شکست‌پذیر `Result` برمی‌گردانند، نه `throw`.
6. **قرارداد را عوض نکنید** (`shared-types`، رابط‌های عمومی) مگر با کار جداگانه و تأیید معماری. اگر لازم دیدید، متوقف شوید و درخواست تغییر ثبت کنید.
7. **تست پیش از/همراه کد.** بدون تست ادغام نمی‌شود. منطق حقوقی: **ورودی/خروجی مرجع را حقوقدان می‌دهد، نه شما.**
8. **وابستگی خارجی جدید** = دلیل + بررسی مجوز و امنیت (در ADR). پیش‌فرض: اضافه نکنید.
9. **مشخصات مبهم؟ حدس نزنید.** متوقف شوید و سؤال را ثبت کنید.
10. فقط پوشه‌های مجازِ کار مشخصات را تغییر دهید؛ هر کار با یک یادداشت تحویل در `docs/handoffs/` بسته می‌شود.

## ممنوع
- ذخیرهٔ اسرار، کلید یا دادهٔ واقعی کاربران در مخزن یا لاگ.
- ساخت جدول عدد حقوقی (تعرفه، دیه، شاخص) از حافظهٔ مدل؛ فقط از منبع تأییدشدهٔ حقوقدان.
- وارد کردن تعطیلات رسمی/قوانین از حافظه؛ داده‌ٔ نسخه‌دار با منبع باید باشد.

## نواحی پرریسک (بازبینی انسانی اجباری)
فهرست کامل: `docs/high-risk-areas.md`. نمونه‌ها: `jalali-date`، `legal-calc`، `citation-verifier`، دفتر اعتبار، `settlement`/`metering` (پول)، `ai-orchestrator`، هویت، مهاجرت پایگاه داده. هر ماژولِ `humanReview:true` در `registry.ts` خودکار باید این‌جا و در `HIGH_RISK_MODULES` باشد؛ آزمونِ `tooling/high-risk-registry-sync.test.ts` ناهمخوانی را قرمز می‌کند (ADR-0027).

## انضباط گیت (Git Discipline)

> هدف: **هیچ تغییری بدون تست سبز در تاریخچه نمی‌نشیند**، و هر کاری که برگشتش دشوار است پیش از شروع یک نقطهٔ برگشت دارد.
> منطق و دلیل‌ها: `docs/adr/0008-git-discipline.md`. اجرای خودکار: `tooling/git-discipline.ts` + `tooling/git-hooks/` (نصب: `node tooling/git-discipline.ts install`).
> هوک‌های محلی با `--no-verify` دور زده می‌شوند؛ **دروازهٔ نهایی CI و Branch protection است** و دورزدن عمدی خودش تخلف است (G3).

### کامیت‌ها
| # | قاعده | اجرا |
|---|---|---|
| G1 | **بعد از هر ماژول/تغییر منطقیِ سبز، بی‌درنگ کامیت کنید.** کار سبزِ کامیت‌نشده در درخت کاری نگه نداشته نمی‌شود. هر کامیت = کد + تست + مستندِ همان تغییر، و فقط همان. | بازبینی |
| G2 | **کامیت با تست قرمز ممنوع.** پیش از هر `git commit`: `tsc --noEmit`، `eslint .` و دروازهٔ صفر-رد (`node tooling/ci-tests.ts`، با پایگاه واقعی) همه سبز. کار نیمه‌کاره = `git stash` یا شاخهٔ محلی بدون پوش؛ هرگز کامیت «WIP/fixup/squash». استثنا: کامیتِ **فقط‌مستند** (`*.md`، `docs/`) دروازه نمی‌خواهد. | `pre-commit` + `commit-msg` |
| G3 | **دورزدن ممنوع:** `--no-verify`؛ سبز کردن با `.skip`/`.only`/`xit` یا حذف تست؛ پایین‌آوردن `MIN_PASSED_TESTS`؛ «تعمیر» تست قرمز با ضعیف‌کردن آن. تست قرمز = کد را درست کنید. | `pre-commit` (skip/only) + `commit-msg` (کف دروازه) |
| G4 | **قانون آهنین تست‌ها:** تستِ موجود تغییر/حذف/جابه‌جا نمی‌شود؛ فقط افزودن. استثنا فقط با trailer صریح `Test-Change-Approved: <دلیل و تأییدکننده>`. | `commit-msg` |
| G5 | **قالب پیام:** `type(scope): subject` — type از `feat fix refactor perf test docs build ci chore revert`؛ scope نام ماژول یا حوزه (`legal-kb`، `ci`، `git`)؛ سرایند ≤ ۱۰۰ نویسه، بی‌نقطهٔ پایانی؛ خط خالی؛ برای `feat/fix/refactor/perf` بدنه‌ای که **چرا** را می‌گوید. | `commit-msg` |
| G6 | **نبودن چیزهایی که نباید باشد:** اسرار/کلید/رشتهٔ اتصال با رمز، `.env*` (جز `.env.example`)، `test-results/`، `.next/`، `node_modules/`، `*.tsbuildinfo`. | `pre-commit` |
| G7 | **یک کامیت، یک ماژول.** تغییر هم‌زمان دو ماژول `src/modules/*` فقط با trailer `Multi-Module: <دلیل>`. (`registry.ts` و `tooling/` ماژول نیستند.) | `commit-msg` |

### تگ‌ها (فقط دو خانواده، همیشه حاشیه‌دار `git tag -a`)
| # | قاعده | اجرا |
|---|---|---|
| G8 | **پیش از تغییر پرریسک تگ بزنید:** `git tag -a pre-risk/YYYYMMDD-<slug> -m "<چرا>"` روی HEAD **سبز**، پیش از اولین ویرایش. هر کامیتی که مسیر پرریسکِ غیرتست و غیرمستند را (فهرست: `docs/high-risk-areas.md` + CI/دروازه/هوک‌ها) تغییر دهد باید trailer `Risk-Tag: pre-risk/…` داشته باشد؛ تگ باید وجود داشته باشد، حاشیه‌دار و پیشینِ HEAD باشد. برگشت: `git reset --hard <تگ>` (فقط محلی و پوش‌نشده) یا `git revert`. | `commit-msg` |
| G9 | **تگِ `green/<slug>`** نشانهٔ «این کامیت را CI گیت‌هاب سبز دیده» است؛ فقط **پس از** سبز شدن CI و فقط روی همان کامیت. هرگز روی درخت کثیف یا کامیت قرمز. | بازبینی |
| G10 | **تگِ پوش‌شده تغییرناپذیر است:** جابه‌جایی (`git tag -f`، `push --force`)، حذف و تگ سبک (lightweight) ممنوع؛ اشتباه = تگِ تازه با نام تازه. نام خارج از دو الگو رد می‌شود. | `pre-push` |

### تاریخچه، پوش و پچ
| # | قاعده | اجرا |
|---|---|---|
| G11 | **تاریخچهٔ پوش‌شده بازنویسی نمی‌شود:** `push --force`، `reset --hard` پیش از origin، `rebase`/`commit --amend` روی کامیت پوش‌شده ممنوع. اصلاح = کامیتِ تازه یا `git revert`. (`amend` فقط روی کامیتِ محلیِ پوش‌نشده و پس از سبز شدنِ دوباره.) حذف شاخه/تگ از راه دور هم ممنوع. | `pre-push` |
| G12 | **پیش از پوش:** درخت کاری تمیز، دروازهٔ صفر-رد سبز روی همین درخت، و `git log origin/<شاخه>..HEAD` بازبینی شده. **اگر پایگاه محلی نیست** (ماشینِ بدون PostgreSQL): `pre-push` فقط **هشدار** می‌دهد و پوش را نمی‌بندد، چون دروازهٔ نهایی CI است؛ شکستِ واقعیِ تست، درخت کثیف و بقیهٔ قواعد پوش همچنان مسدود می‌کنند، و در CI/با `GIT_DISCIPLINE_REQUIRE_DB=1` نبودن پایگاه هم مسدودکننده است (ADR-0010). | `pre-push` |
| G13 | **هر تحویل = پچ قابل‌اثبات:** `git format-patch <پایه>..HEAD` (+ `git bundle`) با نام `NNNN-<slug>.patch`، همراه SHA-256 و کامیت پایه در یادداشت تحویل. پیش از تحویل: پچ روی **کلون تازهٔ کامیت پایه** با `git am` اعمال و دروازهٔ کامل روی نتیجه سبز شود. پچ‌ها در مخزن کامیت نمی‌شوند؛ در محل پایدار بیرونی بارگذاری می‌شوند. | بازبینی |
| G14 | **CI قرمز شد؟ همه‌چیز می‌ایستد.** پیش از هر کار تازه: رفع در کامیتِ بعدی یا `git revert` همان کامیت. روی پایهٔ قرمز کار نکنید. | بازبینی |
| G15 | **`check-range`:** `node tooling/git-discipline.ts check-range <پایه>..HEAD` قالب پیام کامیت‌های یک بازه را می‌سنجد (برای CI/بازبینی). **در CI خودکار است:** گام «Commit messages (check-range)» در `ci.yml` با `node tooling/git-discipline.ts ci-range` بازهٔ PR یا پوش را می‌سنجد (منطق انتخاب بازه: `planCiRange`؛ checkout با `fetch-depth: 0`)؛ دورزدنی نیست. `verify` باید در Branch protection الزامی باشد (اقدام مالک). | دستی/CI |

## «تمام شد» یعنی
معیارهای پذیرش با تست پوشش داده شده، CI سبز، قرارداد دست‌نخورده (یا تأییدشده)، فقط فایل‌های مجاز تغییر کرده، README ماژول روزآمد، بازبینی (انسان در ناحیهٔ پرریسک)، یادداشت تحویل نوشته شده، کامیت‌ها طبق «انضباط گیت» (G1–G15) زده شده و پچ تحویل روی کلون تازه اثبات شده است.

مستنداتِ `docs/` هرگز خالی/بریده نیستند و شمارهٔ task/handoff/ADR یکتا و بی‌شکاف است؛ آزمونِ `tooling/artifact-integrity.repo.test.ts` آن را می‌گیرد (ADR-0079). فایلِ خالی را با `git show <کامیتِ سالم>:<مسیر>` برگردانید، نه از حافظه.
