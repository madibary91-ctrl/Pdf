# identity-store-pg — آداپتور PostgreSQL ذخیرهٔ هویت و مهاجرتِ SQL (برش ۲ از ۷)

## هدف (یک جمله)
پورتِ `IdentityStore` روی PostgreSQL پیاده شود تا یک‌بارمصرفیِ OTP، سقفِ تلاش و ابطالِ نشست زیرِ هم‌زمانیِ واقعی اثبات شود و ناورداهای حساس را خودِ پایگاه هم اجرا کند.

## زمینه
ADR-0092 بند ۳ و handoff 0091 («گام بعد ۱»). ADR-0093.

## ماژول و پوشه‌های مجاز
افزودن: `src/modules/identity-store-pg/**`، `tooling/identity-store-pg-*.test.ts`، `docs/adr/0093-identity-store-pg.md`. ویرایشِ حداقلی: `src/modules/registry.ts` (یک ردیف)، `tooling/git-discipline.ts` (`HIGH_RISK_MODULES`)، `tooling/ci-tests.ts` (فقط کف)، `tooling/test-connection-budget.test.ts` (یک سطرِ فهرستِ کمک‌تست؛ `Test-Change-Approved`)، `AGENTS.md`، `docs/known-pitfalls.md`، `docs/high-risk-areas.md` (هرکدام یک ردیف/سطر).

## ممنوع
`src/modules/identity/**`، `shared-types`، `src/db/*`، `src/app/*`، هر ماژولِ دیگر، تغییرِ `runStoreContract`/`test-kit` یا هر تستِ موجودِ دیگر، `package.json`، وابستگیِ تازه، پایین‌آوردنِ کف، اتصال به مسیرِ محصول، `CREATE SCHEMA` در کد.

## قرارداد
`createPgIdentityStore(db, { schema?, statementTimeoutMs? })` ← `IdentityStore` + `schema/migrate/status`؛ بدون تغییرِ قراردادِ `identity`.

## معیار پذیرش
- `runStoreContract` (بی‌تغییر) روی PG سبز؛ رقابتِ CAS دقیقاً یک برنده.
- سرویسِ identity روی PG: سه/دوازده تأییدِ هم‌زمان ⇒ یک نشست؛ سقفِ تلاش زیرِ طوفانِ حدس؛ نرخ از جدولِ چالش‌ها؛ ابطالِ فوری؛ جداسازیِ مستأجر.
- ماشینِ حالتِ چالش، ثابت‌بودنِ ستون‌های هویتی، ابطالِ برگشت‌ناپذیرِ نشست و عدم‌TRUNCATE با SQLِ خام هم رد می‌شود.
- مهاجرت idempotent، هم‌زمان‌امن، checksum‌دار؛ شِما ساخته نمی‌شود؛ `status()` قید/تریگرِ نبود/غیرفعال را می‌گوید؛ نوشتن در جلسهٔ ناامن بسته.
- هیچ شماره/هشِ توکن/SQL در خطا نیست. نقشِ برنامه با بلوکِ `GRANT`ِ README کار می‌کند و DELETE/TRUNCATE/DDL رد می‌شود.

## تست‌های مورد انتظار
مهاجرت/وضعیت، تریگر و CHECK، رقابت، دقتِ ۵۳بیتی، مرزِ ورودی/خروجی، مهلت، نشت، حقوق، قراردادِ مشترک، سرتاسریِ سرویس، نگهبانِ منبع.

## خارج از کار
CLIِ مهاجرت/حقوق، ریشهٔ I/O، اتصال به `src/app`/`legal-kb-store`، نگهداشت/حذف، کلیدِ خارجی، مدیریتِ مستأجر، آداپتورِ پیامک، کوکی/CSRF.

## وابستگی‌ها
0089 `identity-core` (done).

## فایل‌های مرجع برای خواندن
`docs/adr/0092-identity-core.md`، `src/modules/identity/types.ts`، `src/modules/identity/test-kit.ts`، `src/modules/tool-policy-store-pg/`.

## بازبینی و ریسک
ناحیهٔ پرریسک؛ بازبینِ انسانی: مالک امنیت + مالک پایگاه داده.
