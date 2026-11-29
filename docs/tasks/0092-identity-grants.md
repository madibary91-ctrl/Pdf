# identity-grants — CLIِ حقوقِ نقشِ برنامهٔ هویت (برش ۴ از ۷)

## هدف (یک جمله)
حقوقِ نقشِ زمانِ اجرای هویت با فرمانِ رسمی چاپ، اعمال و راستی‌آزمایی شود (جدولی و **ستونی**)، با کدِ خروجِ بسته و گزارشِ بی‌نشت، و با بلوکِ `GRANT`ِ مستندِ آداپتور یکی بماند.

## زمینه
handoff 0093 («گام بعد ۱»)، ADR-0093 (بلوکِ GRANT)، ADR-0094، الگوی `tool-policy-grants` (ADR-0081).

## ماژول و پوشه‌های مجاز
افزودن: `src/modules/identity-grants/**`، `tooling/cli/identity-grants.ts`، `tooling/cli/identity-grants-pg.ts`، `tooling/identity-grants-*.test.ts`، `docs/adr/0095-identity-grants.md`، `docs/runbooks/identity-grants.md`. ویرایشِ حداقلی: `src/modules/registry.ts` (یک ردیف)، `tooling/git-discipline.ts` (`HIGH_RISK_MODULES`)، `tooling/ci-tests.ts` (فقط کف)، `package.json` (فقط اسکریپتِ `identity:grants`)، `AGENTS.md`، `docs/known-pitfalls.md`، `docs/high-risk-areas.md`، `src/modules/identity-store-pg/README.md` (یک سطرِ محدودیت‌ها).

## ممنوع
`src/modules/identity/**`، `src/modules/identity-store-pg/**` (جز همان یک سطرِ README)، `identity-migrate`، `tool-policy-grants`، `grants-pg.ts`، `shared-types`، `src/db/*`، `src/app/*`، تغییرِ هر تستِ موجود، وابستگیِ تازه، پایین‌آوردنِ کف.

## معیار پذیرش
- `plan` بی‌اتصال؛ `verify` فقط‌خواندنی و حقِ زیاد = خطا؛ `apply` بی‌نوشتن پیش از اطمینان، خواندنِ دوباره، همگرا و idempotent.
- حقِ ستونی (`UPDATE` فقط ستون‌های CAS) و دنبالهٔ ستونِ هویت سنجیده شود؛ نقشِ خطرناک/مالک ⇒ ۸.
- روی PostgreSQLِ واقعی: کفایت، ضرورتِ هر حق، دقتِ هر حقِ زیادی (جدولی/ستونی/شِما/PUBLIC/عضویت)، همارزیِ نقشِ README با نقشِ apply، apply هم‌زمان.
- فرایندِ واقعی `npm run identity:grants`: stdout یک‌خطی، stderr خالی، کدِ خروج.

## تحویل
کد + آزمون + ADR + راهنما + یادداشت تحویل ۰۰۹۴؛ پچ و bundle با SHA-256.
