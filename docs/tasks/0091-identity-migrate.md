# identity-migrate — CLIِ مهاجرتِ ذخیرهٔ هویت (برش ۳ از ۷)

## هدف (یک جمله)
استقرارِ شِمای `identity-store-pg` با یک فرمانِ رسمی، پیش‌بازرسیِ بی‌نوشتن، کدِ خروجِ بسته و گزارشِ بی‌نشت انجام شود، و دروازهٔ «`status` باید ۰ باشد» پیش از راه‌اندازیِ برنامه وجود داشته باشد.

## زمینه
handoff 0092 («گام بعد ۱»)، ADR-0093 (محدودیت‌ها)، ADR-0094، الگوی `tool-policy-migrate` (ADR-0080).

## ماژول و پوشه‌های مجاز
افزودن: `src/modules/identity-migrate/**`، `tooling/cli/identity-migrate.ts`، `tooling/identity-migrate-*.test.ts`، `docs/adr/0094-identity-migrate.md`، `docs/runbooks/identity-migrate.md`. ویرایشِ حداقلی: `src/modules/registry.ts` (یک ردیف)، `tooling/git-discipline.ts` (`HIGH_RISK_MODULES`)، `tooling/ci-tests.ts` (فقط کف)، `tooling/identity-store-pg-source.test.ts` (یک خطِ فیلتر؛ `Test-Change-Approved`)، `package.json` (فقط اسکریپتِ `identity:migrate`)، `AGENTS.md`، `docs/known-pitfalls.md`، `docs/high-risk-areas.md` (هرکدام یک ردیف/سطر).

## ممنوع
`src/modules/identity/**`، `src/modules/identity-store-pg/**`، `shared-types`، `src/db/*`، `src/app/*`، هر ماژولِ دیگر، تغییرِ تست‌های موجود به‌جز همان یک خط، وابستگیِ تازه، پایین‌آوردنِ کف، `CREATE SCHEMA` در `src/`.

## قرارداد
`runIdentityMigrate({argv, env, ports}) → {exitCode, report}` (هرگز نمی‌پرتابد)؛ کدهای خروجِ ۰ تا ۸ هم‌معنای `tool-policy-migrate`؛ env: `DATABASE_URL`، `IDENTITY_PG_SCHEMA`.

## معیار پذیرش
- `status` فقط‌خواندنی؛ `up` پیش از نوشتن می‌سنجد؛ ناهمخوانی ⇒ ۵ بی‌نوشتن؛ شِمای ناموجود بی‌فلگ ⇒ ۸؛ راستی‌آزماییِ پس از اعمال.
- فرایندِ واقعی (`npm run identity:migrate`): stdout یک‌خطی، stderr خالی، کدِ خروج، مهلت و SIGTERM روی PG واقعی.
- شِمای CLI ≡ شِمای `store.migrate()` در کاتالوگ؛ نقشِ برنامهٔ واقعی `status` را ۰ می‌بیند و نمی‌تواند مهاجرت کند.
- بی‌نشتِ رشتهٔ اتصال/رمز/نام/میزبان/متنِ خطا؛ راهنمای استقرار با کد سنجیده می‌شود.

## تحویل
کد + آزمون + README + ADR + راهنما + یادداشت تحویل ۰۰۹۳؛ پچ و bundle با SHA-256.
