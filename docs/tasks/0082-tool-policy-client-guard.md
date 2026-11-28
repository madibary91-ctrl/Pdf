# tool-policy-client-guard — شنوندهٔ `error`ِ کلاینتِ اجاره‌شده در استخرِ اختصاصیِ میزبانِ سیاست

## هدف (یک جمله)
قطعِ اتصالِ پایگاه روی کلاینتِ **اجاره‌شده** (بینِ دو دستور) در استخرِ اختصاصیِ `POLICY_DATABASE_URL` فرایندِ برنامه را نیندازد؛ فقط `pool.error` با کدِ کوتاه (یک‌بار برای هر خطا) لاگ شود.

## زمینه
handoff 0083 «گام بعد» بند ۱ و یافتهٔ ۴-۲؛ ADR-0083؛ ADR-0084؛ ADR-0085 (این برش).

## ماژول و پوشه‌های مجاز
ویرایشِ حداقلی: `src/instrumentation-policy-db.ts`. افزودن: `src/instrumentation-policy-db-clients.test.ts`، `tooling/tool-policy-dedicated-pool-clients-contract.test.ts`، `tooling/tool-policy-dedicated-pool-clients.pg.test.ts`، `tooling/tool-policy-dedicated-pool.child.ts` (فرایندِ فرزندِ آزمون)، `docs/adr/0085-…`، `docs/tasks/0082-…`، `docs/handoffs/0084-…`. ویرایشِ مستند: `docs/high-risk-areas.md`، `docs/known-pitfalls.md`، `docs/runbooks/tool-policy-roles.md`، `AGENTS.md`؛ `tooling/ci-tests.ts` (فقط کفِ تست).

## ممنوع
تغییرِ هر ماژولِ `src/modules/*`، `registry.ts`، `src/db/*`، گلوهای دیگرِ `instrumentation*`، قراردادها، **هر تستِ موجود** (به‌ویژه شمارشِ `listeners` در آزمونِ ADR-0083)، وابستگیِ تازه، `message`/`stack`/رشتهٔ اتصال در لاگ، بلعیدنِ خطای اجاره‌دار، نوعِ رویدادِ تازه.

## معیار پذیرش
1. `PolicyPoolDriver.watchClients` اختیاری است؛ درایورِ ساختگیِ ۰۰۸۳ (بدونِ آن) رفتارِ یکسان دارد؛ درایورِ واقعی دارد.
2. اتصالِ اجاره‌شده وسطِ تراکنش کشته شود ⇒ فرایند نمی‌افتد، `pool.error` با `57P01`، دستورِ بعدیِ اجاره‌دار شکست می‌خورد، `release(err)` استخر را سالم می‌گذارد.
3. اتصالِ بی‌کارِ کشته‌شده با وجودِ دو شنونده دقیقاً یک رویداد می‌دهد.
4. کنترلِ منفی در فرایندِ واقعی: بدونِ `watchClients` فرزند می‌میرد؛ با آن زنده می‌ماند.
5. `watchClients` بپرتابد ⇒ استخر بسته و بازکننده شکست می‌خورد (شکست‌بسته).
6. لاگ فقط `pool.error` با کد؛ هرگز `message`/رمز.
7. هیچ تستِ موجودی تغییر نمی‌کند.

## خارج از کار
استخرِ اختصاصیِ تسویه (پول)، متریک/هشدار، محدودیتِ نرخِ لاگ، `PERMISSION_DENIED` دائمی، TLS/PgBouncer.
