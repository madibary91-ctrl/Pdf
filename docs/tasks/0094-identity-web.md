# identity-web — آداپتورِ وبِ هویت (برش ۶ از ۷)

## هدف (یک جمله)
ترجمهٔ `Request`↔هستهٔ HTTPِ هویت و هسته↔`Response` با سقفِ بایتِ واقعیِ بدنه و بی‌تکرارِ هیچ تصمیمِ امنیتی، پیش از آنکه چیزی به `src/app` وصل شود.

## زمینه
handoff 0095 («گام بعد ۱»: ریشهٔ I/O و routeها)، ADR-0096 (هسته؛ «سقفِ حجمِ بدنه کارِ ریشهٔ I/O است»).

## ماژول و پوشه‌های مجاز
افزودن: `src/modules/identity-web/**`، `tooling/identity-web-*.test.ts`، `docs/adr/0097-identity-web.md`، این task و handoff 0096. ویرایشِ حداقلی: `src/modules/registry.ts` (یک ردیف)، `tooling/git-discipline.ts` (`HIGH_RISK_MODULES`)، `tooling/ci-tests.ts` (فقط کف)، `AGENTS.md`، `docs/known-pitfalls.md`، `docs/high-risk-areas.md`.

## ممنوع
`src/modules/identity*/**` (جز ماژولِ تازه)، `src/app/*`، `src/db/*`، `package.json`، تغییرِ هر تستِ موجود (به‌ویژه `identity-http-source.test.ts`)، وابستگیِ تازه، پایین‌آوردنِ کف، import از ماژولِ دیگر، ذکرِ نامِ ماژولِ هسته در هر `.ts`ی زیرِ `src/`.

## معیار پذیرش
- سقفِ بایتِ واقعی از جریان (chunked، Content-Length دروغ، تکه‌های ریز، مرزِ دقیق)، لغوِ جریان، UTF-8 سخت، BOM رد.
- بدنه فقط برای POST با Origin و Content-Type و فقط در دو مسیرِ بدنه‌دار؛ مسیرهای دیگر هرگز.
- هر Set-Cookie یک سرایند؛ هر ناهنجاریِ پاسخ ⇒ ۵۰۰ بی‌کوکی؛ هرگز پرتاب؛ رویدادِ بی‌نشت.
- با هستهٔ واقعی و سرویسِ واقعیِ identity: ورود ← API ← خروج، چرخش، logoutEverywhere، مستأجر، ردهای پیش از هزینه (بی‌پیامک).
- سازگاریِ ساختاری با هسته با `tsc` قفل شود.

## تحویل
کد + آزمون + ADR + README + یادداشت تحویل ۰۰۹۶؛ پچ و bundle با SHA-256 در Gofile.
