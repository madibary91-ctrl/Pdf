# identity-root — ریشهٔ ترکیبِ تنبل و شکست‌بستهٔ هویت (برش ۲ از ۴ی اتصالِ `auth/*`)

**یک جمله:** `createIdentityRoot({...})` زنجیرهٔ env ← ذخیره ← سرویسِ هویت ← هستهٔ HTTP ← آداپتورِ وب را فقط در نخستین نیاز، یک‌بار و شکست‌بسته می‌سازد و دستگیره‌های آمادهٔ route می‌دهد که در ناکامیِ ریشه ۵۰۳ ثابتِ بی‌جزئیات برمی‌گردانند.

## استفاده (برشِ بعد، routeهای `auth/*`؛ اینجا فقط نمونه)
```ts
const made = createIdentityRoot({
  readEnv: () => process.env,                 // فقط ریشهٔ ترکیب process را می‌بیند
  resolveEnv: resolveAuthEnv,                 // ADR-0110
  openStore: () => createPgIdentityStore(drizzle(pool), { schema }).value,
  sms: createUnavailableSms(),                // صریح؛ تا آداپتورِ پیامک نیست
  crypto: createNodeCrypto(), clock: systemClock,
  factories: { identity: createIdentityService, http: createIdentityHttp, web: createIdentityWeb },
});
export const POST = made.value.handlers.requestOtp;   // route
```
ماژول به `process`/`Date`/`console`/شبکه/پایگاه دست نمی‌زند و از هیچ ماژولِ دیگر import نمی‌کند؛ سازگاریِ ساختاری با سازنده‌های واقعی را `tooling/identity-root-e2e.test.ts` (حافظه و PostgreSQL واقعی) با `tsc` و اجرا قفل می‌کند.

## رفتار
| موضوع | قاعده |
|---|---|
| تنبلی | ساختنِ ریشه هیچ پورتی را صدا نمی‌زند؛ `readEnv` تا نخستین `get()`/دستگیره خوانده نمی‌شود |
| تک‌پرواز | هم‌زمان‌ها یک ساخت را شریک‌اند؛ موفقیت ماندگار است (env/ساعت بعداً دوباره خوانده نمی‌شود) |
| شکست | مرحله‌دار: `env` · `store` · `identity` · `http` · `web` · `timeout` · `unexpected`؛ پرتاب/رد/`null`/شکلِ ناقص همه شکست‌اند؛ مرحله‌های بعدی صدا نمی‌خورند |
| حفظِ شکست | تا `failureTtlMs` (بازهٔ ۱۰۰۰..۳۰۰۰۰۰، پیش‌فرض ۵۰۰۰) شکست بی‌ساختِ تازه برمی‌گردد (پایگاه زیرِ بار نمی‌کوبد)؛ سپس خودکار بازتلاش (بی‌ریستارت)؛ ساعتِ برگشته/ناسالم ⇒ بازتلاش |
| مهلت | `buildTimeoutMs` (بازهٔ ۱۰۰..۱۲۰۰۰۰، پیش‌فرض ۱۵۰۰۰) ⇒ شکستِ `timeout`؛ ساختِ دیرکرده نه وضعیت را می‌نویسد و نه سرویسِ بی‌مصرف می‌سازد |
| خطا | فقط جملهٔ ثابتِ مرحله؛ برای `env` فقط خطوطِ `NAME: جمله` (≤ ۲۰، ≤ ۲۰۰ نویسه، تک‌خطی) از `resolveEnv` می‌ماند و بقیه دور ریخته می‌شود؛ هرگز متنِ استثنا/مقدارِ env |
| دستگیره‌ها | `requestOtp`/`verifyOtp`/`session`/`logout`/`logoutEverywhere`؛ ناکامیِ ریشه یا پرتابِ آداپتور ⇒ ۵۰۳ `AUTH_UNAVAILABLE` با `Retry-After`، بی‌`Set-Cookie` (خطای زیرساخت نشستِ کاربر را پاک نمی‌کند)، بی‌خواندنِ بدنه |
| `authenticate(request)` | برای بقیهٔ API؛ هرگز نمی‌پرتابد؛ ناکامی ⇒ `{ok:false,response:۵۰۳}` |
| `status()` | `idle`/`building`/`ready`/`failed`(+مرحله) برای پروبِ سلامت؛ ساخت را آغاز نمی‌کند |
| پیامک | `sms` **الزامی** است (پیش‌فرضِ ضمنی نیست)؛ `createUnavailableSms()` هرگز نمی‌فرستد ⇒ سرویسِ هویت «ناموجود» می‌دهد |
| رویدادها | `root.built` · `root.failed`(+مرحله) · `root.retry`؛ رویدادهای پایین‌دست با نامِ منبع به `onDownstreamEvent` می‌روند |

## محدودیت‌ها (صادقانه)
- به `src/app` وصل نیست؛ routeها، محدودکنندهٔ نرخ، استخرِ `@/db`ِ واقعی و آداپتورِ پیامک برشِ ۳ و ۴ است. بازبینیِ انسانی انجام نشده.
- ذخیره‌ای که پس از مهلت باز شد بسته نمی‌شود (پورتِ بستن نیست)؛ فقط کنار گذاشته می‌شود.
- `status()` و حالتِ تک‌نمونه روی **هر نمونهٔ ماژول** است؛ تک‌نمونگیِ سراسری (`globalThis`/HMR) کارِ ریشهٔ ترکیبِ `src/` است.
- شکستِ حفظ‌شده تا `failureTtlMs` یعنی پس از رفعِ خرابی تا چند ثانیه هنوز ۵۰۳ می‌آید.
