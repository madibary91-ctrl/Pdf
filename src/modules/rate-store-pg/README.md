# rate-store-pg — ذخیرهٔ مشترکِ PostgreSQL برای محدودکنندهٔ نرخ (برش ۸ از ۸ی identity)

آداپتورِ PostgreSQL برای پورتِ `RateStore` (`read` + CASِ `swap`) که محدودکنندهٔ نرخِ هویت می‌گیرد (ADR-0098/ADR-0099). ذخیرهٔ حافظه‌ایِ آن با **چند نمونهٔ سرور**
یا **ری‌استارت** کافی نیست: هر نمونه شمارندهٔ جدا دارد (سقفِ N نمونه = N برابر) و ری‌استارت همهٔ سقف‌ها را صفر می‌کند. این ماژول همان قرارداد را روی یک جدولِ مشترک می‌دهد.
**هیچ import از ماژولِ دیگری نیست** (پورت ساختاری است؛ `tooling/rate-store-pg-contract.pg.test.ts` سازگاری را با `tsc` و اجرا قفل می‌کند)؛ اتصال نمی‌سازد، `process.env` نمی‌خواند و شِما نمی‌سازد.

## استفاده
```ts
const made = createPgRateStore(drizzle(pool), { clock: { now: () => Date.now() }, schema: "rate_limit" /* پیش‌فرض */, statementTimeoutMs: 2000 /* پیش‌فرض */ });
if (!made.ok) throw new Error(made.error.code);
await made.value.migrate();           // زمانِ استقرار (شِما باید از پیش باشد)؛ برنامه فقط status() می‌زند
const limiter = createRateLimiter({ store: made.value, clock, rules });   // ساختاریِ RateStore
setInterval(() => void made.value.purgeExpired().catch(() => {}), 60_000); // نگهداشتِ کران‌دار (اختیاری ولی لازم)
```

## ناورداها
- **`swap` یک دستورِ اتمیک است**، نه «بخوان-بنویس»: `expected === null` ⇒ `INSERT … ON CONFLICT (key) DO UPDATE … WHERE expires_at_ms <= now` (ردیفِ زنده هرگز بازنویسی نمی‌شود)؛ `expected = n` ⇒ `UPDATE … WHERE key AND tat_ms = n AND expires_at_ms > now`. برنده دقیقاً کسی است که **یک** ردیف برگرداند؛ هر چیزِ دیگر `false` یا پرتاب. زیرِ ۵۰ رقیبِ هم‌زمان دقیقاً یک نفر می‌برد و شمارندهٔ CAS هیچ افزایشی را گم نمی‌کند (آزموده).
- **زندگی با ساعتِ تزریقی** (`expires_at_ms > now`) سنجیده می‌شود، نه ساعتِ پایگاه، تا TAT و انقضا در یک مقیاس بمانند. ساعتِ نامعتبر (غیرِ صحیح/منفی/پرتاب) ⇒ پرتابِ `INVALID_CLOCK` (محدودکننده ⇒ `unavailable`).
- **هر خطا ⇒ پرتابِ `RatePgFailure` با پیامِ ثابت**: هرگز کلید (IPِ کلاینت)، مقدار، SQL، رشتهٔ اتصال یا متنِ pg؛ فقط `code` و SQLSTATE/نامِ قیدِ خودمان. محدودکننده پرتاب را «مجاز» حساب نمی‌کند (شکست‌بسته).
- **ورودی روی مرز:** کلید ۱..۳۰۰ نویسه (UTF-16) بی‌NUL و بی‌جفتِ جانشینِ تنها (pg دو کلیدِ متفاوت را یکی می‌کرد)؛ `expected` یا `null` یا عددِ صحیحِ ≥۰؛ `next`/`expiresAtMs` عددِ صحیحِ امنِ ≥۰ (برابرِ قیدهای پایگاه). غیرِ آن ⇒ `INVALID_ARGUMENT` **بی‌رفتن به پایگاه**.
- **نگهبانِ آمادگی** (تا یک‌بار موفق شود): شِما، دفتر، checksum، نبودِ مهاجرتِ معلق، **قیدها و تریگرِ ضدِ TRUNCATE** وجود دارند و فعال‌اند؛ وگرنه `NOT_MIGRATED`/`MIGRATION_TAMPERED`/`MIGRATION_UNKNOWN`/`UNSAFE_SESSION`. **نوشتن** در جلسه‌ای که `session_replication_role ≠ origin` است (تریگرها خاموش) بسته می‌شود.
- **TRUNCATE ممنوع** (تریگر): TRUNCATE = بازنشانیِ سقفِ همهٔ مهاجمان.
- **نگهداشت:** `purgeExpired(limit)` (۱..۱۰۰۰۰؛ پیش‌فرض ۱۰۰۰) فقط ردیف‌های منقضی را با `FOR UPDATE SKIP LOCKED` پاک می‌کند: نوشتنِ زنده را مسدود نمی‌کند و ردیفی که هم‌زمان زنده شد پاک نمی‌شود (آزموده).
- **مهاجرت:** SQLِ دست‌نویسِ دفتردار و checksum‌دار، زیرِ قفلِ مشورتی، یک تراکنش، `CREATE SCHEMA` ندارد؛ مهاجرتِ اعمال‌شده هرگز ویرایش نمی‌شود (آزمونِ checksum).

## استقرار (حقوقِ نقشِ برنامه)
نقشِ برنامه فقط این بلوک را می‌گیرد (بی‌TRUNCATE/CREATE/ALL/PUBLIC؛ `DELETE` فقط برای `purgeExpired` است و حالتِ مجاز برای وضعیتِ زودگذر؛ `UPDATE` فقط ستونی). آزمونِ `grants.pg.test.ts` همین بلوک را **می‌خواند و اجرا می‌کند** و کلِ قراردادِ عملیاتی را با آن می‌گذراند:

```sql
GRANT USAGE ON SCHEMA {{schema}} TO {{role}};
GRANT SELECT ON {{schema}}.rate_migration_ledger TO {{role}};
GRANT SELECT, INSERT, DELETE ON {{schema}}.rate_state TO {{role}};
GRANT UPDATE (tat_ms, expires_at_ms) ON {{schema}}.rate_state TO {{role}};
```

## محدودیت‌ها (صادقانه)
- **IP در کلید است.** کلیدِ محدودکننده `rl1|<rule>|<subject>` است و `subject` همان IPِ نرمال‌شده؛ پس IPِ خام در جدول می‌ماند تا انقضا/پاک‌سازی. هشِ بی‌کلیدِ IPv4 با ۲³² حالت قابل‌برگشت است (پوششِ پوچ)؛ هشِ کلیددار (HMAC) را فراخوان می‌تواند در `subject` بگذارد. تصمیمِ حریم‌خصوصی با مالک.
- **رشدِ جدول:** هر IPِ متمایز یک ردیف می‌سازد تا انقضا. ظرفیتِ بالا ندارد (حافظه ندارد `maxKeys`ِ مشابه)؛ سیلِ IPv6های متمایز تا `refillMs×burst` ردیف می‌ماند؛ `purgeExpired` را زمان‌بندی کنید و حجم را پایش کنید. سقفِ تعدادِ ردیف تصمیمِ بعدی است.
- **هزینهٔ هر عملیات:** یک تراکنشِ کوتاه (BEGIN، تنظیمِ مهلت، دستور، COMMIT) ⇒ هر سنجشِ محدودکننده ≥ ۸ رفت‌وبرگشت. بهینه‌سازی (مهلتِ سطحِ استخر و دستورِ بی‌تراکنش) تصمیمِ بعدی است.
- **ساعتِ نمونه‌ها:** انقضا با ساعتِ هر نمونه سنجیده می‌شود؛ اختلافِ ساعتِ نمونه‌ها فقط عمرِ ردیف را کم/زیاد می‌کند (محدودکننده مقدارِ آینده‌ی عجیب را ترمیم می‌کند، ADR-0098 بند ۴).
- **CLIِ مهاجرت** ساخته شد (`npm run rate-store:migrate`، ADR-0100؛ `docs/runbooks/rate-store-migrate.md`). **CLIِ حقوق** ساخته شد (`npm run rate-store:grants`، ADR-0103؛ `docs/runbooks/rate-store-grants.md`). زمان‌بندیِ `purgeExpired` ساخته شد (`src/modules/rate-store-purge`، ADR-0104؛ جای `setInterval`ِ بالا)؛ اتصال به `src/app` برشِ بعد است.
- بازبینیِ مالکِ امنیت و مالکِ پایگاه انجام نشده؛ آزمونِ جهشِ پایدار نیست.

## آزمون‌ها
`unit.test.ts` (بی‌پایگاه: مرزِ ورودی، خطای بی‌نشت، checksum، تطبیقِ نام‌ها با SQL، reconcile) · `store.pg.test.ts` (PG واقعی: قرارداد، هم‌زمانی، انقضا، نگهداشت، نگهبان‌ها) · `grants.pg.test.ts` (نقشِ کمترین‌امتیاز) · و در `tooling/`: `rate-store-pg-contract.pg.test.ts` (یک قرارداد روی ذخیرهٔ حافظه و PG + **دو نمونهٔ سرور با محدودکنندهٔ واقعی روی یک سطل**) و `rate-store-pg-source.test.ts`.
