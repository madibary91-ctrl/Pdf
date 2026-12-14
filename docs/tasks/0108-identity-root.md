# identity-root (ADR-0111) — ریشهٔ ترکیبِ تنبل و شکست‌بستهٔ هویت

## هدف (یک جمله)
پیش از وصلِ routeها، ساختنِ زنجیرهٔ env ← ذخیره ← هویت ← HTTP ← وب یک‌جا، تنبل، تک‌پرواز و شکست‌بسته انجام شود و دستگیره‌های بی‌نشت بدهد.

## زمینه
برشِ ۲ از ۴ی `auth/*` (۱: env ✓ ADR-0110، ۳: routeها، ۴: پیامک). سازنده‌ها فقط شکلِ ورودی را می‌سنجند؛ ترتیب، هم‌زمانی، خرابیِ گذرای پایگاه، مهلت و پاسخِ ناکامی جایی آزموده نیست.

## ماژول و پوشه‌های مجاز
`src/modules/identity-root/` (تازه)، `src/modules/registry.ts` (یک ردیف)، `tooling/git-discipline.ts` (یک نام)، `tooling/identity-root-{source,e2e}.test.ts`، `docs/*`، `AGENTS.md`، `ARCHITECTURE.md`، `tooling/ci-tests.ts` (فقط کف).

## ممنوع
هر آزمونِ موجود، import از ماژولِ دیگر در `identity-root`، `process`/`Date`/`console`/`fetch`، `src/app`، route، `src/server`، پیش‌فرضِ ضمنیِ `sms`.

## قرارداد
`createIdentityRoot(options) → {ok:true,value:IdentityRoot}|{ok:false,issues}`؛ `get()`، `status()`، `handlers.*`، `authenticate()`؛ هرگز نمی‌پرتابد؛ هرگز مقدارِ env/متنِ استثنا.

## معیار پذیرش
- هر ردیفِ README با آزمون؛ هر مرحله و هر شکلِ ناقص با آزمون؛ تک‌پرواز، حفظ/بازتلاش، مهلت، ساعتِ ناسالم.
- سرتاسری روی سازنده‌های واقعی (حافظه + PG واقعی)؛ ریستارتِ شبیه‌سازی‌شده؛ پیامکِ شکست‌بسته؛ env ناسالم ⇒ ۵۰۳ و ذخیره باز نمی‌شود.
- هیچ آزمونِ موجودی عوض نشده؛ کف به شمارِ دقیق؛ `ARCHITECTURE.md` با نگهبانِ ADR-0102 سبز.

## تست‌های مورد انتظار
عادی، مرزی، خطا، خصمانه (پرتابِ غیرِ Error، canary، ساعتِ ناسالم، ساختِ دیرکرده)، سرتاسری، جهش‌های دستی.

## خارج از کار
routeها، محدودکننده، `@/db` واقعی، آداپتورِ پیامک، تک‌نمونگیِ `globalThis`، بستنِ ذخیرهٔ دیرکرده.

## وابستگی‌ها
ADR-0092، ADR-0093، ADR-0096، ADR-0097، ADR-0110، ADR-0102.

## فایل‌های مرجع برای خواندن
`docs/handoffs/0109-identity-env.md`، `src/modules/identity-env/README.md`، `src/modules/identity-web/README.md`.

## بازبینی و ریسک
ماژولِ امنیتیِ تازه ⇒ `humanReview:true`؛ تگِ `pre-risk/20270122-identity-root` و `Risk-Tag` در کامیت (G8).

## تعریفِ «تمام شد»
آزمون‌های جدید و دروازهٔ کامل سبز، کف بالا رفته، سندها و AGENTS.md روزآمد، تحویل ۰۱۱۰، پچ و bundle در Gofile.
