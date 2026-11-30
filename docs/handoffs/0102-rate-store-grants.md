# یادداشت تحویل ۰۱۰۲ — `rate-store-grants`: CLIِ حقوقِ نقشِ برنامهٔ ذخیرهٔ نرخ (گامِ ۱ی «گام بعد»ِ ۰۰۹۹ و ۰۱۰۱)

**کامیت پایه:** `8adece2` (`main`؛ تحویل ۰۱۰۱). مخزن: `madibary91-ctrl/Pdf`. به مخزن پوش **نکرده‌ام** (اعتبارنامهٔ نوشتن ندارم)؛ کار روی شاخهٔ `slice/rate-store-grants`؛ پچ‌ها و bundle در Gofile (پیوند و SHA-256 در متنِ پاسخِ تحویل).
تگِ پیش‌ازریسک: `pre-risk/20270114-rate-store-grants` (حاشیه‌دار، روی `8adece2`، **پیش از نوشتنِ هر فایل** زده شد؛ `tooling/git-discipline.ts` و ماژولِ تازه در `HIGH_RISK` هستند). کامیت `Risk-Tag` دارد. اگر پچ‌ها را `git am` می‌کنید خودتان تگ را روی `8adece2` بزنید (تگ در bundle هست).
`Test-Change-Approved`: **لازم بود، برای دقیقاً یک خط در یک فایل** (بند ۳).
کامیت‌ها: `feat(rate-store-grants)` (ماژول + گلو + آزمون‌ها + راهنما + ADR-0103 + task 0100 + همگام‌سازیِ `ARCHITECTURE.md`/`AGENTS.md` + کف) و همین یادداشت.

## ۱) چرا این برش (انتخابِ من)
از «گام بعد»ِ ۰۱۰۱ چهار گزینه بود: `rate-store:grants`؛ زمان‌بندیِ `purgeExpired`؛ همگام‌سازیِ `status`ِ registry؛ routeهای `auth/*`. اولی را برگزیدم چون: (۱) شکافِ امنیتیِ مشخص و بسته می‌کند: بلوکِ `GRANT`ِ README ی `rate-store-pg` فقط نثر بود و هیچ ابزاری رانشِ حق را نمی‌گرفت؛ مهم‌تر از هویت، حقِ `TRUNCATE` روی `rate_state` یک‌جا سقفِ همهٔ مهاجمان را صفر می‌کند؛ (۲) پیش‌نیازِ امنِ وصلِ `auth/*` است (استقرارِ رسمی: migrate ← grants ← app) و هیچ آزمونِ «وصل‌نشدن»ی را نمی‌شکند؛ (۳) الگوی آزموده دارد (`identity-grants`) و در بودجهٔ یک نوبت با کیفیتِ بالا و جهش‌آزمایی جا می‌شود. گزینه‌های ۲ تا ۴ دست‌نخورده برای نوبتِ بعد ماندند (بزرگ‌ترند و/یا نیازمندِ تأییدِ مالک).

## ۲) چه ساخته شد
- `src/modules/rate-store-grants/` (لایهٔ ۵، **بی‌وابستگی**، `pure:false`، `humanReview:true`): `args`, `cli`, `contract`, `deadline`, `execute`, `lazy-database`, `plan`, `report`, `types`, `index`, `README.md`، آزمون‌ها و `test-kit.ts`. **کپیِ سازگارشدهٔ `identity-grants`** (نه کدِ مشترک؛ ADR-0103 تصمیم ۱).
- گلوی `tooling/cli/rate-store-grants.ts` + پورت‌های `rate-store-grants-pg.ts` + اسکریپتِ `npm run rate-store:grants -- plan|verify|apply --role=NAME [--timeout-ms=N]`.
- **قرارداد** (`contract.ts`): شِما `USAGE`؛ `rate_migration_ledger` فقط `SELECT`؛ `rate_state` `SELECT, INSERT, DELETE` + `UPDATE (tat_ms, expires_at_ms)` **فقط ستونی**؛ هرگز `TRUNCATE/REFERENCES/TRIGGER/CREATE`. دقیقاً بلوکِ `GRANT`ِ README ی `rate-store-pg`.
- کدهای خروجِ ۰ تا ۸ عیناً مثلِ `identity-grants`؛ شِما فقط از `RATE_PG_SCHEMA` (نبودن = `rate_limit`؛ هر `RATE_PG_*`ِ ناشناخته ⇒ ۲).
- `docs/runbooks/rate-store-grants.md`، ADR-0103، task 0100، سه ردیفِ سند (`high-risk-areas`، `known-pitfalls`×۲)، یک سطر در `AGENTS.md`، یک جمله در README ی `rate-store-pg` (که کهنه می‌شد)، و **همگام‌سازیِ `ARCHITECTURE.md`** (نگهبانِ ADR-0102 همان‌جا کارش را کرد: ۱۸ یافتهٔ عددی/ردیفی که همه اصلاح شد).
- ویرایش‌های حداقلی: `registry.ts` (یک ردیف)، `git-discipline.ts` (`HIGH_RISK_MODULES`)، `ci-tests.ts` (فقط کف **۱۱٬۶۶۸ → ۱۱٬۷۶۹**)، `package.json` (فقط اسکریپت).
- **۱۰۱ آزمونِ تازه** = ۱۰۰ در هشت فایلِ تازه (ماژول: `cli` ۲۳، `plan` ۲۲، `args` ۹، `purity` ۹، `lifecycle` ۵؛ tooling: `source` ۱۶، `runtime.pg` ۱۲، `process.pg` ۴) + ۱ موردِ پارامتریِ registry (همان الگوی ۰۰۹۹).

## ۳) تغییر در آزمونِ موجود — **با `Test-Change-Approved`**
دقیقاً **یک فایل، یک خط**: `tooling/architecture-map.repo.test.ts` خطِ ۷۹ — لنگرِ جهش `"**۵۲**" → "**۵۳**"` به `"**۵۳**" → "**۵۴**"`. دلیل: آن آزمون «شمارندهٔ ماژول» را با **لنگرِ متنیِ ثابت** روی `ARCHITECTURE.md` جهش می‌دهد؛ افزودنِ هر ماژول (که نگهبانِ ADR-0102 هم‌زمان عددِ سند را ۵۳ می‌خواهد) لنگر را از بین می‌برد (`جهش اعمال نشد`). قصدِ آزمون حفظ شد (جهشِ شمارنده باید گرفته شود). **بدهی:** این لنگر با هر ماژولِ تازه دوباره باید عوض شود؛ پیشنهاد (برشِ بعد، باز با `Test-Change-Approved`): لنگر را از `FACTS` بسازد. هیچ آزمونِ دیگری عوض نشد؛ `rate-store-pg-source` و دیگر «وصل‌نشدن»ها دست‌نخورده‌اند (وابستگیِ این ماژول به `rate-store-pg` ساختاری/ایستا است، نه import).

## ۴) تصمیم‌های من (و چرا)
1. **`DELETE` فقط روی `rate_state`** (تفاوتِ عمدی با هویت): `purgeExpired` به آن نیاز دارد و README ی `rate-store-pg` از ۰۰۹۹ آن را مستند/آزموده بود؛ روی دفتر هرگز. آزمونِ PG هم نیاز (`missing:rate_state:DELETE` ⇒ `purgeExpired` با `42501`) و هم دقت (`excess:rate_migration_ledger:DELETE`) را ثابت می‌کند. **بهایش:** نقشِ برنامهٔ نفوذشده می‌تواند ردیف‌های نرخ را حذف و سقفِ آن کلیدها را بازنشانی کند (نه همه را با TRUNCATE). راهِ کاهش (نقشِ نگهداشتِ جدا) تصمیمِ مالک است؛ دست نزدم.
2. **`TRUNCATE` هرگز و از راهِ PUBLIC هم دیده می‌شود:** `verify` حقِ **مؤثر** می‌سنجد ⇒ `excess:rate_state:TRUNCATE` = ۵؛ `apply` از PUBLIC نمی‌تواند ببرد ⇒ ۶ (آزموده).
3. **ترتیبِ یافته‌ها** ثابت و به‌ترتیبِ حق است (SELECT، INSERT، UPDATE-ستونی، DELETE)، پس `missing:rate_state:DELETE` پس از یافته‌های ستونیِ UPDATE می‌آید؛ آزمون این را قفل کرده (در پیش‌نویسِ اول عکسش را فرض کرده بودم و آزمون گرفت).
4. **کپیِ سازگارشده، نه کدِ مشترک** (سازگار با ADR-0100)؛ هزینه: کپیِ چهارمِ الگوی CLI (بدهیِ ۴ سند به‌روز شد: «سه CLIِ حقوق»).
5. **نامگذاری:** هیچ `identity*` در `.ts`ِ محصولِ این برش نیست (درسِ ۰۰۹۷–۰۰۹۹).

## ۵) راستی‌آزمایی (Linux، Node 22.23.4، PostgreSQL 15.19 واقعی با ابَرکاربر ⇒ آزمون‌های ساختنِ نقش واقعاً اجرا شدند)
1. **دروازهٔ کامل `node tooling/ci-tests.ts`** (`CI=true`، `DATABASE_URL`): نتیجهٔ نهایی در متنِ پاسخ. در اجرای اول، پیش از اصلاحِ لنگر و پیش از نوشتنِ همین یادداشت، دقیقاً **دو** شکست داشت (لنگرِ بند ۳ و کوتاه‌بودنِ پیش‌نویسِ همین فایل) و **۱۱٬۷۶۷ سبز** — یعنی ۱۱٬۷۶۹ پس از رفعِ آن دو، دقیقاً = کفِ جدید = ۱۱٬۶۶۸ + ۱۰۱.
2. **جهش‌آزماییِ دستیِ قرارداد (۴ جهش، همه کشته شدند):** افزودنِ `TRUNCATE` به `rate_state` (۱۳ آزمون قرمز)؛ حذفِ `DELETE` (۱۲)؛ `UPDATE` روی ستونِ `key` (۱۴)؛ `DELETE` روی دفتر (۱۱). فایل به حالتِ اصلی برگشت (`cmp`) و ۱۰۰/۱۰۰ سبز.
3. آزمونِ زنده روی `ARCHITECTURE.md` پیش از همگام‌سازی دقیقاً ۱۸ یافته داد (۵۲≠۵۳، ADR، task، فایل‌های آزمون ۴۶۱≠۴۶۹ …)؛ پس از آن صفر.
4. `npx next typegen`، `npx tsc --noEmit`، `npm run build` و `build_and_start`: نتیجه در متنِ پاسخ.
5. **صادقانه:** CIِ گیت‌هاب را ندیده‌ام (G9)؛ `package-lock.json` را `npm install` ساخت (مخزن pnpm است و `pnpm` در محیطم نیست) و **کامیت نشد**؛ Mermaid با رندرکننده اجرا نشد؛ آزمون‌ها با نقشِ `NOLOGIN` + `SET ROLE` اجرا شده‌اند، نه ورودِ واقعیِ نقشِ برنامه؛ بازبینیِ انسانیِ مالکِ امنیت/پایگاه انجام نشده؛ ADR-0103 «پیشنهادی» است.

## ۶) موارد باز و تأییدها
- **تصمیم‌های معلقِ ۰۰۴۶–۰۱۰۱ دست‌نخورده‌اند**؛ محدودیت‌های محیطیِ ویندوز طبقِ دستور دست‌نخورده‌اند.
- لطفاً بازبینی کنید: (الف) `DELETE` روی `rate_state` برای نقشِ برنامه (بند ۴-۱)؛ (ب) ADR-0103.
- `status` در registry هنوز برای ۴۴ از ۵۳ ماژولِ ساخته‌شده `"planned"` است (برش‌نخورده).

## گام بعد (تصمیم من)
۱) زمان‌بندیِ `purgeExpired` + سقفِ تعدادِ ردیف (و تصمیمِ «نقشِ نگهداشتِ جدا» با مالک)؛ ۲) لنگرِ جهشِ شمارندهٔ ماژول در `architecture-map.repo.test.ts` را از `FACTS` بسازید (`Test-Change-Approved`)؛ ۳) همگام‌سازیِ `status`ِ registry با تأییدِ مالک؛ ۴) routeهای `auth/*` با `Test-Change-Approved` (حالا زنجیرهٔ استقرار migrate ← grants کامل است). **هر برشِ بعدی باید `ARCHITECTURE.md` را همگام کند.**

## پچ‌ها
`git format-patch 8adece2..HEAD` (دو پچ) + bundle (شاخهٔ `slice/rate-store-grants` + تگِ `pre-risk/20270114-rate-store-grants`) + `SHA256SUMS` در Gofile. اعمال: `git checkout 8adece2 && git am /path/000*.patch`، یا `git pull <bundle> slice/rate-store-grants`.
