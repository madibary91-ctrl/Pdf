# راهنمای حقوقِ نقشِ برنامهٔ هویت (`identity:grants`: چاپ ← اعمال ← تأیید)

> مرجع: ADR-0095 (این CLI)، ADR-0094 (مهاجرت)، ADR-0093 (آداپتور و بلوکِ `GRANT`ِ مستند). هر جملهٔ «اجرایی» این راهنما را آزمونِ `tooling/identity-grants-source.test.ts`
> با کد می‌سنجد و رفتارِ حقوق را با PostgreSQLِ واقعی `tooling/identity-grants-runtime.pg.test.ts` و `tooling/identity-grants-process.pg.test.ts`.
> این راهنما **گامِ ۲ی** `docs/runbooks/identity-migrate.md` («مدیرِ پایگاه بلوکِ GRANT را اجرا کند») را با یک فرمانِ رسمی و تأییدپذیر عوض می‌کند؛ آن راهنما دست‌نخورده است.

## ۱) اصل‌ها
1. **این ابزار نقش نمی‌سازد و رمز نمی‌گذارد.** `CREATE ROLE` و رمز کارِ مدیرِ پایگاه است؛ نقشِ زمانِ اجرا با `--role=NAME` نام برده می‌شود و باید از پیش باشد.
2. **`DATABASE_URL` رشتهٔ اتصالِ نقشِ مدیر/مهاجرت است،** نه نقشِ برنامه (نقشِ برنامه حقِ `GRANT` ندارد). فایلِ `.env` خوانده نمی‌شود و رشتهٔ اتصال هرگز چاپ نمی‌شود.
3. **کمترین امتیاز، دقیقاً قرارداد:** حقِ زیادی مثل حقِ کم خطاست (`verify` ⇒ ۵). حقِ **ستونی** جدا از حقِ جدولی سنجیده می‌شود: `UPDATE` فقط روی ستون‌های CAS.
4. **`plan` بی‌اتصال است** و دستورها را برای بازبینیِ DBA چاپ می‌کند؛ `apply` همان دستورها را در یک تراکنش اجرا و **دوباره می‌خواند**؛ `ok` هرگز از ادعای خودش نیست.
5. **نامِ شِما فقط از env** (`IDENTITY_PG_SCHEMA`؛ نبودن = `identity`) و باید همان شِمای مهاجرت و برنامه باشد. هر کلیدِ ناشناختهٔ `IDENTITY_PG_*` خطاست.
6. **نقشِ خطرناک یا مالک هرگز اصلاح نمی‌شود** (superuser/createrole/createdb/bypassrls/replication یا مالکِ شِما/جدول‌ها ⇒ ۸ و هیچ نوشتنی): چنین نقشی تریگرهای ماشینِ حالت را خاموش می‌کند.

## ۲) ترتیبِ استقرار
```
# ۰) مدیرِ پایگاه (یک‌بار): نقشِ مهاجرت و نقشِ برنامه (مثلاً identity_runtime) را با رمزِ جدا بسازد — از این ابزار نیست.
# ۱) با نقشِ مهاجرت (docs/runbooks/identity-migrate.md): identity:migrate up --create-schema ⇒ ۰
npm run identity:grants -- plan --role=identity_runtime                    # بی‌DATABASE_URL؛ دستورها را برای بازبینی چاپ می‌کند
DATABASE_URL=… npm run identity:grants -- verify --role=identity_runtime   # نقشِ تازه ⇒ ۵ (حقِ کم)
DATABASE_URL=… npm run identity:grants -- apply --role=identity_runtime --timeout-ms=120000   # ⇒ ۰
DATABASE_URL=… npm run identity:grants -- verify --role=identity_runtime   # دروازه ⇒ ۰
# ۲) با نقشِ برنامه (پروبِ استقرار؛ فقط‌خواندنی): DATABASE_URL=<نقشِ برنامه> npm run identity:migrate -- status ⇒ ۰
# ۳) برنامه را راه بیندازید.
```
`verify` را در پایشِ دوره‌ایِ استقرار هم بزنید: حقِ زیادیِ دست‌کاری‌شده (مثلاً `DELETE` از راهِ PUBLIC) را می‌گیرد.

## ۳) کدهای خروج
| کد | نام | معنا |
|---|---|---|
| 0 | `OK` | verify: حقوقِ مؤثر دقیقاً قرارداد · apply: همین است (یا همین اجرا همگرایش کرد) · plan: چاپ شد |
| 1 | `INTERNAL` | خطای برنامه‌نویسی/پورتِ خراب/پاسخِ بدشکلِ پایگاه (بسته: هرگز «خوب» نیست)؛ تکرار امن است |
| 2 | `USAGE` | آرگومان یا env نامعتبر؛ هیچ اتصالی ساخته نشد |
| 3 | `PENDING` | شِما، جدول یا ستونِ لازمِ قرارداد نیست ⇒ ابتدا `identity:migrate up`؛ هیچ تغییری اعمال نشد |
| 4 | `UNAVAILABLE` | پایگاه در دسترس نیست؛ هیچ تغییری اعمال نشد |
| 5 | `DRIFT` | فقط verify: حقِ کم یا **زیاد**؛ هیچ تغییری اعمال نشد |
| 6 | `APPLY_FAILED` | apply شکست خورد یا پس از اعمال هنوز ناهمخوان است (حقِ زیاد از PUBLIC یا عضویتِ نقشِ دیگر؛ ریشه را بردارید) |
| 7 | `TIMEOUT` | مهلتِ کل (یا `statement_timeout`/`lock_timeout`ِ سرور)؛ تراکنشِ نیمه‌کاره برمی‌گردد |
| 8 | `ROLE_UNUSABLE` | نقش نیست، خطرناک است یا مالکِ اشیای هویت است؛ هیچ تغییری اعمال نشد |

## ۴) قرارداد (کمترین امتیاز؛ همان بلوکِ `GRANT`ِ مستند)
| شیء | حق |
|---|---|
| شِما | `USAGE` (هرگز `CREATE`) |
| `identity_migration_ledger`، `identity_memberships` | `SELECT` |
| `identity_users` | `SELECT`، `INSERT` |
| `identity_challenges` | `SELECT`، `INSERT`، `UPDATE (attempts, status, version)` |
| `identity_sessions` | `SELECT`، `INSERT`، `UPDATE (last_seen_at_ms, revoked_at_ms)` |
| هرگز | `DELETE`، `TRUNCATE`، `REFERENCES`، `TRIGGER`، `UPDATE`ِ جدولی، هر حقی روی دنبالهٔ ستونِ هویت |

## ۵) عیب‌یابی
- **خروج ۳ با `column_missing:…`:** مهاجرتِ شِما قدیمی است؛ `identity:migrate status` سپس `up` (مدیر).
- **خروج ۵ با `excess:…`:** دست‌کاری یا مهاجرتِ تازه‌ای که حق داد؛ `apply` می‌برد. اگر پس از آن ۶ شد، حق از PUBLIC/عضویت می‌آید: `REVOKE … FROM PUBLIC` یا خروجِ نقش از گروه.
- **خروج ۵ با `unexpected_relation_access`:** نقش به رابطه‌ای (جدول/نما/دنباله، جدولی یا فقط ستونی) خارج از قرارداد دسترسی دارد؛ نامِ رابطه عمداً گزارش نمی‌شود: `\dp` در psql.
- **خروج ۸ با `owner:…`:** نقشِ برنامه مالکِ شیء است؛ مالکیت را به نقشِ مهاجرت برگردانید (`ALTER … OWNER TO`).
- **خروج ۷:** قفلِ مشورتی یا قفلِ جدول (مهاجرتِ در حالِ اجرا)؛ پس از پایانِ مهاجرت تکرار کنید (idempotent).
- **همگام‌سازیِ مستند:** بلوکِ `GRANT`ِ READMEِ `identity-store-pg` و `RUNTIME_CONTRACT` را آزمونِ `identity-grants-source.test.ts` (ایستا) و `identity-grants-runtime.pg.test.ts` (کاتالوگِ واقعی) یکی نگه می‌دارند.
