# ARCHITECTURE.md — نقشهٔ ۵‌دقیقه‌ایِ پروژه

> **برای چه کسی؟** هر برنامه‌نویس یا ایجنتِ هوش مصنوعیِ تازه‌وارد. با خواندنِ فقط همین فایل باید بدانید: پروژه از چه ساخته شده، هر ماژول کجاست و به چه وابسته است، چرا هر تصمیمِ بزرگ گرفته شد، چه چیزی تمام است و چه چیزی هنوز بدهی است.
> **این فایل منبعِ حقیقت نیست؛ فهرستِ راهنماست.** در تعارض، این ترتیب برنده است: `src/modules/registry.ts` ← `index.ts`ِ ماژول ← `README.md`ِ ماژول ← ADR ← یادداشتِ تحویل ← همین فایل (بخش ۹).
> **تاریخِ تطبیق:** پایهٔ `d7de327` روی `main` + برشِ ۰۱۱۱ (آخرین برشِ محصولی: تحویل ۰۱۱۱، ADR-0112)؛ عددهای ADR/تحویل/task شاملِ دو برشِ فقط‌مستند/نگهبان‌اند (ADR-0101 با تحویل ۰۱۰۰ و task ۰۰۹۸؛ ADR-0102 با تحویل ۰۱۰۱ و task ۰۰۹۹) و **از برشِ ۰۱۰۱ به بعد با آزمون قفل شده‌اند** (`tooling/architecture-map.repo.test.ts`؛ بخش ۱۰). همهٔ عددها از خودِ مخزن شمرده شده‌اند (روشِ بازتولید: بخش ۱۰).

**فهرست:** ۰ خلاصه · ۱ مسیرِ خواندن · ۲ قواعد · ۳ **نقشهٔ ماژول‌ها** · ۴ **نمودار و جدولِ وابستگی/export** · ۵ زمان‌اجرا و اتصال‌ها · ۶ الگوها و نگهبان‌ها · ۷ نقشهٔ مستندات · ۸ **خلاصهٔ ADRها** · ۹ **وضعیت، بدهی، مسیر پیش‌رو** · ۱۰ نگهداریِ فایل

## ۰. خلاصهٔ یک‌دقیقه‌ای

- **چیست:** پلتفرمِ هوش مصنوعیِ حقوقیِ فارسی (راست‌به‌چپ، تقویمِ جلالی)؛ هدف: وبِ مستقل + دسکتاپِ ویندوز با **یک موتورِ مشترک**.
- **امروز چیست:** یک **کتابخانهٔ ماژولارِ بسیار سخت‌گیرانه و پرآزمون** (۵۸ ماژول، ۱۱۲ ADR، دروازهٔ CI با کفِ ۱۳٬۱۰۶ آزمونِ سبز روی ۵۱۲ فایل) + یک رابطِ Next.js با چند «میزِ کار» (workbench) + پروب‌های سلامت. **محصولِ سرتاسریِ قابل‌استفادهٔ کاربر هنوز نیست**: هیچ API ورود/پرسش/اعتبار به رابط وصل نشده و دسکتاپ شروع نشده است (بخش ۹).
- **سبکِ کار:** هر «برش» = یک ماژول/تغییرِ کوچک + آزمون + ADR + یادداشتِ تحویل؛ پایه‌اش «شکست‌بسته» (fail-closed) و «بی‌پیش‌فرضِ پنهان» است، چون حوزه پول، هویت و ارجاعِ حقوقی است.

| شمارنده | مقدار | منبع |
|---|---|---|
| ماژول در `src/modules/` | **۵۸** (۲۰ خالص، ۳۸ دارای I/O؛ ۴۹ با `humanReview`) | پوشه‌ها + `registry.ts` |
| ردیف در registry | ۷۸ (۵۸ ساخته‌شده + ۲۰ برنامه‌ریزی‌شدهٔ هنوز نساخته) | `registry.ts` |
| ADR | ۱۱۲ (۰۰۰۱–۰۱۱۲؛ ۰۱۰۱ همین سند و ۰۱۰۲ نگهبانِ آن): ۱۰۱ «پیشنهادی»، ۷ «پذیرفته‌شده»، ۴ بدون خطِ وضعیت | `docs/adr/` |
| یادداشتِ تحویل / task | ۱۱۱ / ۱۰۹ (+ `_TEMPLATE.md`؛ شماره‌گذاریِ بی‌شکاف) | `docs/handoffs/`، `docs/tasks/` |
| دروازهٔ آزمون | کفِ `MIN_PASSED_TESTS = 13106`، صفر ردشده، صفر شکست | `tooling/ci-tests.ts` |
| لایه‌ها در registry | L0…L9 (فقط «جهتِ ساخت»؛ وابستگی فقط رو به هم‌تراز/پایین) | `registry.ts` |

## ۱. مسیرِ خواندنِ پیشنهادی (۵ دقیقه)

1. این فایل (بخش‌های ۱–۴ و ۹).
2. `AGENTS.md` — قواعد، فرمان‌ها و انضباطِ گیت (G1–G15). **توجه:** بخشِ «دستورها»یش عملاً یک بایگانیِ طولانیِ یک‌خطیِ تصمیم‌هاست؛ برای شروع کافی نیست جز قواعدِ پایین‌ترش.
3. `src/modules/registry.ts` — لایه، وابستگی‌های مجاز، `pure`، `humanReview`.
4. فقط `README.md` و `index.ts`ِ ماژولی که قرار است لمس کنید؛ ADRِ مربوطه را از جدولِ بخش ۸ پیدا کنید.
5. آخرین یادداشتِ تحویلِ محصولی (`docs/handoffs/0111-auth-routes-wiring.md`) برای «گام بعد» و تأییدهای معلق (۰۱۰۰ فقط‌مستند است و همین نقشه را ثبت می‌کند؛ ۰۱۰۱ نگهبانِ تطبیقِ همین فایل است).

## ۲. قواعدِ طلایی (چکیده؛ جزئیات: ADR-0001 و `AGENTS.md`)

1. **یک ماژول، یک مسئولیت؛ فقط از `@/modules/x` (یعنی `index.ts`) import کنید**، هرگز از فایلِ داخلیِ ماژولِ دیگر. بررسیِ مرز در هر اجرای آزمون: `tooling/boundaries.test.ts`.
2. **وابستگی فقط رو به پایین و فقط آنچه در registry اعلام شده؛ چرخه ممنوع.** افزودن/تغییرِ ماژول = ویرایشِ `registry.ts` + تأییدِ مالکِ معماری.
3. **ماژولِ خالص (`pure:true`) هیچ I/O ندارد** (فایل، شبکه، پایگاه، ساعتِ سیستم، Next/React). ساعت، تایمر، `fetch`، `crypto`، پایگاه همه **تزریق** می‌شوند (پورت و آداپتور).
4. **شکست‌پذیرها `Result` برمی‌گردانند، نه `throw`**؛ ورودیِ ناشناخته/نامعتبر ⇒ **رد** (fail-closed)، هرگز بازگشتِ بی‌صدا به حالتِ «امن‌تر به نظر».
5. **عددِ حقوقی (تعرفه، شاخص، دیه) هرگز از حافظهٔ مدل**؛ فقط از منبعِ تأییدشدهٔ حقوقدان؛ امروز همه `pending-legal-review`اند.
6. **قانونِ آهنینِ آزمون (G4):** آزمونِ موجود تغییر/حذف/جابه‌جا نمی‌شود؛ فقط افزوده می‌شود. استثنا فقط با trailerِ `Test-Change-Approved: <دلیل و تأییدکننده>`. کفِ دروازه فقط بالا می‌رود (ADR-0012).
7. **قالبِ کامیت (G5):** `type(scope): subject`؛ **یک کامیت، یک ماژول (G7)** مگر `Multi-Module:`؛ تغییرِ ناحیهٔ پرریسک نیازمندِ تگِ پیشینِ `pre-risk/YYYYMMDD-<slug>` و trailerِ `Risk-Tag:` است (G8).
8. **وابستگیِ خارجیِ تازه = ADR** (مجوز + امنیت). پیش‌فرض: اضافه نکنید. مشخصاتِ مبهم؟ حدس نزنید، سؤال ثبت کنید.
9. **مستندِ دروغ هزینه دارد** (ADR-0038): مسیرهای بک‌تیکی و `npm run` در `AGENTS.md`، سه سندِ `docs/` و READMEِ ماژول‌ها با آزمون سنجیده می‌شوند.

### فرمان‌ها

```text
npx vitest run                          # همهٔ آزمون‌ها + بررسی مرزها
node tooling/ci-tests.ts                # دروازهٔ صفر-ردِ CI؛ نیازمند PostgreSQL واقعی (KB_TEST_DATABASE_URL / DATABASE_URL)
npx tsc --noEmit                        # تایپ
npm run build                           # ساختِ Next.js
node tooling/git-discipline.ts install  # یک‌بار پس از کلون: هوک‌های گیت
```

CLIهای استقرار (همه: `status` فقط‌خواندنی، کدِ خروجِ بسته ۰..۸، شِما فقط از envِ اختصاصی): `settlement:migrate`، `settlement:pending`، `policy:migrate`، `policy:grants`، `identity:migrate`، `identity:grants`، `rate-store:migrate`، و ابزارِ اندازه‌گیریِ `backlog:cost`. ترتیبِ استقرارِ نقش‌ها: `docs/runbooks/`.

## ۳. نقشهٔ ماژول‌ها (Module Map)

**دسته‌بندی دو محور دارد:** (الف) *خانوادهٔ دامنه* A–G در ادامه؛ (ب) *نوعِ ماژول* که بین همهٔ خانواده‌ها تکرار می‌شود و با نشانه‌های زیر خوانده می‌شود. نگاشت به برچسب‌های رایج:

| برچسبِ رایج | چه چیزهایی | کجا |
|---|---|---|
| **Core** | کتابخانه‌های خالصِ پایه و منطقِ قطعیِ حقوقی/AI/پول | خانواده‌های A، B، D، و هستهٔ E/F/G (`pure:true` یا بی‌پایگاه) |
| **Data** | ذخیره و جست‌وجو؛ آداپتورهای PostgreSQL با SQLِ دفتردار | C، `ledger`، `settlement`، `tool-policy-store-pg`، `identity-store-pg`، `rate-store-pg` |
| **Security** | هویت، نشست، CSRF، محدودکنندهٔ نرخ، کمترین امتیازِ نقشِ پایگاه، شکست‌بسته | G، `*-grants`، و ناورداهای trigger در همهٔ آداپتورهای PG |
| **Tooling (استقرار/اجرا)** | CLIِ مهاجرت/حقوق، میزبان‌ها و bootstrapها، پروب‌ها | `*-migrate`، `*-grants`، `*-host`، `*-bootstrap`، `*-runtime`، و پوشهٔ `tooling/` (بخش ۶) |
| **UI** | رابط Next.js — **ماژول نیست**؛ مصرف‌کنندهٔ ماژول‌هاست | `src/app/` (بخش ۵) |

راهنمای نشانه‌ها در درخت: `L<n>` لایهٔ registry؛ `pure` بی‌I/O؛ `I/O` دارای پایگاه/پروسه/شبکه؛ `⚠` = `humanReview` (ناحیهٔ پرریسک، بازبینیِ انسانیِ اجباری).

```text
src/modules/  (58 ماژول)
├─ [A] پایه (Foundation) — خالص و بی‌I/O  — 3 ماژول
│   ├─ shared-types                 L0  pure    Result/DomainError/تاریخ؛ قرارداد مشترک همه
│   ├─ persian-text                 L1  pure    نرمال‌سازی فارسی، ارقام، کلید جست‌وجو
│   └─ jalali-date                  L1  pure ⚠  تقویم جلالی/میلادی، مواعد (خطای یک روز = مهلت از دست رفته)
├─ [B] دامنهٔ حقوقی — منطق قطعی و پرریسک  — 4 ماژول
│   ├─ legal-calc                   L1  pure ⚠  هزینه دادرسی، تأخیر تأدیه، ارث… با جدول نسخه‌دار (در انتظار تأیید حقوقدان)
│   ├─ calc-tools                   L3  pure    توصیف/اعتبارسنجی/اجرای ابزارهای محاسبه برای مدل
│   ├─ legal-kb-schema              L2  pure ⚠  مدل داده قانون/ماده/نسخه/رأی، کلید ارجاع، تاریخ ISO
│   └─ citation-verifier            L3  pure ⚠  راستی‌آزمایی ارجاع/نقل‌قول؛ ارجاع نامعتبر هرگز خروجی نمی‌شود
├─ [C] داده و دانش (Knowledge Data)  — 2 ماژول
│   ├─ legal-kb-store               L2  I/O     ذخیره و جست‌وجوی زمان‌دار KB روی PG + ممیزی و مهاجرت
│   └─ retrieval                    L3  I/O     بازیابی پرسش طبیعی با آرام‌سازی کنترل‌شده و فیلتر اعتبار
├─ [D] موتور هوش مصنوعی (AI Engine)  — 9 ماژول
│   ├─ ai-gateway                   L3  I/O     واسط یکسان مدل زبانی، retry/fallback، گام ابزار، هزینه
│   ├─ ai-provider-http             L4  I/O  ⚠  انتقال HTTP برای OpenAI/Anthropic (بی‌نشت کلید، بی‌redirect)
│   ├─ tool-loop                    L4  pure ⚠  ماشین حالت خالص حلقه ابزار + بودجه
│   ├─ tool-runner                  L4  I/O  ⚠  مجری I/O حلقه ابزار (لغو، abort، حسابداری)
│   ├─ tool-call-deadline           L4  I/O  ⚠  سقف سخت مهلت تماس مدل (رفع «گام زامبی»)
│   ├─ calc-tool-executor           L4  pure ⚠  پل نگاشت calc-tools ← tool-runner
│   ├─ calc-answer-cards            L4  pure ⚠  ساخت کارت پاسخ محاسبه از رویداد بی‌واسطه
│   ├─ calc-answer-service          L4  I/O  ⚠  ریشه ترکیب بی‌I/O پاسخ محاسبه
│   └─ ai-orchestrator              L4  I/O  ⚠  پرسش←پاسخ مستند: بازیابی+مدل+راستی‌آزمایی+ترمیم کنترل‌شده
├─ [E] پول: دفتر، اندازه‌گیری و تسویه (Money)  — 13 ماژول
│   ├─ ledger                       L3  I/O  ⚠  دفتر اعتبار: reserve/charge/refund، مرز مستأجر، PG
│   ├─ metering                     L4  I/O  ⚠  اندازه‌گیری مصرف مدل روی ledger (رزرو بدترین حالت)
│   ├─ metered-tool-gateway         L4  I/O  ⚠  اندازه‌گیری مصرف گام ابزار؛ خودش ToolGateway است
│   ├─ durable-tool-gateway         L5  I/O  ⚠  ترکیب metered-tool-gateway با outbox ماندگار settlement
│   ├─ settlement                   L4  I/O  ⚠  تسویه ماندگار: outbox، رفتگر، dead-letter، PG
│   ├─ settlement-runtime           L5  I/O  ⚠  ریشه ترکیب و چرخه عمر رفتگر تسویه
│   ├─ settlement-host              L6  I/O  ⚠  میزبان فرایندی: singleton، خاموشی مرتب، سه پروب
│   ├─ settlement-bootstrap         L7  I/O  ⚠  مرز برنامه: env، بوت بی‌مسدودی، پروب HTTP، سیم backlog
│   ├─ settlement-migrate           L5  I/O  ⚠  CLI مهاجرت شِمای ledger/settlement
│   ├─ settlement-backlog           L5  I/O  ⚠  پایش فقط‌خواندنی پسماند dead-letter
│   ├─ settlement-backlog-watch     L6  I/O  ⚠  پایش زنده backlog برای پروب‌ها
│   ├─ settlement-pending           L5  I/O  ⚠  نمایه مشتق «مرده‌های در انتظار تأیید» (trigger) + down
│   └─ settlement-pending-migrate   L7  I/O  ⚠  CLI نصب/بازگشت نمایه pending
├─ [F] حاکمیت سیاست ابزار (Tool Policy)  — 12 ماژول
│   ├─ tool-policy                  L5  pure ⚠  آستانه‌های دروازه ابزار با رابطه‌های ساختاری (خالص)
│   ├─ tool-policy-admin            L5  pure ⚠  مدیریت نسخه‌دار سیاست (CAS) روی پورت
│   ├─ tool-policy-store-pg         L6  I/O  ⚠  آداپتور PG نسخه‌های سیاست
│   ├─ tool-policy-source           L6  pure ⚠  منبع تازه‌شونده سیاست (snapshot/stale)
│   ├─ tool-policy-refresher        L6  pure ⚠  حلقه تازه‌سازی دوره‌ای سیاست
│   ├─ tool-policy-runtime          L7  I/O  ⚠  ریشه I/O سیاست (start/stop/health)
│   ├─ tool-policy-binding          L7  pure ⚠  پین‌کردن سیاست معتبر به‌ازای هر درخواست
│   ├─ tool-policy-preflight        L8  pure ⚠  پیش‌بازرسی انتشار سیاست با همان مسیر اجرا
│   ├─ tool-policy-host             L8  I/O  ⚠  میزبان فرایندی سیاست (بوت شکست‌بسته، پروب)
│   ├─ tool-policy-bootstrap        L9  I/O  ⚠  اتصال host به برنامه با env (پیش‌فرض خاموش)
│   ├─ tool-policy-migrate          L7  I/O  ⚠  CLI مهاجرت شِمای سیاست
│   └─ tool-policy-grants           L7  I/O  ⚠  CLI حقوق نقش زمان اجرا (کمترین امتیاز)
├─ [G] هویت و امنیت (Identity & Security)  — 15 ماژول
│   ├─ identity                     L3  I/O  ⚠  ورود OTP، نشست مات، نقش/مجوز، مستأجر؛ رد پیش‌فرض
│   ├─ identity-store-pg            L4  I/O  ⚠  آداپتور PG هویت؛ CAS و ناورداها با trigger پایگاه
│   ├─ identity-migrate             L5  I/O  ⚠  CLI مهاجرت شِمای هویت
│   ├─ identity-grants              L5  I/O  ⚠  CLI حقوق نقش برنامه هویت (GRANT ستونی)
│   ├─ identity-http                L5  I/O  ⚠  هستهٔ HTTP فریم‌ورک‌-مستقل: کوکی __Host-sid، CSRF، Origin
│   ├─ identity-web                 L6  I/O  ⚠  آداپتور Request→Response با سقف بایت واقعی
│   ├─ identity-root                L7  I/O  ⚠  ریشهٔ ترکیبِ تنبل/تک‌پرواز و شکست‌بستهٔ هویت؛ بی‌import، همه‌چیز تزریقی
│   ├─ identity-env                 L6  pure ⚠  بارِ شکست‌بسته‌ی پیکربندی ورود از env (AUTH_*)؛ بی‌import، رازها پنهان از لاگ
│   ├─ identity-ratelimit           L5  pure ⚠  GCRA شکست‌بسته، IP مورد اعتماد، guard پیش از بدنه
│   ├─ rate-store-pg                L4  I/O  ⚠  ذخیره مشترک نرخ روی PG (CAS تک‌دستوری)
│   ├─ rate-store-migrate           L5  I/O  ⚠  CLI مهاجرت شِمای ذخیره نرخ
│   ├─ rate-store-grants            L5  I/O  ⚠  CLI حقوق نقش برنامه ذخیره نرخ (TRUNCATE هرگز)
│   ├─ rate-store-purge             L5  pure    حلقه نگهداشت دوره‌ای ذخیره نرخ (دسته‌ای، کران‌دار، پس‌رو)
│   ├─ rate-store-purge-bootstrap   L6  I/O     بوت حلقه نگهداشت نرخ: env شکست‌بسته (پیش‌فرض خاموش)، singleton، خاموشی با release
│   └─ rate-purge-probe             L6  pure    پروب‌های live/startup/ready حلقه نگهداشت نرخ؛ «نمی‌دانم» ⇒ ۵۰۳؛ بی‌import از هر ماژول
```

### الگوهای تکرارشونده در نامِ ماژول‌ها (برای حدس‌زدنِ سریعِ نقش)

| پسوند/الگو | معنا | نمونه |
|---|---|---|
| `X` | هستهٔ دامنه؛ پورت‌های تزریقی، بی‌I/O (یا فقط پورت) | `identity`، `settlement`، `tool-policy` |
| `X-store-pg` / `X-pg` | آداپتور PostgreSQL پورتِ ذخیره؛ مهاجرتِ SQLِ دفتردار و checksum‌دار، CASِ اتمی، ناورداها با trigger | `identity-store-pg`، `rate-store-pg`، `tool-policy-store-pg` |
| `X-migrate` | CLIِ مهاجرتِ زمانِ استقرار با نقشِ مهاجرتِ جدا (`status`/`up`، `--create-schema` فقط صریح) | `identity-migrate`، `rate-store-migrate` |
| `X-grants` | CLIِ حقوقِ نقشِ زمانِ اجرا، کمترین امتیاز (`plan`/`verify`/`apply`) | `identity-grants`، `rate-store-grants`، `tool-policy-grants` |
| `X-runtime` → `X-host` → `X-bootstrap` | زنجیرهٔ سه‌پلهٔ چرخهٔ عمرِ فرایند: ریشهٔ ترکیب ← singleton و پروب‌ها ← env و اتصال به برنامه | `settlement-*`، `tool-policy-*` |
| `X-http` / `X-web` | هستهٔ HTTPِ فریم‌ورک‌-مستقل ← آداپتورِ `Request`/`Response` | `identity-http`، `identity-web` |
### خانواده‌ها در یک نگاه

| خانواده | هدف | نقطهٔ ورودِ بیرونی | نکتهٔ مهم |
|---|---|---|---|
| **A پایه** | نوع‌های مشترک، متنِ فارسی، تقویمِ جلالی | `index.ts`ِ هر کدام | `jalali-date`: خطای یک روز = از دست رفتنِ مهلتِ قانونی (بازبینیِ انسانی) |
| **B دامنهٔ حقوقی** | محاسبه (هزینهٔ دادرسی، تأخیرِ تأدیه، ارث)، شمای دانش، راستی‌آزمایی | `calculate*`، `verifyCitation(s)`، `loadCorpus` | جدولِ عددها فقط از حقوقدان و امروز `pending-legal-review` |
| **C داده و دانش** | ذخیره/جست‌وجوی زمان‌دارِ قانون و بازیابی | `createKbStore`، `retrieve` | تنها بخشی از مسیرِ دانش که به رابط وصل است (فقط خواندن) |
| **D موتورِ AI** | واسطِ مدل، حلقهٔ ابزار، پاسخِ محاسبه، ارکستراتور | `createOrchestrator`، `createCalcAnswerService`، `createHttpToolProvider` | **به رابط وصل نیست**؛ پول از طریقِ پورتِ `spendGate`/دروازهٔ اندازه‌گیرشده می‌آید |
| **E پول** | دفترِ اعتبار، اندازه‌گیری، تسویهٔ ماندگار و عملیاتِ آن | `createLedger`، `createMeteredGateway`، `createDurableToolGateway`، `startSettlementBootstrap` | تنها خانواده‌ای که بخشی‌اش در `instrumentation` وصل است (پیش‌فرض خاموش) |
| **F سیاستِ ابزار** | آستانه‌های نسخه‌دارِ دروازهٔ ابزار + چرخهٔ عمر | `startToolPolicyBootstrap`، `createPolicyBinding`، `preflightToolPolicy` | وصل به `instrumentation` و پروب‌های `/api/health/policy/*` (پیش‌فرض خاموش) |
| **G هویت و امنیت** | ورود، نشست، HTTP، نرخ‌گیری و ذخیره‌هایشان | `createIdentityService`، `createIdentityHttp`، `createIdentityWeb`، `createRateLimiter` | **هنوز به `src/app` وصل نیست**؛ پورت‌های ساختاری، بی‌import از هم |


## ۴. نمودارِ وابستگی‌ها

> **منبع:** `import`های واقعیِ کدِ منبعِ هر ماژول (بدونِ آزمون)، نه فقط فهرستِ مجازِ registry. تفاوتِ این دو در «یافته‌ها»ی زیر آمده است. فلش = «وابسته است به».

### ۴.۱ نمای کلان (خانواده‌ها؛ عددِ روی فلش = تعدادِ importهای بین‌خانواده‌ای)

```mermaid
flowchart BT
  A["A · پایه"]
  B["B · دامنهٔ حقوقی"]
  C["C · داده و دانش"]
  D["D · موتور هوش مصنوعی"]
  E["E · پول: دفتر، اندازه‌گیری و تسویه"]
  F["F · حاکمیت سیاست ابزار"]
  G["G · هویت و امنیت"]
  D -->|4| B
  D -->|1| C
  B -->|5| A
  E -->|3| D
  C -->|1| B
  C -->|2| A
  F -->|6| E
  F -->|4| D
```

نکته‌ها: **G (هویت و امنیت) هیچ importی از خانوادهٔ دیگر ندارد** و حتی درونِ خودش چند پیوند «ساختاری» است نه import (عمداً: هر ماژول پورتِ ساختاری می‌گیرد و سازگاری را آزمونِ `tooling/*-e2e.test.ts` با `tsc` و اجرا قفل می‌کند). **F بالاترین خانواده است** (به E و D تکیه دارد). هیچ ماژولی به بالاتر از خود وابسته نیست.

### ۴.۲ جزئیاتِ درون‌خانواده‌ای

**D — موتورِ هوش مصنوعی** (وابستگی‌های بیرونی: `calc-tools` ← سه ماژولِ calc-*؛ `retrieval` و `citation-verifier` ← `ai-orchestrator`)

```mermaid
flowchart BT
  ai_gateway["ai-gateway"]
  ai_provider_http["ai-provider-http"]
  tool_loop["tool-loop"]
  tool_runner["tool-runner"]
  tool_call_deadline["tool-call-deadline"]
  calc_tool_executor["calc-tool-executor"]
  calc_answer_cards["calc-answer-cards"]
  calc_answer_service["calc-answer-service"]
  ai_orchestrator["ai-orchestrator"]
  ai_provider_http --> ai_gateway
  tool_loop --> ai_gateway
  tool_runner --> ai_gateway
  tool_runner --> tool_loop
  tool_call_deadline --> ai_gateway
  calc_tool_executor --> tool_runner
  calc_answer_cards --> calc_tool_executor
  calc_answer_cards --> tool_runner
  calc_answer_service --> ai_gateway
  calc_answer_service --> calc_answer_cards
  calc_answer_service --> calc_tool_executor
  calc_answer_service --> tool_loop
  calc_answer_service --> tool_runner
  ai_orchestrator --> ai_gateway
```

**E — پول** (بیرونی: `ai-gateway` ← `metering`، `metered-tool-gateway`، `durable-tool-gateway`)

```mermaid
flowchart BT
  ledger["ledger"]
  metering["metering"]
  metered_tool_gateway["metered-tool-gateway"]
  durable_tool_gateway["durable-tool-gateway"]
  settlement["settlement"]
  settlement_runtime["settlement-runtime"]
  settlement_host["settlement-host"]
  settlement_bootstrap["settlement-bootstrap"]
  settlement_migrate["settlement-migrate"]
  settlement_backlog["settlement-backlog"]
  settlement_backlog_watch["settlement-backlog-watch"]
  settlement_pending["settlement-pending"]
  settlement_pending_migrate["settlement-pending-migrate"]
  metering --> ledger
  metered_tool_gateway --> metering
  metered_tool_gateway --> ledger
  durable_tool_gateway --> metered_tool_gateway
  durable_tool_gateway --> settlement
  durable_tool_gateway --> ledger
  settlement --> ledger
  settlement --> metering
  settlement_runtime --> settlement
  settlement_runtime --> ledger
  settlement_host --> settlement_runtime
  settlement_bootstrap --> settlement_host
  settlement_bootstrap --> settlement_runtime
  settlement_bootstrap --> settlement
  settlement_bootstrap --> settlement_pending
  settlement_bootstrap --> settlement_backlog_watch
  settlement_migrate --> settlement
  settlement_migrate --> ledger
  settlement_backlog --> settlement
  settlement_backlog_watch --> settlement
  settlement_backlog_watch --> settlement_backlog
  settlement_pending --> ledger
  settlement_pending --> settlement
  settlement_pending_migrate --> settlement_backlog_watch
  settlement_pending_migrate --> settlement
  settlement_pending_migrate --> settlement_pending
  settlement_pending_migrate --> ledger
```

**F — سیاستِ ابزار** (بیرونی: `ledger`، `metering`، `tool-call-deadline`، `tool-loop`، `tool-runner`، `calc-answer-cards` ← `tool-policy`؛ `settlement-runtime`/`settlement-host` ← `tool-policy-runtime`/`-host`/`-bootstrap`)

```mermaid
flowchart BT
  tool_policy["tool-policy"]
  tool_policy_admin["tool-policy-admin"]
  tool_policy_store_pg["tool-policy-store-pg"]
  tool_policy_source["tool-policy-source"]
  tool_policy_refresher["tool-policy-refresher"]
  tool_policy_runtime["tool-policy-runtime"]
  tool_policy_binding["tool-policy-binding"]
  tool_policy_preflight["tool-policy-preflight"]
  tool_policy_host["tool-policy-host"]
  tool_policy_bootstrap["tool-policy-bootstrap"]
  tool_policy_migrate["tool-policy-migrate"]
  tool_policy_grants["tool-policy-grants"]
  tool_policy_admin --> tool_policy
  tool_policy_store_pg --> tool_policy_admin
  tool_policy_source --> tool_policy_admin
  tool_policy_source --> tool_policy
  tool_policy_refresher --> tool_policy_source
  tool_policy_runtime --> tool_policy_admin
  tool_policy_runtime --> tool_policy_refresher
  tool_policy_runtime --> tool_policy_source
  tool_policy_runtime --> tool_policy_store_pg
  tool_policy_binding --> tool_policy
  tool_policy_preflight --> tool_policy_admin
  tool_policy_preflight --> tool_policy
  tool_policy_preflight --> tool_policy_binding
  tool_policy_host --> tool_policy_runtime
  tool_policy_bootstrap --> tool_policy_host
  tool_policy_bootstrap --> tool_policy_runtime
  tool_policy_migrate --> tool_policy_store_pg
```

**G — هویت و امنیت** (فلشِ ممتد = import؛ فلشِ خط‌چین = پیوندِ **ساختاری/قراردادی** بدونِ import: `identity-web` ↔ پورتِ شش‌تابعیِ `identity-http`، `identity-ratelimit` ↔ پورتِ `RateStore` ↔ `rate-store-pg`، `identity-grants` ↔ بلوکِ `GRANT`ِ README ی `identity-store-pg`، `rate-store-grants` ↔ بلوکِ `GRANT`ِ README ی `rate-store-pg`، `rate-store-purge` ↔ پورتِ `purgeExpired`ِ `rate-store-pg`)

```mermaid
flowchart BT
  identity["identity"]
  identity_store_pg["identity-store-pg"]
  identity_migrate["identity-migrate"]
  identity_grants["identity-grants"]
  identity_http["identity-http"]
  identity_web["identity-web"]
  identity_env["identity-env"]
  identity_root["identity-root"]
  identity_ratelimit["identity-ratelimit"]
  rate_store_pg["rate-store-pg"]
  rate_store_migrate["rate-store-migrate"]
  rate_store_grants["rate-store-grants"]
  rate_store_purge["rate-store-purge"]
  rate_store_purge_bootstrap["rate-store-purge-bootstrap"]
  rate_purge_probe["rate-purge-probe"]
  identity_store_pg --> identity
  identity_migrate --> identity_store_pg
  identity_http --> identity
  rate_store_migrate --> rate_store_pg
  identity_web -.-> identity_http
  identity_ratelimit -.-> rate_store_pg
  identity_grants -.-> identity_store_pg
  rate_store_grants -.-> rate_store_pg
  rate_store_purge -.-> rate_store_pg
  rate_store_purge_bootstrap --> rate_store_pg
  rate_store_purge_bootstrap --> rate_store_purge
```

### ۴.۳ جدولِ کاملِ وابستگی و export

ستون‌ها: *وابسته به* = importهای واقعیِ کدِ منبع؛ *مصرف‌کنندگان* = چه ماژول‌هایی آن را import می‌کنند (خالی = نقطهٔ ورود/برگ: یا ریشهٔ ترکیب، یا CLI، یا هنوز به چیزی وصل نیست)؛ *export کلیدی* = چند تابع/ثابتِ نخستِ `index.ts` (فهرستِ کامل را از `index.ts` بخوانید؛ همهٔ typeها نیامده‌اند).

#### A. پایه (Foundation) — خالص و بی‌I/O

| ماژول | لایه | وابسته به (registry) | مصرف‌کنندگان در ماژول‌ها | export کلیدی |
|---|:-:|---|---|---|
| `shared-types` | 0 | — | `calc-tools`، `citation-verifier`، `jalali-date`، `legal-calc`، `legal-kb-schema`، `persian-text` | `ok`، `err` (2 export) |
| `persian-text` | 1 | `shared-types` | `legal-kb-store`، `retrieval` | `normalizePersianText`، `normalizeForStorage`، `normalizeForDisplay`، `searchKey`، `ZWNJ` (13 export) |
| `jalali-date` | 1 | `shared-types` | `legal-calc` | `isJalaliLeapYear`، `jalaliMonthLength`، `validateJalaliDate`، `validateGregorianDate`، `MIN_JALALI_YEAR` (28 export) |

#### B. دامنهٔ حقوقی — منطق قطعی و پرریسک

| ماژول | لایه | وابسته به (registry) | مصرف‌کنندگان در ماژول‌ها | export کلیدی |
|---|:-:|---|---|---|
| `legal-calc` | 1 | `shared-types`، `jalali-date` | `calc-tools` | `calculateCourtFee`، `findCourtFeeTariff`، `validateCourtFeeTariff`، `calculateLatePayment`، `COURT_FEE_TARIFFS` (52 export) |
| `calc-tools` | 3 | `legal-calc`، `shared-types` | `calc-answer-cards`، `calc-answer-service`، `calc-tool-executor` | `executeCalcTool`، `executeCalcToolJson`، `isCalcToolName`، `CALC_TOOLS` (14 export) |
| `legal-kb-schema` | 2 | `shared-types` | `citation-verifier`، `legal-kb-store` | `loadCorpus`، `loadCorpusFromJson`، `buildCorpusIndex`، `findArticle`، `KB_LIMITS` (49 export) |
| `citation-verifier` | 3 | `legal-kb-schema`، `shared-types` | `ai-orchestrator` | `verifyCitation`، `verifyCitations`، `checkText`، `redactRejected`، `DEFAULT_REDACTION` (23 export) |

#### C. داده و دانش (Knowledge Data)

| ماژول | لایه | وابسته به (registry) | مصرف‌کنندگان در ماژول‌ها | export کلیدی |
|---|:-:|---|---|---|
| `legal-kb-store` | 2 | `legal-kb-schema`، `persian-text` | `retrieval` | `createKbStore`، `auditSchemaName`، `parseSchemaName`، `searchSchemaName`، `DEFAULT_SCHEMA` (35 export) |
| `retrieval` | 3 | `persian-text`، `legal-kb-store` | `ai-orchestrator` | `retrieve`، `parseRequest`، `toPassage`، `planQuery`، `DEFAULTS` (31 export) |

#### D. موتور هوش مصنوعی (AI Engine)

| ماژول | لایه | وابسته به (registry) | مصرف‌کنندگان در ماژول‌ها | export کلیدی |
|---|:-:|---|---|---|
| `ai-gateway` | 3 | — | `ai-orchestrator`، `ai-provider-http`، `calc-answer-service`، `durable-tool-gateway`، `metered-tool-gateway`، `metering`، `tool-call-deadline`، `tool-loop`، `tool-runner` | `createGateway`، `createResilientGateway`، `resolvePolicy`، `computeBackoff`، `POLICY_LIMITS` (94 export) |
| `ai-provider-http` | 4 | `ai-gateway` | — | `createHttpToolProvider`، `HTTP_PROVIDER_LIMITS` (7 export) |
| `tool-loop` | 4 | `ai-gateway` | `calc-answer-service`، `tool-policy`، `tool-runner` | `createToolLoop`، `resolveToolLoopConfig`، `canonicalCallKey`، `budgetVerdict`، `LOOP_LIMITS` (22 export) |
| `tool-runner` | 4 | `ai-gateway`، `tool-loop` | `calc-answer-cards`، `calc-answer-service`، `calc-tool-executor`، `tool-policy` | `createToolRunner`، `resolveRunnerOptions`، `judgeExecution`، `ABORT_GRACE_MS` (19 export) |
| `tool-call-deadline` | 4 | `ai-gateway` | `tool-policy` | `createDeadlineToolGateway`، `checkTimingRelations`، `DEADLINE_MESSAGES` (10 export) |
| `calc-tool-executor` | 4 | `calc-tools`، `tool-runner` | `calc-answer-cards`، `calc-answer-service` | `createCalcToolExecutor`، `CALC_ABORTED_CONTENT` (7 export) |
| `calc-answer-cards` | 4 | `calc-tools`، `calc-tool-executor`، `tool-runner` | `calc-answer-service`، `tool-policy` | `createCardCollector`، `MAX_CARDS_CEILING` (16 export) |
| `calc-answer-service` | 4 | `ai-gateway`، `calc-answer-cards`، `calc-tool-executor`، `calc-tools`، `tool-loop`، `tool-runner` | — | `createCalcAnswerService`، `MODEL_NAME_MAX` (16 export) |
| `ai-orchestrator` | 4 | `citation-verifier`، `retrieval`، `ai-gateway` | — | `createOrchestrator`، `createCitationChecker`، `resolveConfig`، `parseAskRequest`، `REQUEST_LIMITS` (68 export) |

#### E. پول: دفتر، اندازه‌گیری و تسویه (Money)

| ماژول | لایه | وابسته به (registry) | مصرف‌کنندگان در ماژول‌ها | export کلیدی |
|---|:-:|---|---|---|
| `ledger` | 3 | — | `durable-tool-gateway`، `metered-tool-gateway`، `metering`، `settlement`، `settlement-migrate`، `settlement-pending`، `settlement-pending-migrate`، `settlement-runtime`، `tool-policy` | `createLedger`، `createMemoryStore`، `createPgAccountStore`، `applyCommand`، `LEDGER_DEFAULT_SCHEMA` (58 export) |
| `metering` | 4 | `ai-gateway`، `ledger` | `metered-tool-gateway`، `settlement`، `tool-policy` | `createMeteredGateway`، `resolveMeteringConfig`، `estimateReservation`، `inputTokenBound`، `SETTLE_ATTEMPTS` (30 export) |
| `metered-tool-gateway` | 4 | `metering`، `ai-gateway`، `ledger` | `durable-tool-gateway` | `createMeteredToolGateway`، `MAX_RECEIPTS` (9 export) |
| `durable-tool-gateway` | 5 | `metered-tool-gateway`، `settlement`، `ai-gateway`، `ledger` | — | `createDurableToolGateway` (1 export) |
| `settlement` | 4 | `ledger`، `metering` | `durable-tool-gateway`، `settlement-backlog`، `settlement-backlog-watch`، `settlement-bootstrap`، `settlement-migrate`، `settlement-pending`، `settlement-pending-migrate`، `settlement-runtime` | `createDurableMeteredGateway`، `createDurableLedger`، `createSettlementSweeper`، `createSweepLoop`، `SETTLEMENT_LIMITS` (61 export) |
| `settlement-runtime` | 5 | `settlement`، `ledger` | `settlement-bootstrap`، `settlement-host`، `tool-policy-bootstrap`، `tool-policy-runtime` | `createSettlementRuntime`، `createPgSettlementRuntime`، `createNodeTimer`، `createSystemClock`، `SETTLEMENT_RUNTIME_LIMITS` (23 export) |
| `settlement-host` | 6 | `settlement-runtime` | `settlement-bootstrap`، `tool-policy-bootstrap`، `tool-policy-host` | `createSettlementHost`، `acquireSettlementHost`، `getSettlementHost`، `probeSettlementHost`، `SETTLEMENT_HOST_STORE_KEY` (34 export) |
| `settlement-bootstrap` | 7 | `settlement-host`، `settlement-runtime`، `settlement`، `settlement-pending`، `settlement-backlog-watch` | — | `startSettlementBootstrap`، `parseBootstrapEnv`، `probeHttpResponse`، `SETTLEMENT_BOOTSTRAP_ENV` (12 export) |
| `settlement-migrate` | 5 | `settlement`، `ledger` | — | `runSettlementMigrate`، `parseMigrateArgs`، `SETTLEMENT_MIGRATE_USAGE` (16 export) |
| `settlement-backlog` | 5 | `settlement` | `settlement-backlog-watch` | `createDeadLetterBacklogMonitor`، `SETTLEMENT_BACKLOG_LIMITS` (15 export) |
| `settlement-backlog-watch` | 6 | `settlement`، `settlement-backlog` | `settlement-bootstrap`، `settlement-pending-migrate` | `createBacklogWatch`، `projectBacklogForProbe`، `parseBacklogWatchEnv`، `SETTLEMENT_BACKLOG_WATCH_ENV` (21 export) |
| `settlement-pending` | 5 | `ledger`، `settlement` | `settlement-bootstrap`، `settlement-pending-migrate` | `createPendingDeadIndex`، `PENDING_LIST_LIMIT_MAX` (6 export) |
| `settlement-pending-migrate` | 7 | `settlement-backlog-watch`، `settlement`، `settlement-pending`، `ledger` | — | `runPendingMigrate`، `parsePendingMigrateArgs`، `PENDING_MIGRATE_USAGE` (18 export) |

#### F. حاکمیت سیاست ابزار (Tool Policy)

| ماژول | لایه | وابسته به (registry) | مصرف‌کنندگان در ماژول‌ها | export کلیدی |
|---|:-:|---|---|---|
| `tool-policy` | 5 | `ledger`، `tool-call-deadline`، `calc-answer-cards`، `metering`، `tool-loop`، `tool-runner` | `tool-policy-admin`، `tool-policy-binding`، `tool-policy-preflight`، `tool-policy-source` | `resolveToolPolicy`، `checkPolicyRelations`، `timingFromGrace`، `projectToolPolicy`، `DEFAULT_TOOL_POLICY` (18 export) |
| `tool-policy-admin` | 5 | `tool-policy` | `tool-policy-preflight`، `tool-policy-runtime`، `tool-policy-source`، `tool-policy-store-pg` | `createToolPolicyAdmin`، `createMemoryPolicyStore`، `parsePolicyRecord`، `ADMIN_LIMITS` (19 export) |
| `tool-policy-store-pg` | 6 | `tool-policy-admin` | `tool-policy-migrate`، `tool-policy-runtime` | `createPgPolicyVersionStore`، `STORE_LIMITS` (12 export) |
| `tool-policy-source` | 6 | `tool-policy-admin`، `tool-policy` | `tool-policy-refresher`، `tool-policy-runtime` | `createPolicySource`، `SOURCE_LIMITS` (14 export) |
| `tool-policy-refresher` | 6 | `tool-policy-source` | `tool-policy-runtime` | `createPolicyRefresher`، `REFRESHER_LIMITS` (15 export) |
| `tool-policy-runtime` | 7 | `tool-policy-admin`، `tool-policy-refresher`، `tool-policy-source`، `tool-policy-store-pg`، `settlement-runtime` | `tool-policy-bootstrap`، `tool-policy-host` | `createPgToolPolicyRuntime`، `createToolPolicyRuntime`، `createMonotonicClock` (18 export) |
| `tool-policy-binding` | 7 | `tool-policy` | `tool-policy-preflight` | `createPolicyBinding` (12 export) |
| `tool-policy-preflight` | 8 | `tool-policy-admin`، `tool-policy`، `tool-policy-binding` | — | `preflightToolPolicy`، `createPreflightedAdmin` (12 export) |
| `tool-policy-host` | 8 | `settlement-host`، `tool-policy-runtime` | `tool-policy-bootstrap` | `createToolPolicyHost`، `acquireToolPolicyHost`، `getToolPolicyHost`، `probeToolPolicyHost`، `TOOL_POLICY_HOST_STORE_KEY` (31 export) |
| `tool-policy-bootstrap` | 9 | `settlement-host`، `settlement-runtime`، `tool-policy-host`، `tool-policy-runtime` | — | `startToolPolicyBootstrap`، `parseBootstrapEnv`، `probeHttpResponse`، `TOOL_POLICY_BOOTSTRAP_ENV` (12 export) |
| `tool-policy-migrate` | 7 | `tool-policy-store-pg` | — | `runToolPolicyMigrate`، `parseMigrateArgs`، `TOOL_POLICY_MIGRATE_USAGE` (17 export) |
| `tool-policy-grants` | 7 | — | — | `runToolPolicyGrants`، `parseGrantsArgs`، `planStatements`، `parseRuntimeRole`، `TOOL_POLICY_GRANTS_USAGE` (21 export) |

#### G. هویت و امنیت (Identity & Security)

| ماژول | لایه | وابسته به (registry) | مصرف‌کنندگان در ماژول‌ها | export کلیدی |
|---|:-:|---|---|---|
| `identity` | 3 | — | `identity-http`، `identity-store-pg` | `createIdentityService`، `identityError`، `resolveIdentityConfig`، `normalizePhone`، `IDENTITY_LIMITS` (35 export) |
| `identity-store-pg` | 4 | `identity` | `identity-migrate` | `createPgIdentityStore`، `STORE_LIMITS` (13 export) |
| `identity-migrate` | 5 | `identity-store-pg` | — | `runIdentityMigrate`، `parseMigrateArgs`، `IDENTITY_MIGRATE_USAGE` (17 export) |
| `identity-grants` | 5 | — | — | `runIdentityGrants`، `parseGrantsArgs`، `planStatements`، `parseRuntimeRole`، `IDENTITY_GRANTS_USAGE` (22 export) |
| `identity-http` | 5 | `identity` | — | `createIdentityHttp`، `resolveHttpConfig`، `HTTP_LIMITS` (17 export) |
| `identity-web` | 6 | — | — | `createIdentityWeb`، `BODY_LIMITS` (8 export) |
| `identity-root` | 7 | — | — | `createIdentityRoot`، `createUnavailableSms`، `unavailableResponse`، `UNAVAILABLE_BODY`، `ROOT_LIMITS` (5 export + 16 نوع) |
| `identity-env` | 6 | — | — | `resolveAuthEnv`، `ENV_NAMES`، `ENV_LIMITS`، `KNOWN_AUTH_ENV` (4 export + 4 نوع) |
| `identity-ratelimit` | 5 | — | — | `createRateLimiter`، `isValidSubject`، `createMemoryRateStore`، `createClientIpResolver`، `LIMITS` (23 export) |
| `rate-store-pg` | 4 | — | `rate-store-migrate`، `rate-store-purge-bootstrap` | `createPgRateStore`، `STORE_LIMITS` (14 export) |
| `rate-store-migrate` | 5 | `rate-store-pg` | — | `runRateStoreMigrate`، `parseMigrateArgs`، `RATE_STORE_MIGRATE_USAGE` (17 export) |
| `rate-store-grants` | 5 | — | — | `runRateStoreGrants`، `parseGrantsArgs`، `planStatements`، `parseRuntimeRole`، `RATE_STORE_GRANTS_USAGE` (22 export) |
| `rate-store-purge` | 5 | — | `rate-store-purge-bootstrap` | `createRatePurgeLoop`، `PURGE_LIMITS` (16 export) |
| `rate-store-purge-bootstrap` | 6 | `rate-store-pg`، `rate-store-purge` | — | `startRatePurgeBootstrap`، `getRatePurge`، `parseBootstrapEnv`، `RATE_PURGE_STORE_KEY`، `KNOWN_ENV` (20 export) |
| `rate-purge-probe` | 6 | — | — | `probeHttpResponse`، `probeRatePurge`، `installProbeSource`، `removeProbeSource`، `isProbeKind`، `RATE_PURGE_PROBE_KEY`، `FAILING_THRESHOLD`، `PROBE_KINDS` (8 export + 13 نوع؛ کهنگی از ADR-0107) |

### ۴.۴ یافته‌هایی دربارهٔ وابستگی‌ها (صادقانه)

- **پنج ماژول در registry وابستگیِ مجازِ بیشتری از آنچه واقعاً import می‌کنند اعلام کرده‌اند** (مجاز ≠ استفاده‌شده): `ai-gateway`، `identity`، `ledger` (هر سه `shared-types`)؛ `ai-orchestrator` (`calc-tools`، `doc-templates-core` که هنوز ساخته نشده، `ledger` — هزینه از طریق پورتِ `spendGate` می‌آید، نه import)؛ `settlement-host` (`ledger` و `settlement` فقط در آزمون‌ها). کاهشِ مجاز بی‌خطر است؛ کاهشِ registry نیازمندِ تأییدِ مالکِ معماری است (فایلِ مشترک).
- **هیچ چرخه‌ای نیست** و هیچ ماژولی به لایهٔ بالاتر وابسته نیست (بررسیِ خودکار).
- **پرمصرف‌ترین ماژول‌ها (fan-in):** `ai-gateway` ۹، `ledger` ۹، `settlement` ۸، `shared-types` ۶ — تغییرِ رابطِ عمومیِ این‌ها پرهزینه‌ترین تغییرِ ممکن است (قاعدهٔ ۶ `AGENTS.md`).
- **نقاطِ ورود (بدونِ مصرف‌کنندهٔ ماژولی):** `ai-orchestrator`، `calc-answer-service`، `durable-tool-gateway`، `ai-provider-http`، تمامِ CLIها (`*-migrate`، `*-grants`)، `settlement-bootstrap`/`tool-policy-bootstrap` (وصل به `src/instrumentation*.ts`) و پشتهٔ هویت (`identity-http`، `identity-web`، `identity-ratelimit`) — آخرین‌ها **هنوز به هیچ‌جا وصل نیستند** (بخش ۹).
- **registry دو بدهیِ مستندی دارد:** فیلدِ `status` برای ۴۵ از ۵۴ ماژولِ ساخته‌شده هنوز `"planned"` است (فقط ۹ «done»)، پس **`status` را برای تشخیصِ «ساخته شده؟» باور نکنید**؛ وجودِ پوشه + `README.md` + `index.ts` معیار است. ردیف‌های برنامه‌ریزی‌شده در بخش ۹ فهرست شده‌اند.

## ۵. زمان‌اجرا: چه چیزی واقعاً به برنامه وصل است

```text
src/instrumentation.ts ─┬─> instrumentation-node.ts   ─> settlement-bootstrap  (SETTLEMENT_HOST=… ؛ پیش‌فرض خاموش)
                        ├─> instrumentation-policy.ts ─> tool-policy-bootstrap (TOOL_POLICY_HOST=… ؛ پیش‌فرض خاموش؛ POLICY_DATABASE_URL اختیاری)
                        └─> instrumentation-rate-purge.ts ─> rate-store-purge-bootstrap (RATE_PURGE_LOOP=… ؛ پیش‌فرض خاموش؛ زمان‌سنجِ settlement-runtime، سیگنالِ settlement-host، اجارهٔ openSharedDatabase)
src/app/api/health/route.ts                      ← فقط `select 1` روی پایگاه (سلامتِ پایه)
src/app/api/health/{live,ready,startup}        ← settlement-host/-bootstrap     (سلامتِ رفتگرِ تسویه)
src/app/api/health/policy/{live,ready,startup} ← tool-policy-host/-bootstrap    (سلامتِ سیاستِ ابزار)
src/app/api/health/rate-purge/{live,startup,ready} ← rate-purge-probe  (سلامتِ حلقهٔ نگهداشتِ نرخ؛ منبعِ پروب را instrumentation-rate-purge-probe.ts پس از بوتِ حلقه نصب می‌کند؛ پلتفرم هنوز به آن نبسته شده)
src/app/api/auth/{otp,verify,session,logout,logout-everywhere}/route.ts ← src/server/auth.ts ← src/server/auth-root.ts ← identity, identity-env, identity-http, identity-root, identity-store-pg, identity-web  (ADR-0112؛ تنبل، شکست‌بسته؛ پیامکِ ناموجود ⇒ هنوز ورودی نیست؛ بی‌محدودکنندهٔ نرخ)
src/db/                                         ← استخرِ مشترکِ pg + installPoolErrorGuard + pool-lease
```

**صفحه‌های رابط (`src/app/`)** — همه «میزِ کارِ» مرورگری یا سروریِ بدونِ حالت‌اند، نه محصولِ نهایی:

| مسیر | مصرف می‌کند | یادداشت |
|---|---|---|
| `/` | registry | داشبوردِ گام‌ها/ماژول‌ها؛ پیشرفت را از `status`ِ registry می‌سازد، پس به‌خاطرِ بدهیِ `status` (بخش ۴.۴) **کمتر از واقع** نشان می‌دهد |
| `/text` | `persian-text` | نرمال‌سازی |
| `/jalali` | `jalali-date`، `persian-text`، `shared-types` | تبدیل/مواعد |
| `/court-fee`، `/late-payment`، `/inheritance` | `legal-calc` (+ `jalali-date`) | **همه `pending-legal-review`؛ در رابط نمایش داده می‌شود** |
| `/kb-schema` | `legal-kb-schema` | اعتبارسنجیِ شمای دانش |
| `/citations`، `/citations/claims`، `/citations/answer` | `citation-verifier`، `legal-kb-schema`، `legal-kb-store` (فقط خواندنِ «پایگاهِ ذخیره‌شده») | پردازش فقط در مرورگر؛ `/answer` پاسخِ `ai-orchestrator` را **مستقل** بازرسی می‌کند بی‌آنکه آن را import کند |

**وصل نیست (و آزمون‌های «وصل‌نشدن» آن را قفل کرده‌اند — برای وصل‌کردن `Test-Change-Approved` لازم است):** `identity-ratelimit`، `identity-migrate`، `identity-grants`، `rate-store-pg`، `rate-store-migrate`، `rate-store-grants`، `rate-store-purge` (مستقیم؛ فقط از راهِ ماژولِ بوتِ حلقه، آن هم پیش‌فرض خاموش)، `ledger`، `metering`، `ai-orchestrator`، `ai-provider-http`، `calc-answer-service`، `durable-tool-gateway`، `retrieval`. جدولِ `src/db/schema.ts` **خالی** است: هر ماژولِ دارای ذخیره، **شِما و مهاجرتِ SQLِ خودش** را دارد (ADR-0004: SQLِ دست‌نویس با دفتر و checksum، نه `drizzle-kit push`).

## ۶. الگوهای معماریِ مشترک و نگهبان‌ها

**الگوها (که در بیشترِ ADRها تکرار می‌شوند):**
1. **شش‌ضلعی (پورت/آداپتور):** هسته بی‌I/O؛ پایگاه، ساعت، تایمر، `fetch`، `crypto` تزریقی (ADR-0014، -0016، -0092).
2. **شکست‌بسته و بی‌پیش‌فرضِ پنهان:** آستانه/مهلت/سقف الزامی؛ env پیش‌فرض «خاموش»؛ نامعتبر ⇒ خطا، نه بازگشت به مسیرِ دیگر (ADR-0033، -0083، -0092).
3. **ناورداها در خودِ پایگاه (دفاع در عمق):** trigger برای فقط‌افزودنی/ضد-TRUNCATE/ماشینِ حالت؛ CAS با `UPDATE … WHERE version = …`؛ نقضِ trigger **می‌پرتابد** (ADR-0022، -0046، -0093، -0099).
4. **مهاجرتِ SQLِ دفتردار + CLIِ استقرارِ جدا:** برنامه با نقشِ کم‌امتیاز اجرا می‌شود؛ مهاجرت با نقشِ جدا و فقط با `--create-schema` صریح شِما می‌سازد؛ `status` هرگز نمی‌نویسد (ADR-0034، -0080، -0094).
5. **کپیِ سازگارشده، نه کدِ مشترک** میانِ CLIهای مهاجرت/حقوق (چهار کپیِ مهاجرت): آگاهانه برای جلوگیری از کوپلینگِ ماژول‌های پرریسک؛ بهای آن **رانشِ بی‌صدای کپی‌هاست** (بدهیِ ثبت‌شده، بخش ۹).
6. **زنجیرهٔ چرخهٔ عمر:** `runtime` (ریشهٔ ترکیب) ← `host` (singleton، خاموشیِ مرتب، سه پروبِ live/ready/startup) ← `bootstrap` (env، بوتِ بی‌مسدودی، صاحبِ خروجِ فرایند).
7. **گام‌به‌گامِ افزایشی:** ماژول/برشِ تازه کنارِ قرارداد می‌نشیند و قرارداد را نمی‌شکافد (ADR-0055، -0062، -0063).

**نگهبان‌های خودکار در `tooling/` (هر کدام ریشه‌اش یک شکستِ واقعی است):**

| نگهبان | چه را می‌گیرد | ADR |
|---|---|---|
| `boundaries.ts/.test.ts` | import عمیق، وابستگیِ اعلام‌نشده/رو‌به‌بالا، چرخه، I/O در ماژولِ خالص، نبودِ README | 0001 |
| `ci-tests.ts` + `gate-floor.ts` | «سبزِ بی‌اجرا»: هر ردشده/کاهشِ کف ⇒ قرمز؛ کف از تاریخچهٔ گیت | 0006، 0010، 0012 |
| `git-discipline.ts` + `git-hooks/` | قالبِ کامیت، G1–G15، `Risk-Tag`، `Test-Change-Approved`، تگِ تغییرناپذیر | 0008 |
| `high-risk-registry-sync.test.ts` | هر ماژولِ `humanReview` در `docs/high-risk-areas.md` و `HIGH_RISK_MODULES` | 0027 |
| `docs-path-refs.test.ts` | مسیر/`npm run`ِ ناموجود در مستنداتِ زنده | 0038 |
| `artifact-integrity*.ts` | فایلِ مستندِ خالی/خراب/بریده؛ شکافِ شماره‌گذاریِ `docs/{tasks,handoffs,adr}` | 0079 |
| `client-bundle.ts` | نشتِ پایگاه/`node:*`/ماژولِ ناخالص به بستهٔ مرورگر (گرافِ گذرا) | 0091 |
| `*-source.test.ts`، `*-parity*.test.ts` | «وصل‌نشدن»، نبودِ نام‌های ممنوع، همارزیِ کپی‌ها با اصل، همارزیِ CLI با آداپتور | هر برشِ مربوطه |
| `*.pg.test.ts` | رفتار روی PostgreSQL واقعی (شِمای یک‌بارمصرف)؛ بودجهٔ اتصال | 0006، 0024، 0052 |
| `tooling/mutation/*.py` | جهش‌آزماییِ **دستی**/ناپایدار (ابزارِ پایدار نیست) | — |

## ۷. نقشهٔ مستندات و محل‌ها

| مسیر | چیست | ویرایش |
|---|---|---|
| `AGENTS.md` | قواعد، فرمان‌ها، انضباطِ گیت G1–G15 | زنده؛ با آزمونِ مسیر/`npm run` قفل است |
| `docs/adr/NNNN-*.md` | تصمیم‌های معماری (۱۰۳ تا) | **تاریخچه**؛ ویرایش‌ناپذیر؛ تازه = شمارهٔ بعدی (۰۱۰۴) |
| `docs/handoffs/NNNN-*.md` | یادداشتِ تحویلِ هر برش: چه ساخته شد، یافته‌ها، «تأیید لازم»، «گام بعد» | تاریخچه؛ **آخرین = ۰۱۰۱** (نگهبانِ تطبیقِ این فایل؛ ۰۱۰۰ فقط‌مستند)؛ آخرین برشِ محصولی = ۰۰۹۹ |
| `docs/tasks/NNNN-*.md` | تعریفِ کار (هدف، پوشه‌های مجاز، ممنوع، معیارِ پذیرش) | تاریخچه؛ `_TEMPLATE.md` قالب |
| `docs/runbooks/` | ترتیبِ استقرار: `tool-policy-roles`، `identity-migrate`، `identity-grants`، `rate-store-migrate`، `rate-store-grants` | زنده |
| `docs/known-pitfalls.md` | دام‌های شناخته‌شده | زنده |
| `docs/high-risk-areas.md` | نواحیِ پرریسک و بازبین؛ با registry همگام (ADR-0027) | زنده |
| `docs/glossary.md` | واژه‌نامه | زنده |
| `src/modules/<name>/README.md` | رابطِ عمومی، ناورداها، «محدودیت‌ها» | زنده؛ هر ماژول باید داشته باشد |

**قاعدهٔ شماره‌ها:** task، handoff و ADR هر کدام سریِ جدا و بی‌شکاف‌اند (آزمونِ `artifact-integrity` می‌سنجد). برشِ جدید معمولاً سه چیز می‌افزاید: task، ADR، handoff، به‌علاوهٔ کد/آزمون.


## ۸. خلاصهٔ ADRها (یک خط برای هر تصمیم؛ ۱۱۲ مورد)

> «پیشنهادی» در وضعیتِ ADR یعنی **تأییدِ انسانیِ مالک هنوز ثبت نشده**؛ کد ساخته و آزموده شده است. فقط ADR-0007 تا -0013 (۷ مورد) «پذیرفته‌شده»اند؛ ADR-0001، -0002، -0003، -0006 خطِ وضعیت ندارند؛ بقیه (۹۰) «پیشنهادی». برای متنِ کامل: `docs/adr/NNNN-*.md`.

### گروه ۱ — زیرساخت، دروازه، انضباط و مستندات (۰۰۰۱–۰۰۱۲، ۰۰۲۴، ۰۰۲۷، ۰۰۳۷–۰۰۴۱، ۰۰۵۲، ۰۰۶۸، ۰۰۷۹، ۰۰۹۱، ۰۱۰۱، ۰۱۰۲)

| ADR | تصمیمِ اصلی |
|---|---|
| 0001 | ماژولارِ لایه‌ای؛ وابستگی فقط رو به پایین و فقط طبقِ `registry.ts`؛ فقط از `index.ts`؛ ماژولِ خالص بی‌I/O؛ مرزها در هر اجرای آزمون بررسی می‌شوند. |
| 0002 | تنها وابستگی‌های افزوده: `vitest` (آزمون) و فونتِ وزیرمتن (`fontsource`)، با دلیل و بررسیِ مجوز. |
| 0006 | CIِ خودکار و «دروازهٔ صفر-رد»: آزمون‌های پایگاه روی PostgreSQLِ واقعی اجرا می‌شوند و هیچ آزمونی رد (skip) نمی‌شود. |
| 0007 | مهلت‌های Vitest و پیامِ شکستِ تشخیص‌پذیر در CI. |
| 0008 | انضباطِ گیت G1–G15 با هوک‌های `commit-msg`/`pre-commit`/`pre-push` و گامِ CI؛ دورزدن (`--no-verify`) تخلف است. |
| 0010 | «پایگاهِ محلی نیست» ≠ «آزمون شکست خورد» (کدِ خروجِ ۳)؛ در CI نبودِ پایگاه هم مسدودکننده است؛ گامِ `check-range` در CI؛ کف ۷۳۵. |
| 0012 | کفِ دروازه عددِ دستی نیست؛ از تاریخچهٔ گیت خوانده می‌شود و فقط با `Gate-Floor-Lowered:` کاهش می‌یابد. |
| 0024 | ریشهٔ `STORE_FAILURE`های تصادفی = بودجهٔ اتصالِ آزمون‌ها: استخرِ آزمون اتصالِ بیکار را زود پس می‌دهد، سهمِ هر فرایند سنجیدنی است. |
| 0027 | فهرستِ ماژول‌های پرریسکِ ماشین‌خوان (`HIGH_RISK_MODULES`) با registry و `docs/high-risk-areas.md` همگام و آزموده می‌شود. |
| 0037 | قفلِ مشترکِ ساختِ شِما (`schema:ensure:<شِما>`) بینِ ماژول‌ها با آزمونِ PGِ بین‌ماژولی و آزمونِ ایستا یکی می‌ماند. |
| 0038 | نگهبانِ راستیِ مستنداتِ زنده (مسیر فایل، `npm run`)؛ اسکریپتِ منسوخِ smoke حذف شد. |
| 0040 | رفعِ ناپایداریِ دروازه: انتظارِ قفلِ «کانونی» در آزمونِ schema-ensure، نه «اولین انتظار». |
| 0041 | ناپایداریِ دودیِ زمانِ واقعی با مقیاسِ زمان رفع شد (نه ضعیف‌کردنِ ادعا) + پیامِ شکستِ تشخیصی. |
| 0052 | آزمون‌های PGِ گرم: انتظارِ مشورتیِ دامنه‌دار و کنترلِ منفیِ `regclass` بدونِ وابستگی به گرمی (با `Test-Change-Approved`). |
| 0068 | فایل‌های bundle/patchِ کامیت‌شده در ریشه بدونِ بازنویسیِ تاریخچه پاک شدند. |
| 0079 | نگهبانِ یکپارچگیِ مصنوعات: مستندِ خالی/بریده/خراب و شکافِ شماره‌گذاریِ `docs/{tasks,handoffs,adr}`. |
| 0091 | نگهبانِ بستهٔ مرورگر: گرافِ importِ گذرا از هر فایلِ `"use client"`؛ فهرستِ سفید فقط با ADR بزرگ می‌شود. |
| 0101 | همین سند: `ARCHITECTURE.md` فهرستِ راهنماست نه منبعِ حقیقت؛ ترتیبِ اعتبار `registry.ts` ← `index.ts` ← README ← ADR ← handoff ← این فایل؛ بی‌کد، بی‌تغییرِ آزمون/registry. |
| 0102 | نگهبانِ تطبیقِ `ARCHITECTURE.md` (`tooling/architecture-map*.ts`): درخت/جدول/نمودارها/جدولِ ADR/شمارنده‌ها/کف/fan-in/«وصل نیست» با registry و importهای واقعی؛ ردیفِ تجزیه‌نشدنی خودش یافته است؛ یالِ نقطه‌چین = ساختاری و نباید import باشد؛ فقط افزودنِ آزمون. |

### گروه ۲ — پایگاهِ دانشِ قانون، بازیابی و راستی‌آزمایی (۰۰۰۳–۰۰۰۵، ۰۰۰۹، ۰۰۱۱، ۰۰۱۳، ۰۰۳۶، ۰۰۸۶–۰۰۹۰)

| ADR | تصمیمِ اصلی |
|---|---|
| 0003 | `legal-kb-schema`: تاریخ‌ها فقط ISO میلادیِ رشته‌ای؛ اعتبارسنجیِ دست‌نویس (نه zod) با پیامِ فارسی و مسیرِ دقیق. |
| 0004 | `legal-kb-store`: SQLِ دست‌نویس با دفترِ مهاجرت و checksum، نه `drizzle-kit push`؛ شِمای جدا (`legal_kb`) با نامِ فهرست‌سفید. |
| 0005 | مسیرِ اعتماد/ممیزی در شِمای جدا (`<schema>_audit`)، مهاجرتِ ۰۰۰۲ افزودنی، ممیزی فقط‌افزودنی با trigger. |
| 0009 | جست‌وجوی کلمه‌ایِ زمان‌دار روی نمایهٔ مشتق با دفترِ مهاجرتِ مستقل (`<schema>_search`). |
| 0011 | `citation-verifier` (خالص): ارجاع/نقل‌قولِ نامعتبر حذف یا علامت می‌خورد؛ هرگز خروجی نمی‌شود. |
| 0013 | `retrieval`: پرسشِ طبیعی ← جست‌وجو با آرام‌سازیِ کنترل‌شده روی پورتِ جست‌وجو، فیلترِ تاریخِ اعتبار. |
| 0036 | رفعِ مسابقهٔ `CREATE SCHEMA` در `legal-kb-store` با `ensureSchema` و همان کلیدِ قفل. |
| 0086 | میزِ `/citations`: پردازش فقط در مرورگر، فقط `accepted` سبز/زرد است، «بی‌ارجاع» ≠ «همه معتبر». |
| 0087 | منبعِ «پایگاهِ ذخیره‌شده» با حالت‌های بسته `ready/empty/not-migrated/too-large/unavailable`؛ هرگز نوشتن/مهاجرت. |
| 0088 | کارایی: `prepareCorpus` (کشِ راهنما فقط با برابریِ دقیق)، `useDeferredValue`، نتیجهٔ کهنه علامت‌دار. |
| 0089 | `/citations/claims`: کلیدِ ناشناخته رد می‌شود؛ فهرستِ تهی ≠ «همه معتبرند»؛ «پذیرفته» بی‌نقل‌قول علامت می‌خورد. |
| 0090 | `/citations/answer`: بازرسیِ مستقلِ پاسخِ ارکستراتور در سه لایه؛ `fail > drifted > pass`؛ ماژولِ ارکستراتور در مرورگر import نمی‌شود. |

### گروه ۳ — موتورِ هوش مصنوعی (۰۰۱۴–۰۰۱۷، ۰۰۵۳–۰۰۶۱، ۰۰۶۶)

| ADR | تصمیمِ اصلی |
|---|---|
| 0014 | `ai-gateway`: هستهٔ بی‌I/O با پورتِ ارائه‌دهنده، `Result`ِ مخصوصِ ماژول، بی‌پیش‌فرضِ پنهان. |
| 0015 | لایهٔ بی‌حالتِ retry/fallback روی هسته (نه تغییرِ هسته)؛ backoff، jitter، `retryAfterMs`. |
| 0016 | `ai-orchestrator`: شش‌ضلعی؛ پرامپت داده است نه دستور؛ بی‌پیش‌فرضِ پنهان در پول و ایمنی. |
| 0017 | ترمیمِ کنترل‌شده: صریح (opt-in)، حداکثر یک تلاش با دروازهٔ هزینه، بازخورد فقط متنِ ثابتِ سامانه. |
| 0053 | `calc-tools`: یک شمای واحد برای توصیفِ مدل و اعتبارسنج، سخت‌گیریِ بی‌حدس، اجرای بی‌پرتاب. |
| 0054 | رمزگذارِ «ابزار روی سیم» (OpenAI/Anthropic) خالص و بی‌اجرا؛ `ai-gateway` به `calc-tools` وابسته نمی‌شود. |
| 0055 | «گامِ ابزار» کنارِ قرارداد افزوده شد (نه شکافتنِ آن)؛ پورتِ ارائه‌دهنده بدنهٔ خام برمی‌گرداند. |
| 0056 | `tool-loop`: ماشینِ حالتِ تغییرناپذیرِ خالص؛ سیاستِ ایست جدا از اجرا. |
| 0057 | `ai-provider-http`: ماژولِ امنیتیِ جدا؛ `fetch` تزریقی، کلید بی‌نشت، `redirect:error`. |
| 0058 | `tool-runner`: فقط I/O؛ `tool-loop` خالص می‌ماند؛ هزینه در لغو گم نمی‌شود. |
| 0059 | `calc-tool-executor`: فقط پلِ نگاشت `calc-tools` ↔ `tool-runner`؛ هیچ‌کدام دیگری را نمی‌شناسد. |
| 0060 | `calc-answer-cards`: کارتِ پاسخ از رویدادِ بی‌واسطهٔ `legal-calc`، بدونِ دست‌بردن در `RunReport`. |
| 0061 | `calc-answer-service`: ریشهٔ ترکیبِ بی‌I/O با تزریقِ همهٔ پورت‌ها (بی `process.env`/`fetch`/ساعت). |
| 0066 | `tool-call-deadline`: سقفِ سختِ `maxCallMs`؛ «گامِ زامبی» با ساخت رفع شد نه با پیکربندی. |

### گروه ۴ — پول: دفتر، اندازه‌گیری، تسویه (۰۰۱۸–۰۰۲۳، ۰۰۲۵، ۰۰۲۶، ۰۰۲۸–۰۰۳۵، ۰۰۳۹، ۰۰۴۲–۰۰۵۱، ۰۰۶۲–۰۰۶۵)

| ADR | تصمیمِ اصلی |
|---|---|
| 0018 | `ledger`: حساب = مرزِ سازگاری و مستأجر؛ مبلغ عددِ صحیحِ ایمن؛ یکتایی با شناسهٔ عملیات. |
| 0019 | `ledger` روی PG: شِمای جدا، قفلِ مشورتیِ هر حساب، commitِ اتمی فقط‌افزودنی. |
| 0020 | `metering`: لایهٔ ۴ روی `ai-gateway`+`ledger`؛ یک رزرو برای هر تماس؛ رزروِ بدترین حالت. |
| 0021 | `settlement`: دکوراتور روی `Ledger`؛ ثبتِ قصد پیش از اجرا (write-ahead)، شکست‌بسته؛ `resolveClose` اتمی. |
| 0022 | outbox ماندگار روی PG: شِما و دفترِ مهاجرتِ جدا، ناورداها در خودِ پایگاه، قفلِ ردیف. |
| 0023 | حلقهٔ رفتگر: تایمرِ تزریقی، تک‌پرواز، `intervalMs ≤ maxBackoffMs ≤ ⌊graceMs/2⌋`. |
| 0025 | تأییدِ ماندگارِ «مرده‌ها» (dead-letter): تحویلِ دست‌کم‌یک‌بار، اولین برنده، جدولِ جدا. |
| 0026 | زنگِ ماندگارِ مرده‌ها در حلقهٔ رفتگر؛ `deliver` await می‌شود اما هرگز بی‌مهلت. |
| 0028 | `recordFailure` تکرارپذیر با `expectedAttempts` (compare-and-set). |
| 0029 | اجارهٔ رکوردها برای رفتگر = تأخیرِ اتمیِ سررسید (`claimDue`)، نه ستونِ lease؛ اجاره قفلِ درستی نیست. |
| 0030 | سلامتِ رفتگر سه‌سطحی (`ok/degraded/down`)؛ `down` ⇒ ۵۰۳؛ ورودیِ خراب ⇒ شکست‌بسته. |
| 0031 | `settlement-runtime`: ریشهٔ ترکیب؛ `db` تزریقی؛ `start` شکست‌بسته و هرگز مهاجرت نمی‌کند. |
| 0032 | `settlement-host`: singleton، خاموشیِ مرتب، سه پروبِ live/ready/startup جدا. |
| 0033 | `settlement-bootstrap`: env پیش‌فرض خاموش، بوتِ بی‌مسدودی، صاحبِ خروجِ فرایند. |
| 0034 | CLIِ رسمیِ `settlement:migrate`: `status/up`، کدهای خروجِ بسته، بازتلاشِ کران‌دارِ مسابقهٔ هم‌زمانی. |
| 0035 | رفعِ مسابقهٔ `CREATE SCHEMA` در `ledger`/`settlement` با `ensureSchema` و قفلِ مشورتی. |
| 0039 | `settlement-backlog`: پایشِ فقط‌خواندنیِ مرده‌ها؛ شمار تا سقفِ دقیق؛ آستانه‌ها الزامی. |
| 0042 | `settlement-backlog-watch`: پایشِ زنده برای پروب‌ها با پیش‌فرض‌های امنِ قابل‌تغییر؛ شکستِ گذرا شدتِ شناخته‌شده را پایین نمی‌آورد. |
| 0043 | سیم‌کشیِ پایش به bootstrap با کلیدِ صریحِ پیش‌فرض‌خاموش؛ کلیدِ اختیاریِ `backlog` در بدنهٔ پروب. |
| 0044 | ابزارِ قابل‌تکرارِ اندازه‌گیریِ هزینهٔ خواندنِ پایش (`backlog:cost`) روی بدترین حالت؛ حکم با کدِ بسته. |
| 0045 | `statement_timeout` سمتِ پایگاه (`SET LOCAL`) برای خواندن‌های outbox و پایش. |
| 0046 | `settlement-pending`: نمایهٔ مشتقِ «مرده‌های در انتظارِ تأیید» با TRIGGER در تراکنشِ نویسنده؛ backfill زیرِ قفل. |
| 0047 | CLIِ نصبِ نمایه (`settlement:pending`): check ← apply ← verify؛ بازتلاش فقط برای بن‌بست. |
| 0048 | `down()` رسمی = حذفِ کاملِ نصب، بی‌`CASCADE`، با `IF EXISTS`. |
| 0049 | دستورِ `down` در CLI فقط با `--yes`. |
| 0050 | بررسیِ وجودِ رابطه بی‌کشِ کاتالوگِ کهنه (`relationExists`). |
| 0051 | `SETTLEMENT_BACKLOG_SOURCE=outbox\|pending`؛ شکست‌بسته؛ بوت نمایه را نه نصب می‌کند نه می‌سنجد. |
| 0062 | `metered-tool-gateway`: خودش `ToolGateway` است؛ `metering` و `calc-answer-service` بی‌تغییر. |
| 0063 | `durable-tool-gateway`: فقط ترکیبِ `metered-tool-gateway` با outbox ماندگارِ `settlement`. |
| 0064 | آزمونِ PG برای `durable-tool-gateway` (فقط آزمون، در `tooling/`). |
| 0065 | آزمونِ سرتاسریِ حلقه‌دار با `settlement-runtime` + یافتهٔ «گامِ زامبی» (که ADR-0066 رفعش کرد). |

### گروه ۵ — حاکمیتِ سیاستِ ابزار (۰۰۶۷، ۰۰۶۹–۰۰۷۸، ۰۰۸۰–۰۰۸۵)

| ADR | تصمیمِ اصلی |
|---|---|
| 0067 | `tool-policy`: آستانه‌های دروازهٔ ابزار با «رابطه‌های ساختاری» (مقدار + رابطه، خالص). |
| 0069 | `tool-policy-admin`: مدیریتِ نسخه‌دار روی پورتِ ذخیره (CAS)، خالص. |
| 0070 | `tool-policy-store-pg`: آداپتورِ PG در لایهٔ جدا (مدیر خالص می‌ماند). |
| 0071 | `tool-policy-source`: منبعِ تازه‌شونده (snapshot/stale)؛ ساختِ شِما دستی می‌ماند (چهارمین `ensureSchema` نیامد). |
| 0072 | `tool-policy-refresher`: حلقهٔ تازه‌سازی با زمان‌سنجِ تزریقی. |
| 0073 | `tool-policy-runtime`: ریشهٔ I/O در دو لایه (`createToolPolicyRuntime`/`createPg…`). |
| 0074 | `status()` زیرِ سقفِ مهلتِ سمتِ پایگاه. |
| 0075 | `tool-policy-host`: ماژولِ جدا (`settlement-host` دست‌نخورده)؛ `ready` فقط با ریشهٔ آماده؛ `STALE`/`REFRESHER_HALTED` ⇒ افتادن. |
| 0076 | `tool-policy-bootstrap`: `TOOL_POLICY_HOST` پیش‌فرض خاموش؛ بوتِ شکست‌بسته. |
| 0077 | `tool-policy-binding`: پین‌کردنِ سیاستِ معتبر به‌ازای هر درخواست (عمومی `createPolicyBinding<T>`). |
| 0078 | پیش‌بازرسیِ انتشار = **همان مسیرِ اجرا**، نه کپیِ قواعد. |
| 0080 | `policy:migrate`: نقشِ مهاجرتِ جدا؛ `--create-schema` فقط صریح. |
| 0081 | `policy:grants`: قراردادِ ایستا، کمترین امتیاز (`SELECT/INSERT` نسخه‌ها، فقط `SELECT` دفتر)؛ `plan/verify/apply`. |
| 0082 | راهنمای ترتیبِ استقرارِ نقش‌ها و اثباتِ میزبان با نقشِ LOGINِ بی‌امتیازِ واقعی. |
| 0083 | `POLICY_DATABASE_URL`: استخرِ اختصاصیِ میزبان؛ نامعتبر ⇒ شکست‌بسته، هرگز بازگشت به استخرِ مشترک. |
| 0084 | هر استخرِ `pg` شنوندهٔ `error` دارد؛ استخرِ مشترکِ `@/db` از `installPoolErrorGuard`. |
| 0085 | خطای کلاینتِ اجاره‌شدهٔ استخرِ اختصاصی هم گرفته می‌شود (`watchClients`). |

### گروه ۶ — هویت و امنیتِ ورودی (۰۰۹۲–۰۱۰۰، ۰۱۰۳–۰۱۱۲)

| ADR | تصمیمِ اصلی |
|---|---|
| 0092 | `identity`: ورودِ OTPِ یک‌بارمصرف ← نشستِ مات ← `authenticate`/`authorize`؛ **رد به‌طورِ پیش‌فرض و شکست‌بسته**؛ پورت‌های تزریقی؛ مجموعهٔ نقش/مجوز انتخابِ عامل است. |
| 0093 | `identity-store-pg`: CAS با `UPDATE … WHERE version`، ماشینِ حالت با trigger پایگاه، متنِ خطای pg هرگز بیرون نمی‌رود. |
| 0094 | `identity-migrate`: کپیِ سازگارشدهٔ `tool-policy-migrate` (نه کدِ مشترک)؛ شِما فقط از `IDENTITY_PG_SCHEMA`. |
| 0095 | `identity-grants`: `UPDATE` فقط ستونی، هرگز `DELETE/TRUNCATE/CREATE`؛ `verify` حقِ **مؤثر** را می‌سنجد؛ حقِ زیاد = خطا. |
| 0096 | `identity-http`: کوکیِ `__Host-sid` (`HttpOnly; Secure; SameSite=Lax`)، CSRF با رازِ جدا، `Origin` برابرِ دقیق، JSON-فقط. |
| 0097 | `identity-web`: `Request`→`Response`، سقفِ بایتِ واقعیِ جریان، فقط پورتِ ساختاریِ شش‌تابعی (بی‌import از ماژولِ دیگر). |
| 0098 | `identity-ratelimit`: GCRAِ شکست‌بسته؛ IPِ کلاینت فقط از پراکسیِ مورد‌اعتماد؛ guard پیش از خواندنِ بدنه. |
| 0099 | `rate-store-pg`: CASِ یک‌دستوریِ اتمیک روی PG برای چند نمونهٔ سرور؛ trigger ضد-TRUNCATE. |
| 0100 | `rate-store-migrate`: کپیِ سازگارشده نه کدِ مشترک؛ پیشوندِ رزروشدهٔ `RATE_PG_`؛ ساعتِ ابزار `NO_CLOCK` می‌پرتابد؛ سقفِ ۳۰ثانیه برای `status`. |
| 0103 | `rate-store-grants`: کپیِ سازگارشدهٔ `identity-grants`؛ `rate_state` = `SELECT/INSERT/DELETE` + `UPDATE (tat_ms, expires_at_ms)` فقط ستونی، **هرگز `TRUNCATE`** (حتی از PUBLIC؛ `verify` حقِ مؤثر را می‌سنجد)؛ `DELETE` فقط روی `rate_state` (`purgeExpired`)، نه دفتر. |
| 0104 | `rate-store-purge`: حلقهٔ نگهداشتِ `purgeExpired` (کپیِ سازگارشدهٔ الگوی `tool-policy-refresher`، نه کدِ مشترک)؛ دورِ چنددسته‌ای با **سقفِ دسته‌های پیاپی** (بارِ پایگاه کران‌دار؛ رسیدن به سقف با دستهٔ پُر ⇒ `saturated`)، شکست ⇒ پس‌رویِ نمایی با لرزشِ فقط‌کاهشی و کدِ بستهٔ شکست + SQLSTATE (`42501` = حقِ DELETE نیست)، مهلتِ پیشینیِ هر دسته، فقط عددِ `۰..batchLimit` موفقیت است؛ ردیفِ زنده هرگز؛ **به برنامه وصل نیست**؛ `Test-Change-Approved`: لنگرِ جهشِ شمارنده از `FACTS` ساخته می‌شود. |
| 0105 | `rate-store-purge-bootstrap`: بوتِ حلقهٔ نگهداشت با env شکست‌بسته و **پیش‌فرض خاموش** (`RATE_PURGE_LOOP=on` + سه عددِ الزامی بی‌پیش‌فرضِ حدسی)، اعتبارسنجیِ کاملِ **بی‌پایگاه** پیش از هر اتصال، singleton با ادعای همگام، شکستِ بوت ⇒ `release` و ظرفِ پاک، خاموشی فقط `release` (هرگز `close`/`exit`)؛ بی‌اتصال به `/api/health`/ready؛ `humanReview:false` عمداً (بازبینیِ مالک خواسته شده). |
| 0106 | `rate-purge-probe`: سه پروبِ جدای live/startup/ready روی `/api/health/rate-purge/*` از «منبعِ پروب» روی ظرف (بی‌import از بوت/حلقه؛ نگهبان‌های «وصل‌نشدن» و هیچ آزمونِ موجودی عوض نشد)؛ ورودیِ `unknown` با اعتبارسنجیِ سخت؛ **هر «نمی‌دانم» ⇒ ۵۰۳**؛ خاموشِ صریح ۲۰۰ با `state:"disabled"`؛ **تصمیمِ عامل: حلقهٔ ناسالم (≥۳ شکستِ پیاپی) فقط ready‌ِ همین مسیر را ۵۰۳ می‌کند، نه `/api/health` و نه live**؛ saturated هشدار؛ وصلِ پلتفرم تصمیمِ مالک |
| 0107 | `rate-purge-freshness`: «زنده ولی ساکت» دیدنی شد بی‌تغییرِ هیچ آزمونِ موجود — حلقه `clock` ی **اختیاری** می‌گیرد و فقط با آن `status()` سه مهر (`lastSuccessAtMs`، `dueAtMs` = «سررسیدِ پیشرفت»: آغازِ دستهٔ بعد یا پایانِ دستهٔ در جریان، `observedAtMs`) می‌گیرد؛ ساعت هرگز زمان‌بندی را تعیین نمی‌کند و ساعتِ بد ⇒ مهرِ `null`؛ گلو آن‌ها را کنارِ `loop` به‌صورتِ `timing` ی اختیاری به پروب می‌دهد (کلیدهای `LoopView`/`detail` قفل‌اند) و پروب «اکنون − سررسید > ۳۰ ثانیه» را برای حلقهٔ `running` **`LOOP_STALE`** می‌کند: **فقط ready ۵۰۳** پس از `LOOP_FAILING`؛ `timing` نامعتبر ⇒ `INVALID_SNAPSHOT`؛ مرزِ ۳۰ ثانیه و `unknown`=هشدار تصمیمِ عاملِ قابل‌بازبینی |
| 0108 | `rate-purge-failure-log`: شکستِ پیاپیِ دسته‌ها در لاگِ فرایند دیدنی شد بی‌تغییرِ هیچ آزمونِ موجود — حلقه `onEvent` ی **اختیاری** می‌گیرد (`batch` با کدِ بسته/SQLSTATE/شمارنده و `halted`؛ **پس از** کاملِ‌شدنِ زمان‌بندی، پس هر کاری از شنونده امن است؛ پرتاب/وعدهٔ ردشده بلعیده و رفتارِ حلقه برابرِ بی‌شنونده)؛ بوت (داخلِ `bootstrap.ts`، نه فایلِ تازه چون فهرستِ فایل‌های منبع قفل است) آن را **دبونس** می‌کند: `purge.loop.failing` در شکستِ پیاپیِ **۳·۲^k** (نه ۱ و ۲؛ لگاریتمی: ۱۰۰٬۰۰۰ شکست ⇒ ۱۶ خط)، `purge.loop.recovered` فقط پس از failing و یک‌بار، `purge.loop.halted` بی‌دبونس؛ ساعتِ بد فقط فاصله‌ها را `null` می‌کند؛ گلو دست‌نخورده؛ دبونسِ شمارشی (نه زمانی) و «ساکتِ زنده» هنوز فقط در پروب تصمیمِ عاملِ قابل‌بازبینی |
| 0109 | `rate-purge-stale-log`: «زنده ولی ساکت» در **لاگِ فرایند** هم دیدنی شد (پیش‌تر فقط `LOOP_STALE` ی پروب) بی‌تغییرِ هیچ آزمونِ موجود — بوت گزینهٔ **اختیاریِ** `staleWatchEveryMs` می‌گیرد (نبود ⇒ هیچ زمان‌سنجِ اضافه چون `pending()===1` ی آزمونِ موجود قفل است؛ نامعتبر ⇒ `INVALID_CONFIG` بی‌اتصال؛ env نه چون `KNOWN_ENV` قفل است) و هر آن‌قدر `loop.status()` را می‌خواند: حلقهٔ `running` با `observedAtMs − dueAtMs > ۳۰ثانیه` (ثابتِ کپی‌شده با آزمونِ برابری با پروب) ⇒ `purge.loop.stalled` در بررسیِ ساکتِ ۱،۲،۴،۸،… (لگاریتمی؛ نخستین فوراً)، `unstalled` فقط پس از stalled، `purge.watch.halted {SCHEDULE_FAILED|NO_TIMING}` شکست‌بسته و یک‌بار؛ مهرِ نامعتبر ≠ تازه ≠ ساکت؛ ناظر پیش از حلقه برداشته می‌شود و رفتارِ حلقه را عوض نمی‌کند؛ گلو فقط مقدارِ ۳۰٬۰۰۰ می‌دهد؛ ناظرِ درون‌فرایندی جایگزینِ پروبِ بیرونی نیست |
| 0110 | `identity-env`: بارِ شکست‌بستهٔ پیکربندیِ ورودِ هویت از env (برش ۱ از ۴ی `auth/*`) بی‌تغییرِ هیچ آزمونِ موجود — ماژولِ خالصِ بی‌import که `env` را آرگومان می‌گیرد (نه `process`) و هفت متغیرِ `AUTH_*` را می‌سنجد: بی‌پیش‌فرضِ حدسی برای راز/مبدأ/منبعِ IP، ردِ کلیدِ ناشناخته/خالی/غیررشته، **سخت‌گیریِ پیش‌فرض** (فقط `NODE_ENV=development|test` شل می‌کند)، بهداشتِ راز (ASCII بدونِ فاصله، تنوع، بدونِ الگو/دنباله/جانگهدار، رازِ CSRF جدا)، دقیقاً یکی از سرایند/تعدادِ پروکسی؛ خطا فقط نام+جملهٔ ثابت؛ خروجیِ فریز با رازهای پنهان از JSON/inspect؛ حدهای مشترک **کپی** و برابری‌شان با آزمونِ tooling قفل (وابستگی به ماژول‌های هویت آزمون‌های «هیچ‌کس به من وابسته نیست» را می‌شکست)؛ جانشینِ اعتبارسنج‌های پایین‌دست نیست؛ به `src/app` وصل نیست؛ حدهای رازِ تصادفی و پیشوندِ `AUTH_` تصمیمِ عاملِ قابل‌بازبینی |
| 0111 | `identity-root`: ریشهٔ ترکیبِ تنبل، تک‌پرواز و شکست‌بستهٔ هویت (برش ۲ از ۴ی `auth/*`) بی‌تغییرِ هیچ آزمونِ موجود — ماژولِ بی‌import با پورت‌های ساختاری و سازنده‌های تزریقی (آزمونِ سرتاسریِ tooling روی سازنده‌های واقعی، حافظه و PostgreSQL): env ← ذخیره ← سرویس ← هستهٔ HTTP ← آداپتورِ وب در نخستین نیاز؛ شکستِ مرحله‌دارِ بی‌نشت (ذخیره هرگز پیش از env سالم باز نمی‌شود)، حفظِ شکست فقط تا `failureTtlMs` با بازتلاشِ خودکار، مهلتِ ساخت با کنارگذاشتنِ ساختِ دیرکرده، پالایهٔ خطای env، دستگیره‌های ۵۰۳ ثابتِ بی‌کوکی، `sms` الزامی (`createUnavailableSms`)؛ به `src/app` وصل نیست؛ مقدارهای TTL/مهلت تصمیمِ عاملِ قابل‌بازبینی |
| 0112 | اتصالِ هویت به برنامه (برش ۳الف از ۴ی `auth/*`): `src/server/auth-root.ts` (تنها ترکیب‌کنندهٔ ماژول‌های هویت؛ ذخیره باید `status().ready` باشد) + `src/server/auth.ts` (`process.env`، `@/db` پویا، `globalThis`، لاگِ بی‌نشت) + پنج routeِ ثابت‌قالب؛ پیامکِ ناموجود و بی‌محدودکننده؛ جدولِ اجازهٔ importِ عمیقِ تک‌فایل در `boundaries.ts`؛ فقط انتظارِ پنج نگهبانِ «وصل‌نشدن» عوض شد (سخت‌تر، با `Test-Change-Approved`) |

> **پوشش:** هر ۱۱۲ ADR دقیقاً یک ردیف در یکی از شش گروهِ بالا دارد؛ **از برشِ ۰۱۰۱ به بعد ماشین آن را می‌سنجد** (`tooling/architecture-map.repo.test.ts`: مجموعهٔ ردیف‌ها ≡ فایل‌های `docs/adr/`). متنِ خلاصه‌ها تفسیرِ نویسنده است و سنجیده نمی‌شود.

## ۹. وضعیتِ فعلیِ پروژه

### ۹.۱ چه چیزی کامل است (کد + آزمون + README + ADR؛ دروازهٔ CI سبز)

| حوزه | وضعیت | قید |
|---|---|---|
| **پایه** (`shared-types`، `persian-text`، `jalali-date`) | کامل و پایدار | `jalali-date` ناحیهٔ پرریسک؛ بازبینیِ انسانی |
| **محاسباتِ حقوقی** (`legal-calc`: هزینهٔ دادرسی، تأخیرِ تأدیه، ارث؛ `calc-tools`) | کدِ کامل و آزموده | **همهٔ عددها/قاعده‌ها `pending-legal-review`**؛ ارثِ زوجه از عین ابنیه و اشجار (مواد ۹۴۶–۹۴۸) مدل نشده |
| **دانش و ارجاع** (`legal-kb-schema`، `legal-kb-store`، `retrieval`، `citation-verifier`) | کامل؛ سه میزِ کارِ `/citations*` در رابط | پایگاهِ پیش‌فرضِ رابط **ساختگی** است؛ هیچ قانونِ واقعیِ بارگذاری‌شده‌ای در مخزن نیست |
| **موتورِ AI** (`ai-gateway` تا `ai-orchestrator`) | کامل به‌صورتِ کتابخانه: پرسش→بازیابی→مدل→راستی‌آزمایی→(ترمیم)؛ حلقهٔ ابزار و پاسخِ محاسبه | به هیچ مسیرِ HTTP وصل نیست؛ فقط ارائه‌دهندهٔ HTTP برای مدل هست (کلیدها از env، تست با fetchِ ساختگی) |
| **پول** (`ledger` ← `metering` ← `settlement`…) | کامل: دفتر، رزرو/مصرف/بازگشت، outbox و رفتگر، پایش، نمایهٔ pending، CLIهای مهاجرت، پروب‌های سلامت | `settlement-bootstrap` به `instrumentation` وصل است ولی **پیش‌فرض خاموش**؛ هیچ API خرید/مصرفِ اعتبار نیست |
| **سیاستِ ابزار** (`tool-policy*`) | کامل: نسخه‌دار، PG، تازه‌سازی، میزبان/bootstrap، CLIِ مهاجرت و حقوق، استخرِ اختصاصی | وصل و پیش‌فرض خاموش؛ ریشهٔ ترکیبِ کاملِ «درخواست ← سیاست ← دروازه» هنوز ساخته نشده (ADR-0077) |
| **هویت و نرخ** (۱۰ ماژول) | کامل تا نقطهٔ «آمادهٔ وصل»: OTP، نشست، HTTP، وب، نرخ‌گیر، ذخیرهٔ PG، CLIِ مهاجرت (دو مورد)، CLIِ حقوق (دو مورد: هویت و نرخ) | **به `src/app` وصل نیست** (بدهیِ ۱ در جدولِ ۹.۲) |
| **رابط** (`src/app`) | هشت میزِ کار + داشبورد + پروب‌های سلامت | رابطِ محصولِ نهایی (ورود، پرونده، گفتگو) نیست |
| **زیرساختِ کیفیت** | دروازهٔ صفر-رد، کفِ پویا، انضباطِ گیت، نگهبان‌های مستند/بسته/مرز، **نگهبانِ تطبیقِ همین نقشه** (ADR-0102) | جهش‌آزمایی دستی است |

### ۹.۲ بدهی‌ها (به ترتیبِ اهمیت)

| # | بدهی | چرا مهم است | قدمِ بعدیِ پیشنهادی |
|---|---|---|---|
| 1 | **اتصال API/رابط** (برشِ ۱ تا ۳الف از ۴ی `auth/*` آمد: بارِ env، ADR-0110؛ ریشهٔ ترکیب، ADR-0111؛ routeهای `src/app/api/auth/*` با پیامکِ ناموجود و بی‌محدودکننده، ADR-0112): نه محدودکنندهٔ نرخ (۳ب)، نه `/api/ask`، نه APIِ اعتبار؛ هیچ ماژولِ G/D/ledger به `src/app` وصل نیست | بدونِ آن هیچ کاربری ورود نمی‌کند و هیچ پرسشی پرسیده نمی‌شود؛ آزمون‌های «وصل‌نشدن» عمداً سد هستند | routeهای `auth/*` روی `identity-web` + ذخیرهٔ PG، رازها از env با شکست‌بسته؛ با `Test-Change-Approved` برای آزمون‌های `*-source` (handoff 0099، «گام بعد ۴») |
| 2 | **آداپتورِ پیامک** (`SmsSender` فقط پورت است) با بودجهٔ سراسری/پیشوند | SMS-pumping چندشماره‌ای؛ محدودکنندهٔ نرخ فقط هر شماره/IP را می‌پوشاند (ADR-0098) | آداپتور + بودجه + آزمون |
| 3 | **نرخ‌گیر در تولید:** ~~`rate-store:grants` نیست~~ **آمد در برشِ ۰۱۰۲** (ADR-0103)؛ حلقهٔ `purgeExpired` **ساخته شد** (برشِ ۰۱۰۳، ADR-0104) و **به بوت وصل شد، پیش‌فرض خاموش** (برشِ ۰۱۰۴، ADR-0105)؛ **پروبِ سلامتِ `/api/health/rate-purge/*` آمد** (برشِ ۰۱۰۵، ADR-0106) و **کهنگیِ «زنده ولی ساکت» (`LOOP_STALE`) به آن افزوده شد** (برشِ ۰۱۰۶، ADR-0107) و **شکستِ پیاپیِ دسته‌ها لاگِ دبونس‌شده گرفت** (برشِ ۰۱۰۷، ADR-0108) و **«زنده ولی ساکت» هم در لاگ دیدنی شد** (برشِ ۰۱۰۸، ADR-0109)؛ `/api/health`ی پایه و سقفِ تعدادِ ردیف هنوز نیست | حقِ زیاد دیده می‌شود، ولی تا روشن‌کردنِ `RATE_PURGE_LOOP` جدول رشد می‌کند، حلقهٔ ناسالم حالا در `/api/health/rate-purge/ready` دیده می‌شود ولی پلتفرم به آن وصل نیست (و ساکتِ همین نمونه فقط وقتی دیده می‌شود که بوت ساعت بدهد — می‌دهد)، و نقشِ برنامه برای `purgeExpired` `DELETE` دارد (نقشِ نگهداشتِ جدا تصمیمِ مالک است) | وصلِ پلتفرم/پایش به پروب (تصمیمِ مالک)، ~~لاگِ شکستِ دسته‌ها~~ (✓ آمد: ADR-0108)، ~~لاگِ «بدونِ موفقیتِ بیش از N»~~ (✓ آمد: ADR-0109؛ با گزینهٔ `staleWatchEveryMs`)، سقفِ ردیف (handoff 0108، «گام بعد») |
| 4 | **رانشِ کپی‌ها:** چهار CLIِ مهاجرتِ کپی‌شده (settlement، tool-policy، identity، rate-store) و سه CLIِ حقوق | یک رفعِ امنیتی باید چندبار اعمال شود؛ آزمونِ parity فقط بخشی را می‌گیرد | **با تأییدِ شما** کیتِ مشترکِ بی‌I/O؛ تا آن زمان آزمونِ parity را نگه دارید |
| 5 | **بهداشتِ registry:** `status="planned"` برای ۴۵ ماژولِ ساخته‌شده؛ مجازهای بیش‌ازِ استفادهٔ پنج ماژول | داشبوردِ `/` پیشرفت را کمتر از واقع نشان می‌دهد؛ عاملِ تازه گمراه می‌شود | همگام‌سازیِ `status` با تأییدِ مالکِ معماری (فایلِ مشترک و پرریسک) |
| 6 | **محتوای حقوقی:** عددها بازبینی‌نشده؛ پایگاهِ قانون ساختگی؛ `legal-kb-ingest` (Python)، `eval-set` (گام ۵) ساخته نشده | کیفیتِ واقعیِ پاسخ را نمی‌توان سنجید؛ عددِ بازبینی‌نشده نباید محصولی شود | یک قانونِ کوچک + بازبینیِ حقوقدان + چند ده پرسشِ مرجع (گام‌های ۴–۵ registry) |
| 7 | **تأییدهای انسانیِ معلق:** ۱۰۱ ADRِ «پیشنهادی» (از جمله ۰۱۰۱، ۰۱۰۲، ۰۱۰۳، ۰۱۰۴، ۰۱۰۵، ۰۱۰۶، ۰۱۰۷، ۰۱۰۸، ۰۱۰۹، ۰۱۱۰، ۰۱۱۱ و ۰۱۱۲)؛ بخشِ «تأیید لازم»ِ تحویل‌های ۰۰۴۶–۰۱۰۹ | تا تأیید، «کد ساخته شده» ≠ «تصمیم قطعی شده» | **بدونِ تغییر** (تصمیمِ شما)؛ فهرستِ واقعی را از خودِ یادداشت‌ها بخوانید |
| 8 | **تأییدِ CIِ لینوکس:** هیچ تگِ `green/*` در مخزن نیست (۹۸ تگِ `pre-risk/*` هست)؛ کفِ ۱۳٬۱۰۶ پس از دیدنِ CIِ گیت‌هاب تأیید می‌شود | G9: «سبز» بدونِ CIِ گیت‌هاب ادعا نمی‌شود | پس از CIِ سبز، `green/<slug>` روی همان کامیت |
| 9 | **`AGENTS.md` بخشِ «دستورها» حجیم** (دهها خطِ طولانیِ تصمیم‌نما) | ورودِ تازه‌وارد را کند می‌کند؛ همین‌جا کاهش یافته ولی منبع جدا نشده | بعداً: انتقالِ تاریخچهٔ آن بندها به ADR/READMEها؛ نگهبانِ `docs-path-refs` هنگامِ جابه‌جایی همه را می‌سنجد |
| 10 | ~~هیچ نگهبانی این فایل را با واقعیت تطبیق نمی‌دهد~~ **حل شد در برشِ ۰۱۰۱** (ADR-0102): `tooling/architecture-map.ts` + آزمونِ زنده؛ **باقیِ محدودیت‌ها:** معنای توضیح‌ها و متنِ خلاصهٔ ADRها، و عددِ «(N export)» سنجیده نمی‌شود (فقط وجودِ نامِ exportهای نام‌برده‌شده) | سند با هر ADR/تحویل/task/فایلِ آزمون/کفِ تازه باید همگام شود، وگرنه CI قرمز است (عمدی) | هنگامِ قرمز شدن، پیامِ هر یافته نشانی می‌دهد؛ روشِ بازتولیدِ عددها: بخش ۱۰ |
| 11 | **دسکتاپ** (`desktop-*`، ۱۰ ردیف)، `web-app`، `site`، `ui-rtl`، `finance-calc`، `doc-templates-core`، `ocr-pipeline`، `doc-editing-tools` | بخشِ بزرگی از چشم‌انداز؛ هیچ‌کدام شروع نشده (فقط ردیفِ registry) | پس از بندهای ۱ و ۶ |

### ۹.۳ مسیرِ پیش‌رو

1. **نزدیک (امنیتِ ورودی تکمیل شود):** ~~`rate-store:grants`~~ (✓ آمد: ADR-0103) ← ~~حلقهٔ `purgeExpired`~~ (✓ ساخته شد: ADR-0104) ← ~~اتصالِ حلقه به بوت~~ (✓ آمد، پیش‌فرض خاموش: ADR-0105) ← ~~پروبِ ready~~ (✓ آمد، به پلتفرم وصل نیست: ADR-0106) ← ~~کهنگیِ «زنده ولی ساکت»~~ (✓ آمد: ADR-0107) ← ~~لاگِ شکستِ دسته‌ها~~ (✓ آمد: ADR-0108) ← ~~لاگِ «زنده ولی ساکت»~~ (✓ آمد: ADR-0109) ← سقفِ ردیف ← آداپتورِ پیامک با بودجهٔ سراسری ← ~~بارِ env هویت~~ (✓ آمد: ADR-0110، برشِ ۱ از ۴) ← ~~ریشهٔ ترکیبِ `auth/*`~~ (✓ آمد: ADR-0111، برشِ ۲ از ۴) ← routeهای `src/app/api/auth/*` (ذخیرهٔ PG، شکست‌بسته). نیازمندِ `Test-Change-Approved` برای آزمون‌های «وصل‌نشدن».
2. **میان‌مدت (اولین برشِ عمودیِ واقعی، گام ۷/۸ registry):** `/api/ask` = `identity-web` (احراز) ← `identity-ratelimit` ← `ai-orchestrator` (+ `durable-tool-gateway`/`tool-policy-binding` برای پول و سیاست) ← `citation-verifier`؛ و APIِ اعتبار روی `ledger`. شرطِ حقوقی: یک قانونِ واقعیِ کوچکِ بارگذاری‌شده و عددهای بازبینی‌شده (بند ۶).
3. **بلندمدت:** وب‌اپ و سایتِ معرفی (گام ۹) ← اسکلتِ دسکتاپ و هسته‌ی پرونده (۱۰) ← اسناد/مالی/قانونِ آفلاین/پشتیبان/لایسنس (۱۱) ← OCR (۱۲) ← ویرایشِ اسناد با AI (۱۳).
4. **در کنارِ همه:** کیتِ مشترکِ CLIها (با تأیید)، همگام‌سازیِ registry، و نگهبانِ تطبیقِ این فایل (✓ آمد: ADR-0102).

### ۹.۴ محدودیت‌های محیطی (شناخته‌شده؛ تغییری برایشان اعمال نشده)

روی **ویندوزِ محلی** سه خطا رخ می‌دهد و روی **CIِ لینوکس سبز** است؛ به‌عنوان محدودیتِ محیطی پذیرفته شده و هیچ کد/آزمونی برای آن‌ها عوض نمی‌شود:

- `ERR_IPC_CHANNEL_CLOSED`
- `tooling/gate-floor.test.ts`
- `tooling/schema-ensure-key-parity.test.ts` در حالتِ محیطیِ ویندوز

اگر روی ویندوز دیدید، پیش از «رفع» تلاش نکنید؛ روی لینوکس/CI تأیید کنید.

## ۱۰. نگهداریِ این فایل

- **چه موقع به‌روز شود:** با هر ماژولِ تازه/حذف‌شده، تغییرِ وابستگی در registry، یا ADRِ تازه. یک سطر در درخت (بخش ۳)، یک سطر در جدولِ ۴.۳، یک سطر در جدولِ ADR (بخش ۸) و در صورتِ وصل‌شدنِ چیزی به برنامه، بخش ۵ و ۹.
- **راستی‌آزماییِ سریع (اعدادِ بخشِ ۰):**

```text
ls src/modules | grep -v registry.ts | wc -l      # ماژول‌ها: 58
ls docs/adr | wc -l                                 # ADR: 111
ls docs/handoffs | wc -l                            # تحویل: 110
grep -n "MIN_PASSED_TESTS =" tooling/ci-tests.ts    # کف: 13106
grep -l "^وضعیت: پیشنهادی" docs/adr/*.md | wc -l    # پیشنهادی: 101
```

- **منبع‌های ساخته‌شدن:** درخت، لایه‌ها، `pure`/`humanReview` و وابستگی‌ها از `src/modules/registry.ts` و `import`های واقعیِ `src/modules/*` (به‌جز آزمون‌ها)؛ exportها از `index.ts`ِ هر ماژول؛ ADRها از `docs/adr/`؛ وضعیت از آخرین یادداشتِ تحویل و ساختارِ `src/app` و `src/instrumentation*.ts`.
- **نگهبان:** `npx vitest run tooling/architecture-map` (یا هر اجرای کاملِ آزمون/دروازه). قرمز شدنش یعنی این فایل کهنه است؛ هر یافته می‌گوید کدام سطر/عدد را عوض کنید. ماشین این‌ها را می‌سنجد: لیستِ ماژول‌ها و لایه/خالص/`⚠` (درخت)، ردیف‌های جدولِ ۴.۳ (وابسته‌به/مصرف‌کنندگان از importهای واقعی، نامِ exportهای کلیدی)، یال‌ها و عددِ فلش‌های Mermaid، جدولِ ADR، شمارنده‌های بخش ۰ (شاملِ شمارِ فایل‌های آزمون) و هر ذکرِ «کفِ …»، fan-in در ۴.۴، و فهرستِ «وصل نیست» در بخش ۵. یالِ نقطه‌چین (`-.->`) در نمودارِ درون‌خانواده یعنی پیوندِ ساختاریِ **بدونِ** import.
- **تاریخچهٔ ویرایش:** ساخته‌شده در برشِ مستندسازیِ ۰۱۰۰ (فقط مستند، روی `0583e17`)؛ در برشِ ۰۱۰۱ نگهبان افزوده و عددها روی `7c4b85e` همگام شد.
