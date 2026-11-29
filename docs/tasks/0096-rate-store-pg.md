# rate-store-pg — ذخیرهٔ مشترکِ PostgreSQL برای محدودکنندهٔ نرخ (برش ۸ از ۸)

## هدف (یک جمله)
پیاده‌سازیِ ماندگار و چندنمونه‌ایِ پورتِ `RateStore` روی PostgreSQL (CASِ یک‌دستوریِ اتمیک، شکست‌بسته، بی‌نشتِ IP) پیش از آنکه routeهای ورود به برنامه وصل شوند.

## زمینه
handoff 0097 («گام بعد ۳»)، ADR-0098 (محدودیت‌ها: ذخیرهٔ مشترک)، ADR-0099.

## ماژول و پوشه‌های مجاز
افزودن: `src/modules/rate-store-pg/**`، `tooling/rate-store-pg-*.test.ts`، `docs/adr/0099-rate-store-pg.md`، این task و handoff 0098. ویرایشِ حداقلی: `src/modules/registry.ts` (یک ردیف)، `tooling/git-discipline.ts` (`HIGH_RISK_MODULES`)، `tooling/ci-tests.ts` (فقط کف)، `AGENTS.md`، `docs/known-pitfalls.md`، `docs/high-risk-areas.md`.

## ممنوع
`src/modules/identity*/**`، `src/app/*`، `src/db/*`، `package.json`، تغییرِ هر تستِ موجود، وابستگیِ تازه، پایین‌آوردنِ کف، import از ماژولِ دیگر، ذکرِ نامِ ماژول‌های `identity-*` در `.ts`های محصولِ ماژول، `CREATE SCHEMA`.

## معیار پذیرش
- قراردادِ `read`/`swap` عیناً مثلِ ذخیرهٔ حافظه (آزمونِ هم‌ارزیِ دنبالهٔ تصادفی)؛ زیرِ رقابتِ هم‌زمان دقیقاً یک برنده و بی‌گم‌شدنِ افزایش.
- دو نمونه با استخرِ جدا یک سطلِ محدودکنندهٔ واقعی را مشترک می‌شمارند و ری‌استارت سقف را صفر نمی‌کند؛ هرگز بیش از `burst` مجاز نمی‌شود.
- هر خطا ⇒ پرتابِ ثابت بی‌IP/SQL؛ محدودکننده ⇒ `unavailable`.
- مهاجرتِ دفتردار/checksum‌دار، نگهبانِ آمادگی، تریگرِ ضدِ TRUNCATE، نوشتنِ بسته در جلسهٔ ناامن، نقشِ کمترین‌امتیاز با بلوکِ README.

## تحویل
کد + آزمون + ADR + README + یادداشت تحویل ۰۰۹۸؛ پچ و bundle با SHA-256 در Gofile.
