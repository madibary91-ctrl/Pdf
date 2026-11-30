# rate-store-migrate — CLIِ مهاجرتِ ذخیرهٔ نرخ

## هدف (یک جمله)
استقرارِ شِمای `rate-store-pg` با یک فرمانِ رسمی، پیش‌بازرسیِ بی‌نوشتن، کدِ خروجِ بسته و گزارشِ بی‌نشت انجام شود و دروازهٔ «`status` باید ۰ باشد» پیش از راه‌اندازیِ برنامه وجود داشته باشد.

## زمینه
handoff 0098 («گام بعد ۱»)، ADR-0099 (محدودیت: CLIِ مهاجرت نیست)، ADR-0100.

## ماژول و پوشه‌های مجاز
افزودن: `src/modules/rate-store-migrate/**`، `tooling/cli/rate-store-migrate.ts`، `tooling/rate-store-migrate-*.test.ts`، `docs/runbooks/rate-store-migrate.md`، `docs/adr/0100-rate-store-migrate.md`، این task و handoff 0099. ویرایشِ حداقلی: `src/modules/registry.ts` (یک ردیف)، `tooling/git-discipline.ts` (`HIGH_RISK_MODULES`)، `tooling/ci-tests.ts` (فقط کف)، `package.json` (فقط اسکریپت)، `AGENTS.md`، `docs/known-pitfalls.md`، `docs/high-risk-areas.md`، یک سطرِ `src/modules/rate-store-pg/README.md`.

## ممنوع
تغییرِ هر تستِ موجود، `src/modules/identity*/**`، `src/app/*`، `src/db/*`، وابستگیِ تازه، پایین‌آوردنِ کف، SQL/`pg`/`process` در خودِ ماژول، `CREATE SCHEMA` بیرون از گلو، ساعتِ ساختگیِ بی‌صدا.

## معیار پذیرش
- کدهای خروج ۰..۸ عیناً مثلِ `identity-migrate`؛ `status` هرگز نمی‌نویسد؛ `up` پیش از نوشتن می‌سنجد؛ ناهمخوانی (دفتر/قید/تریگرِ ضدِ TRUNCATE) ⇒ ۵ بی‌نوشتن.
- شِمای CLI ≡ شِمای `store.migrate()` در کاتالوگِ PG واقعی؛ نقشِ برنامهٔ README: `status` ۰ و `up` بی‌نوشتن و `swap/read` کار می‌کند.
- `RATE_PG_SCHEMA` و پیش‌فرضِ `rate_limit` با آداپتور یکی (۳۰۰۰ مقدارِ تصادفی)؛ هر `RATE_PG_*`ی ناشناخته ⇒ ۲.
- ساعتِ ابزار می‌پرتابد؛ `status` با سقفِ ۳۰ ثانیه.

## تحویل
کد + آزمون + ADR + README + راهنما + یادداشت تحویل ۰۰۹۹؛ پچ و bundle با SHA-256 در Gofile.
