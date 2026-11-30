# architecture-map-guard — نگهبانِ تطبیقِ `ARCHITECTURE.md` با مخزن

## هدف (یک جمله)
سندِ `ARCHITECTURE.md` اگر با registry، پوشه‌ها، importهای واقعی، ADRها، تحویل/taskها، کفِ دروازه یا اتصالِ زمان‌اجرا نخواند، CI قرمز شود و پیام بگوید کدام سطر/عدد را اصلاح کنند.

## زمینه (حداکثر چند خط)
بدهیِ ۱۰ در بخش ۹.۲ سندِ ADR-0101 و «گام بعد ۲» در handoff 0100: نقشه بی‌نگهبان است و کهنه می‌شود. ADR-0102. پیش‌ازنوشتن، سند با اسکریپتِ یک‌بارمصرف سنجیده شد و با مخزن می‌خواند.

## ماژول و پوشه‌های مجاز
افزودن: `tooling/architecture-map.ts`، `tooling/architecture-map-facts.ts`، `tooling/architecture-map.test.ts`، `tooling/architecture-map.repo.test.ts`، `docs/adr/0102-architecture-map-guard.md`، این task، handoff 0101. ویرایش: `ARCHITECTURE.md` (همگام‌سازی)، `tooling/ci-tests.ts` (فقط عددِ کف)، یک سطر در `AGENTS.md`.

## ممنوع
`src/**`، `registry.ts`، `package.json`، هر آزمونِ موجود، ویرایشِ ADR/handoff/task قبلی، و هر تغییر برای محدودیت‌های محیطیِ ویندوز (`ERR_IPC_CHANNEL_CLOSED`، `gate-floor.test.ts`، `schema-ensure-key-parity`).

## قرارداد
`checkArchitectureMap(markdown, facts): Finding[]` (خالص)؛ `readArchitectureFacts(root): ArchitectureFacts` (تنها I/O). قاعده‌ها و دامنهٔ سنجش: ADR-0102 بندِ ۲.

## معیار پذیرش
- `ARCHITECTURE.md` فعلی صفر یافته دارد.
- هر قاعده با دست‌کم یک جهشِ خالص و (برای قاعده‌های اصلی) یک جهشِ روی سندِ واقعی ثابت شده است؛ جهشِ بی‌اثر شکست است.
- ردیف/سطرِ تجزیه‌نشدنی، بخشِ گم‌شده و سندِ خالی یافته‌اند (شکست‌بسته).
- هیچ آزمونِ موجود تغییر نکرده؛ کفِ دروازه به شمارِ دقیقِ جدید بالا رفته است.

## تست‌های مورد انتظار
عادی (سندِ سالم)، مرزی (یالِ نقطه‌چین، نام‌های پیشوندی، ارقامِ فارسی، «کفِ …» با/بی‌بک‌تیک)، خطا (هر قاعده)، تصادفیِ قطعی (حذفِ یک سطرِ معنادار همیشه یافته می‌دهد).

## خارج از کار
تولیدِ خودکارِ سند، شمارشِ «(N export)»، همگام‌سازیِ `status`ِ registry، سنجشِ متنِ خلاصهٔ ADRها، رندرِ Mermaid.

## وابستگی‌ها
ADR-0101 / task 0098 / handoff 0100.

## فایل‌های مرجع برای خواندن
`ARCHITECTURE.md` (بخش‌های ۰، ۳، ۴، ۵، ۸، ۱۰)، `tooling/client-bundle.ts` و `tooling/artifact-integrity.ts` (الگوی منطقِ خالص + آزمونِ زنده)، `tooling/boundaries.ts` (`extractImports`).

## بازبینی و ریسک
فقط `tooling/ci-tests.ts` (عددِ کف) در `HIGH_RISK` است ⇒ تگِ `pre-risk/20270113-architecture-map-guard` پیش از تغییر و `Risk-Tag` در کامیت (G8)؛ بقیه پرریسک نیست. بازبینیِ انسانیِ ADR-0102 و تغییرِ کف لازم است.

## تعریفِ «تمام شد»
آزمون‌های جدید و دروازهٔ کامل سبز، کف بالا رفته، سند و AGENTS.md روزآمد، یادداشتِ تحویل ۰۱۰۱، پچ و bundle در Gofile.
