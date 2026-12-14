# identity-env (ADR-0110) — بارِ شکست‌بستهٔ پیکربندیِ ورودِ هویت از env

## هدف (یک جمله)
پیش از وصلِ `auth/*`، پیکربندیِ ورود (رازها، مبدأها، کوکی، منبعِ IP) از env با شکست‌بسته و بی‌نشتِ مقدار بارگذاری شود و مستقیم به سازنده‌های موجود برسد.

## زمینه (حداکثر چند خط)
بدهیِ ۱ی ARCHITECTURE §۹.۲ (نبودِ `auth/*`) بزرگ است؛ این برشِ ۱ از ۴ است (۲: ریشهٔ ترکیب، ۳: routeها، ۴: پیامک). سه سازنده فقط شکلِ پیکربندی را می‌سنجند؛ خطاهای env-خاص (غلطِ املایی، خالی، راز جانگهدار، `secure=false` در تولید، منبعِ IPِ حدسی) را هیچ لایه‌ای نمی‌گرفت.

## ماژول و پوشه‌های مجاز
`src/modules/identity-env/` (تازه)، `src/modules/registry.ts` (یک ردیف)، `tooling/git-discipline.ts` (یک نام)، `tooling/identity-env-{source,e2e}.test.ts`، `docs/*`، `AGENTS.md`، `ARCHITECTURE.md`، `tooling/ci-tests.ts` (فقط کف).

## ممنوع
هر آزمونِ موجود، import از ماژولِ دیگر در `identity-env`، `process`/`Date`/تایمر/`console`، `src/app`، روشن‌کردنِ route، env برای پارامترهای عددیِ هویت.

## قرارداد
`resolveAuthEnv(env: unknown) → {ok:true,value:{identity:{secret},http:{csrfSecret,allowedOrigins,secure,sameSite},clientIp}} | {ok:false,issues}`؛ هفت متغیرِ `AUTH_*`؛ هرگز نمی‌پرتابد؛ هرگز مقدار در خطا؛ خروجیِ فریز با رازهای پنهان از JSON/inspect.

## معیار پذیرش
- هر قاعدهٔ README با آزمون؛ آزمونِ نشتِ `LEAK-CANARY` برای همهٔ متغیرها.
- برابریِ حدها/مبدأها/سرایند با identity، identity-http، identity-ratelimit (tooling).
- خروجی بی‌تغییر به سه سازندهٔ واقعی می‌رسد و ورودِ OTP سرتاسری کار می‌کند.
- هیچ آزمونِ موجودی عوض نشده؛ کف به شمارِ دقیق؛ `ARCHITECTURE.md` با نگهبانِ ADR-0102 سبز.

## تست‌های مورد انتظار
عادی، مرزی، خطا، خصمانه (Proxy/getter پرتابگر، canary)، ویژگی‌محور (۳۰۰۰ رازِ تصادفیِ قطعی)، سرتاسری، جهش‌های دستی.

## خارج از کار
ریشهٔ ترکیب (PG/crypto/ساعت/پیامک)، routeها، محدودکننده در route، آداپتورِ پیامک، چرخشِ راز، Vault/KMS، env برای TTL/حدِ نرخ.

## وابستگی‌ها
ADR-0092، ADR-0096، ADR-0097، ADR-0098، ADR-0102.

## فایل‌های مرجع برای خواندن
`docs/handoffs/0099-rate-store-migrate.md`، `src/modules/identity-http/config.ts`، `src/modules/identity-ratelimit/client-ip.ts`.

## بازبینی و ریسک
ماژولِ امنیتیِ تازه ⇒ `humanReview:true`؛ تگِ `pre-risk/20270121-identity-env` پیش از نوشتن و `Risk-Tag` در کامیت (G8).

## تعریفِ «تمام شد»
آزمون‌های جدید و دروازهٔ کامل سبز، کف بالا رفته، سندها و AGENTS.md روزآمد، تحویل ۰۱۰۹، پچ و bundle در Gofile.
