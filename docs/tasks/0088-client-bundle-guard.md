# client-bundle-guard — نگهبانِ گذرای بستهٔ مرورگر

## هدف (یک جمله)
هر فایلِ `"use client"` با گرافِ importِ **گذرا**ش بررسی شود تا پایگاه، `node:*`، ماژولِ `pure:false` و پکیجِ ناشناخته به بستهٔ مرورگر نرسد.

## زمینه
ADR-0090 بند ۵ فقط قفلِ سورسِ مستقیمِ هر صفحه را داشت. ADR-0091.

## ماژول و پوشه‌های مجاز
افزودن: `tooling/client-bundle.ts`، `tooling/client-bundle.test.ts`، `tooling/client-bundle.repo.test.ts`، `docs/adr/0091-client-bundle-guard.md`. ویرایشِ حداقلی: `tooling/ci-tests.ts` (فقط کف)، `AGENTS.md` (یک سطر)، `docs/known-pitfalls.md` (یک ردیف).

## ممنوع
`src/*` (از جمله `src/modules/*`، `registry.ts`، `src/db/*`)، هر تستِ موجود، وابستگیِ تازه، تغییرِ `package.json`، پایین‌آوردنِ کف.

## قرارداد
بدونِ تغییرِ قرارداد. `analyzeClientGraph(files, policy)`، `checkClientBundle(files, policy) → Leak[]`، `policyFromRegistry(MODULES)`، `listImports`، `isClientEntry`، `resolveImport`.

## معیار پذیرش
- مخزنِ فعلی ۰ تخلف دارد و ورودی‌های کلاینتش با تشخیصِ مستقل یکی است.
- نشتِ مستقیم/گذرا/ماژولِ ناپاک/پکیجِ ناشناخته/importِ حل‌ناشدنی/`import(expr)` همه گرفته می‌شوند؛ `import type` و کامنت نه.
- جهش‌های تزریق‌شده روی گرافِ واقعی (هر ورودی، هر فایلِ دسترس‌پذیر، هر ماژولِ ناپاکِ موجود) همه گرفته می‌شوند.

## تست‌های مورد انتظار
واحد (۱۹۹) + مخزنِ واقعی و جهش (۱۶۰) = ۳۵۹.

## خارج از کار
تحلیلِ props سریال‌شده، `process.env`، آزمونِ مرورگری، tree-shaking، CLI/اسکریپتِ npm، تغییرِ `src/`.

## وابستگی‌ها
0087 `citations-answer-audit` (done).

## فایل‌های مرجع برای خواندن
`docs/adr/0090-citations-answer-audit.md` (بند ۵)، `tooling/boundaries.ts`.
