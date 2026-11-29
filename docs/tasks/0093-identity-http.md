# identity-http — هستهٔ HTTPِ هویت (برش ۵ از ۷)

## هدف (یک جمله)
تصمیم‌های امنیتیِ لایهٔ HTTP (کوکیِ نشست، Origin، CSRF، بدنهٔ سخت، نگاشتِ خطا) یک‌جا، بی‌I/O و با آزمونِ سخت ساخته شود، پیش از آنکه چیزی به `src/app` وصل شود.

## زمینه
handoff 0094 («گام بعد ۲»: ریشهٔ HTTP/کوکی)، ADR-0092 (هسته)، README هویت («کوکی/CSRF ساخته نشده»).

## ماژول و پوشه‌های مجاز
افزودن: `src/modules/identity-http/**`، `tooling/identity-http-*.test.ts`، `docs/adr/0096-identity-http.md`، این task و handoff 0095. ویرایشِ حداقلی: `src/modules/registry.ts` (یک ردیف)، `tooling/git-discipline.ts` (`HIGH_RISK_MODULES`)، `tooling/ci-tests.ts` (فقط کف)، `AGENTS.md`، `docs/known-pitfalls.md`، `docs/high-risk-areas.md`.

## ممنوع
`src/modules/identity/**` و سایر ماژول‌های هویت، `src/app/*`، `src/db/*`، `package.json`، تغییرِ هر تستِ موجود، وابستگیِ تازه، پایین‌آوردنِ کف، import مقدارِ زمان‌اجرا از `identity`.

## معیار پذیرش
- کوکی: ویژگی‌های سخت، توکنِ بدشکل هرگز سریال نمی‌شود، تکراری/بدشکل رد، پاک‌کردن با همان ویژگی‌ها.
- Origin شکست‌بسته (برابریِ دقیق، `Sec-Fetch-Site`)، JSON-فقط، بدنهٔ سخت؛ CSRFِ گره‌خورده به نشست با مقایسهٔ زمان‌ثابت.
- هیچ توکن/شماره/کد/متنِ استثنا در پاسخ/رویداد؛ پاسخ‌ها یخ‌زده؛ هرگز پرتاب نمی‌کند.
- با سرویسِ واقعیِ identity: ورود ← API ← خروج، چرخش، CSRFِ بین‌نشستی، مستأجر، بی‌کاری.

## تحویل
کد + آزمون + ADR + README + یادداشت تحویل ۰۰۹۵؛ پچ و bundle با SHA-256 در Gofile.
