# identity-grants

CLIِ رسمیِ **حقوقِ نقشِ زمانِ اجرای هویت** (ADR-0095؛ برش ۴ از ۷ی identity): قراردادِ ایستا و بستهٔ «برنامه دقیقاً چه می‌تواند» — شاملِ **حقِ ستونی** — با سه فرمان: `plan` (چاپِ دستورها، بی‌اتصال)، `verify` (فقط‌خواندنی؛ سنجشِ **حقوقِ مؤثر** در برابرِ قرارداد؛ حقِ زیاد = خطا) و `apply` (REVOKE/GRANTِ همگراکننده در یک تراکنش و **خواندنِ دوباره**) — با کدهای خروجِ بسته، گزارشِ JSONِ بی‌نشت و مهلتِ کل.

بسته‌شدنِ شکافِ ADR-0093/0094: بلوکِ `GRANT`ِ README آداپتورِ PG هویت فقط مستند بود و استقرار «مدیر دستی اجرا کند». اکنون قرارداد این است و با PostgreSQLِ واقعی (کفایت، ضرورتِ تک‌تکِ حق‌ها، دقتِ حقِ زیاد) ثابت شده و با متنِ همان بلوک **یکی نگه داشته می‌شود** (آزمونِ ایستا + آزمونِ کاتالوگِ واقعی).

## قراردادِ حقوق (کمترین امتیاز)
| شیء | حق‌های نقشِ زمانِ اجرا |
|---|---|
| شِما | `USAGE` (هرگز `CREATE`) |
| `identity_migration_ledger`، `identity_memberships` | `SELECT` |
| `identity_users` | `SELECT`، `INSERT` |
| `identity_challenges` | `SELECT`، `INSERT`، `UPDATE (attempts, status, version)` |
| `identity_sessions` | `SELECT`، `INSERT`، `UPDATE (last_seen_at_ms, revoked_at_ms)` |
| هرگز | `DELETE`، `TRUNCATE`، `REFERENCES`، `TRIGGER`، `UPDATE`ِ جدولی، هر حقی روی دنبالهٔ ستونِ هویت |

حقِ **ستونی جدا** از حقِ جدولی سنجیده می‌شود (`has_column_privilege` برای هر ستونِ هر رابطه): `UPDATE (code_mac)` یا `UPDATE`ِ جدولی ⇒ `excess`. ستونِ لازمِ قرارداد که در جدول نیست ⇒ `PENDING` (مهاجرت قدیمی است).

## استفاده
```
npm run identity:grants -- plan   --role=identity_runtime                       # بی‌DATABASE_URL؛ دستورها را چاپ می‌کند
DATABASE_URL=… npm run identity:grants -- verify --role=identity_runtime         # فقط‌خواندنی؛ ۰ = دقیقاً قرارداد
DATABASE_URL=… npm run identity:grants -- apply  --role=identity_runtime [--timeout-ms=N]
```
`DATABASE_URL` رشتهٔ اتصالِ **نقشِ مدیر** است؛ نقشِ زمانِ اجرا با `--role` نام برده می‌شود و باید از پیش باشد (ابزار نقش نمی‌سازد و رمز نمی‌گذارد). شِما فقط از `IDENTITY_PG_SCHEMA` (نبودن = `identity`؛ هر `IDENTITY_PG_*`ِ ناشناخته خطا). ترتیبِ استقرار: `docs/runbooks/identity-grants.md`.

## کدهای خروج
`0` قرارداد برقرار · `1` داخلی/پاسخِ بدشکل · `2` آرگومان/env · `3` شِما/جدول/ستونِ لازم نیست (ابتدا `identity:migrate up`) · `4` پایگاه در دسترس نیست · `5` (فقط verify) حقِ کم/**زیاد** · `6` apply شکست خورد یا پس از اعمال هنوز ناهمخوان (حقِ زیاد از PUBLIC/عضویت) · `7` مهلت · `8` نقش نیست/خطرناک است/مالکِ اشیای هویت است.

## چه چیزی می‌سنجد
**حقوقِ مؤثر** (شاملِ PUBLIC، عضویت و مالکیت) روی شِما، **همهٔ رابطه‌های شِما** (جدول، نما، دنباله — نه فقط جدول‌های شناخته‌شده) و همهٔ ستون‌ها. `USAGE`ِ دنباله در ردیفِ `SELECT`ِ دنباله تا می‌شود. هر حقی روی رابطهٔ خارج از قرارداد `unexpected_relation_access` است (نامِ رابطه گزارش نمی‌شود). نقشِ `superuser/createrole/createdb/bypassrls/replication` یا مالکِ (یا عضوِ مالکِ) شِما/جدول‌ها `ROLE_UNUSABLE` است و هیچ نوشتنی نمی‌شود (چنین نقشی تریگرهای ماشینِ حالتِ هویت را خاموش می‌کند).

## `apply` چه می‌کند
یک تراکنش زیرِ قفلِ مشورتیِ کلیدشده با شِما: `SET LOCAL lock_timeout/statement_timeout` (نیمِ مهلتِ کل) ← `REVOKE ALL` روی شِما، همهٔ جدول‌ها (حقِ ستونی هم) و همهٔ دنباله‌ها ← `GRANT` دقیقاً قرارداد (جدولی، سپس `UPDATE ("ستون",…)`). همگراست. پیش از هر نوشتن نقش، شِما، جدول‌ها و ستون‌های لازم سنجیده می‌شوند؛ پس از آن دوباره خوانده می‌شود و `ok` هرگز از ادعای خودش نیست.

## محدودیت‌های صادقانه
- `verify` چهار خواندنِ جداست (چهار تراکنش)؛ DDLِ هم‌زمان میانشان ⇒ `INTERNAL` (بسته) و تکرارِ امن.
- `REVOKE` فقط حقِ مستقیمِ نقش را می‌برد؛ حقِ از PUBLIC یا عضویتِ نقشِ دیگر `APPLY_FAILED` می‌دهد.
- `MAINTAIN` (PG ≥ ۱۷)، `EXECUTE` روی توابعِ تریگر، `ALTER DEFAULT PRIVILEGES`، `CONNECT`، `pg_hba`/TLS و ورودِ واقعیِ نقشِ LOGIN آزموده/سنجیده نشده است.
- **جدول/ستونِ تازه (مهاجرتِ آینده)** باید قرارداد و بلوکِ `GRANT`ِ README را هم‌زمان به‌روز کند؛ آزمونِ کاتالوگ در tooling قرمز می‌شود.

## رابط عمومی
`runIdentityGrants({argv, env, ports:{open, query, transact, timer, write}})`، `parseGrantsArgs`، `planStatements`، `GRANTS_EXIT`، `RUNTIME_CONTRACT`، `CONTRACT_TABLES`، `DEFAULT_IDENTITY_SCHEMA`. ماژول SQLِ اجرایی ندارد: متنِ ثابتِ پرس‌وجوها/دستورها را می‌سازد و پورت‌های گلو (`tooling/cli/identity-grants-pg.ts`: `query` در `BEGIN READ ONLY`، `transact` در یک تراکنش) اجرایشان می‌کنند.
