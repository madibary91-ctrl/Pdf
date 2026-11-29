# identity-store-pg (لایهٔ ۴ · ناخالص (پایگاه) · 🔴 بازبینی انسانیِ اجباری: مالک امنیت + مالک پایگاه داده) — برش ۲ از ۷ی identity

**هدف:** آداپتورِ PostgreSQL پورتِ `IdentityStore` (از `identity`): کاربر، چالشِ OTP، نشست و عضویت **ماندگار** باشند و ناورداهای حساس (یک‌بارمصرفی/سقفِ تلاش، ثابت‌بودنِ ستون‌های هویتی، ابطالِ برگشت‌ناپذیر) را **خودِ پایگاه** هم اجرا کند، نه فقط کد. تصمیم‌ها: `docs/adr/0093-identity-store-pg.md`.
**وابستگی:** فقط `import type` از رابطِ عمومیِ `identity` (نوع‌های رکورد/پورت) و `drizzle-orm`. اتصال نمی‌سازد، `process.env` نمی‌خواند و رشتهٔ اتصال نمی‌شناسد: `drizzle(pool)` را از بیرون می‌گیرد. `identity` از این ماژول خبر ندارد.

> ⚠️ هنوز به مسیرِ محصول وصل نیست (`planned`): نه CLIِ مهاجرت، نه ریشهٔ I/O، نه کوکی/HTTP، نه مدیریتِ مستأجر (عضویت‌ها فقط با SQL ساخته می‌شوند). بازبینیِ مالک امنیت/پایگاه انجام نشده.

## رابط
```ts
import { createPgIdentityStore } from "@/modules/identity-store-pg";
import { createIdentityService } from "@/modules/identity";

const made = createPgIdentityStore(drizzle(pool), { schema: "identity", statementTimeoutMs: 5000 });
if (!made.ok) throw new Error(made.error.code);       // فقط INVALID_INPUT (نامِ شِما/مهلت/پایگاه)
const store = made.value;

await store.migrate();   // یک‌بار در استقرار؛ idempotent؛ زیرِ قفل؛ شِما باید از پیش وجود داشته باشد
await store.status();    // فقط‌خواندنی: مهاجرت‌ها + قیدها/تریگرهای مورد انتظار (وجود، اعتبار، فعال‌بودن)
const service = createIdentityService({ config, store, sms, crypto, clock });   // store همان پورتِ IdentityStore است
```
متدهای پورت **فقط با پرتابِ `IdentityPgFailure`** (پیامِ ثابتِ فارسی + `error.code` + SQLSTATE) شکست می‌خورند؛ ماژولِ `identity` هر استثنایی را بی‌متن می‌بلعد و `INTERNAL_ERROR` می‌دهد. `migrate/status` به‌جای پرتاب `Result` می‌دهند. **هرگز** متنِ خطای pg/drizzle (که شمارهٔ تلفن، هشِ توکن و SQL را دارد) بیرون نمی‌رود.

## چه چیزی را خودِ پایگاه اجرا می‌کند (دفاع در عمق)
- **`swapChallenge` = `UPDATE … WHERE id AND version AND (ستون‌های ثابتِ چالش)`:** زیرِ رقابت دقیقاً یک برنده؛ نسخهٔ کهنه یا ستونِ ثابتِ ناهمخوان ⇒ `false`؛ `next.version ≠ expected+1` ⇒ `false` بی‌رفت‌وبرگشت.
- **تریگرِ `identity_challenges_guard`:** چالشِ پایانی (`consumed/locked/void`) هرگز تغییر نمی‌کند؛ `id/phone_key/code_mac/code_length/created/expires/max_attempts/seq` ثابت؛ `version` دقیقاً +۱؛ `attempts` نزولی نیست. (نقضِ آن از مسیرِ پورت **می‌پرتابد** با `DB_ERROR/23000`، `false` نمی‌دهد؛ `false` فقط «CAS باخت» است.)
- **تریگرِ `identity_sessions_guard`:** ستون‌های هویتی ثابت؛ نشستِ ابطال‌شده هرگز زنده یا دوباره‌مهر نمی‌شود. `insertSession` تکراری می‌پرتابد (۲۳۵۰۵): درجِ دوباره نشستِ ابطال‌شده را زنده نمی‌کند.
- **تریگرِ `identity_users_immutable`** (کاربر ویرایش نمی‌شود) و **`…_no_truncate`** روی هر چهار جدول (TRUNCATE نشست‌ها = خروجِ همه؛ TRUNCATE چالش‌ها = بازنشانیِ سقفِ نرخ).
- **`insertUserIfAbsent`:** `ON CONFLICT (phone) DO NOTHING` + خواندنِ برنده؛ دو ثبت‌نامِ هم‌زمان یک کاربر.
- **قیدهای CHECK:** شکلِ شناسه/شماره (`+989XXXXXXXXX`)/هش (۶۴ هگز)/وضعیت/کران‌ها (۰ تا ۲^۵۳−۱). عمداً **نه سخت‌گیرتر از قرارداد** و نه مجموعهٔ نقش‌ها (نقشِ ناشناخته تصمیمِ `authz` است، نه پایگاه).
- **`findLatestChallenge`** آخرین «درج‌شده» است (`seq`، ستونِ identity)، نه بزرگ‌ترین `createdAt`.

## قواعد
- هر رکوردِ ورودی پیش از نوشتن با `assert*` (عکسِ یک‌بارهٔ فقط‌ویژگی‌های خودی؛ getter دوبار پاسخ نمی‌دهد) و هر ردیفِ خوانده‌شده با `*FromRow` (bigint به‌صورت `::text`؛ عددِ صحیحِ امن) مرزبانی می‌شود: بدشکلِ ورودی ⇒ `INVALID_RECORD` (پیش از هر رفت‌وبرگشت)، بدشکلِ ردیف ⇒ `CORRUPT_DATA`؛ هرگز نادیده/حدسی.
- هر عملیات یک تراکنشِ کوتاه با `statement_timeout`/`lock_timeout` (پیش‌فرض ۵ ثانیه؛ `set_config(…, true)` ⇒ به اتصالِ استخر نشت نمی‌کند)؛ خواندن `read only`. **نوشتن** فقط با `session_replication_role = origin` (در حالتِ `replica` تریگرها اجرا نمی‌شوند) وگرنه `UNSAFE_SESSION`.
- **نگهبانِ آمادگی** (شِما، دفتر، checksum، نبودِ مهاجرتِ معلق، قیدها و تریگرها) پیش از نخستین عملیاتِ موفقِ هر نمونه؛ تا موفق نشده هر بار دوباره. `status()` همیشه تازه می‌خواند.
- `listChallengeTimes` حداکثر ۱۰۰۰ ردیفِ تازه‌ترین (سقفِ نرخ ≤ ۲۰ در پنجره است؛ بیشتر یعنی سوءاستفاده و همان کافی است). کلیدِ جست‌وجوی > ۲۵۶ نویسه هرگز مطابقت ندارد.
- مهاجرتِ اعمال‌شده **هرگز ویرایش نمی‌شود**؛ تغییر = مهاجرتِ تازه. آزمون checksumِ `0001_init` را قفل کرده است.

## استقرار (اقدامِ مالکِ پایگاه)
1. **شِما را خودتان بسازید** (این ماژول `CREATE SCHEMA` نمی‌زند): `CREATE SCHEMA identity;`
2. با نقشِ مدیر `store.migrate()` را یک‌بار اجرا کنید (CLI برشِ بعد است؛ تا آن زمان از اسکریپتِ استقرارِ خودتان).
3. **نقشِ برنامه کمترین حقوق** را بگیرد (این بلوک **اجرا و راستی‌آزمایی می‌شود**: `grants.pg.test.ts` همین متن را با `{{schema}}`/`{{role}}` جایگزین و اجرا می‌کند و کلِ قراردادِ ذخیره را با آن نقش می‌گذراند و رد‌شدنِ DELETE/TRUNCATE/ویرایشِ ستون‌های ثابت/نوشتنِ عضویت را می‌سنجد):
```sql
GRANT USAGE ON SCHEMA {{schema}} TO {{role}};
GRANT SELECT ON {{schema}}.identity_migration_ledger TO {{role}};
GRANT SELECT, INSERT ON {{schema}}.identity_users TO {{role}};
GRANT SELECT, INSERT ON {{schema}}.identity_challenges TO {{role}};
GRANT UPDATE (attempts, status, version) ON {{schema}}.identity_challenges TO {{role}};
GRANT SELECT, INSERT ON {{schema}}.identity_sessions TO {{role}};
GRANT UPDATE (last_seen_at_ms, revoked_at_ms) ON {{schema}}.identity_sessions TO {{role}};
GRANT SELECT ON {{schema}}.identity_memberships TO {{role}};
```
4. `status()` را در پایشِ استقرار بزنید؛ `ready:false` یا `problems` غیرتهی ⇒ مداخلهٔ انسانی.
5. مالکِ جدول یا ابَرکاربر می‌تواند تریگرها را بردارد؛ دفاعِ ما تشخیص (`status`) و بسته‌شدنِ نوشتن در نمونهٔ تازه است، نه جلوگیری.

## محدودیت‌های شناخته‌شده (صادقانه)
- **ریشهٔ I/O و اتصال به برنامه نیست** (برش‌های بعد). CLIِ مهاجرت (`npm run identity:migrate`، ADR-0094) و CLIِ حقوقِ نقش (`npm run identity:grants`، ADR-0095؛ همین بلوکِ `GRANT` را به‌صورتِ قراردادِ ایستا اجرا و با حقوقِ مؤثرِ جدولی/ستونی راستی‌آزمایی می‌کند) هست؛ راهنماها: `docs/runbooks/identity-migrate.md` و `docs/runbooks/identity-grants.md`. **این بلوک و `RUNTIME_CONTRACT` در `identity-grants` باید یکی بمانند** (آزمونِ `tooling/identity-grants-source.test.ts` قفلشان می‌کند).
- **نگهداشت/حذف نیست:** جدول‌های چالش و نشست بی‌کران رشد می‌کنند (نقشِ برنامه عمداً `DELETE` ندارد؛ کارِ پاک‌سازیِ دوره‌ای با نقشِ جدا برشِ بعد است). حذفِ کاربر (حذفِ داده) تصمیمِ مالک است و تریگرِ `users_immutable` فقط `UPDATE` را می‌بندد.
- **کلیدِ خارجی نیست** (قراردادِ پورت اجازهٔ نشست/عضویت برای کاربرِ جداگانه‌ساخته را می‌دهد؛ `runStoreContract` نباید تغییر کند). یکپارچگیِ ارجاعی با مدیریتِ مستأجر (برش ۵) و مهاجرتِ تازه می‌آید.
- **نگهبانِ آمادگی یک‌بار در هر نمونه است:** تریگری که پس از آن برداشته شود در همان نمونه دیده نمی‌شود (در نمونهٔ تازه و در `status()` دیده می‌شود). هزینهٔ مقابل: هر عملیات ≈ ۴ رفت‌وبرگشت (BEGIN، تنظیمِ مهلت/نقش، پرسش، COMMIT) به‌جای ۵+.
- **هر `authenticate` یک تراکنشِ خواندن برای نشست و یکی برای عضویت** است (و گاه یک نوشتنِ `touch`)؛ اتصالِ ترکیبی/کش برش‌های بعد است. آزمونِ بار/زمانِ پاسخ روی PG واقعی انجام نشده.
- زمانِ پاسخ یکسان‌سازی نشده (محدودیتِ `identity` همچنان).
- `created_at_ms` و بقیهٔ زمان‌ها را `identity` از ساعتِ تزریقی می‌دهد؛ پایگاه یکنوایی‌شان را نمی‌سنجد (چندنمونه‌ای با ساعتِ ناهمگام).
- `session_replication_role` فقط درونِ هر عملیات خوانده می‌شود؛ ابَرکاربرِ بدخواه می‌تواند دور بزند.
- روی ویندوز اجرا نشده (آزمون‌ها فقط روی لینوکس/PG ۱۵ اجرا شد؛ محدودیتِ محیطیِ شناخته‌شده).
