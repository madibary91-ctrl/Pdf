# identity-web — آداپتورِ وبِ هویت (برش ۶ از ۷)

**یک جمله:** `Request` استانداردِ وب را به ورودیِ هستهٔ HTTPِ هویت و خروجیِ هسته را به `Response` ترجمه می‌کند، با سقفِ **بایتِ واقعیِ** بدنه؛ هیچ تصمیمِ امنیتی‌ای (کوکی، Origin، CSRF، شکلِ بدنه، نگاشتِ خطا) را تکرار نمی‌کند.

## استفاده (برشِ بعد، در `src/app/api/auth/*/route.ts`)
```ts
const core = createIdentityHttp({ config, identity, crypto, clock });   // ADR-0096
const web = createIdentityWeb({ http: core.value, maxBodyBytes: 1024 }); // ADR-0097
export const POST = web.value.requestOtp;       // یا verifyOtp / logout / logoutEverywhere
export const GET = web.value.session;
// مسیرهای دیگرِ API:
const a = await web.value.authenticate(request);
if (!a.ok) return a.response;                  // Response آماده (۴۰۱ + پاک‌کردنِ کوکی / ۴۰۳ / ...)
```
`createIdentityWeb` نتیجهٔ `{ok:true,value}` یا `{ok:false,issues}` می‌دهد (کلیدِ ناشناخته، `maxBodyBytes` بیرون از ۱۲۸..۱۶۳۸۴، تابعِ ناقص ⇒ رد).

## رفتار
| مورد | رفتار |
|---|---|
| بدنه | فقط در `requestOtp`/`verifyOtp` و **فقط** وقتی متد دقیقاً `POST` و هر دو سرایندِ `Origin` و `Content-Type` آمده باشند خوانده می‌شود؛ وگرنه `body` نیست و هسته با ۴۰۵/۴۰۳/۴۱۵ ردش می‌کند (ترتیبِ ADR-0096 دست‌نخورده؛ درخواستِ جعلیِ بی‌Origin هرگز خوانده نمی‌شود) |
| سقف | شمارشِ بایت‌های جریان (پیش‌فرض ۱۰۲۴)؛ `Content-Length` بزرگ‌تر ⇒ ردِ زودهنگام بی‌خواندن؛ chunked/Content-Length دروغ هم از سقف رد نمی‌شود؛ با عبور، جریان لغو می‌شود ⇒ `PAYLOAD_TOO_LARGE` ۴۱۳ بی‌فراخوانیِ هسته |
| رمزگشایی | UTF-8 سخت (بایتِ نامعتبر رد)، BOM رد (RFC 8259)، فقط `JSON.parse` |
| بدنهٔ ناخوانا/ناپارس‌پذیر | `body` نمی‌رسد ⇒ همان ۴۰۰ِ هسته با همان پیام |
| `session` / `logout` / `logoutEverywhere` / `authenticate` | هرگز بدنه نمی‌خوانند |
| `Set-Cookie` | هر کوکی یک سرایندِ جدا (`append`)؛ `getSetCookie()` فهرست را درست می‌دهد |
| پاسخِ نامعتبرِ هسته | وضعیتِ خارج از ۲۰۰..۵۹۹ یا ۲۰۴/۲۰۵/۳۰۴، نامِ/مقدارِ سرایندِ نامعتبر یا دارای نویسهٔ کنترلی، `set-cookie` در سرایندهای عادی، کوکیِ تهی/بلندتر از ۴۰۹۶/دارای نویسهٔ کنترلی، بدنهٔ ناسریال‌شدنی ⇒ **کلِ پاسخ** ۵۰۰ ثابت بی‌هیچ کوکی |
| `tenantOf(request)` | اختیاری؛ `undefined` ⇒ بی‌مستأجر؛ پرتاب ⇒ ۵۰۰ (هرگز بی‌مستأجر ادامه نمی‌دهد) |
| خطا | هیچ مسیری نمی‌پرتابد؛ استثنا ⇒ ۵۰۰ ثابت؛ ورودیِ غیر-`Request` ⇒ ۴۰۰ |
| رویدادها | فقط `{type}`: `web.body-too-large`، `web.body-unreadable`، `web.response-invalid`، `web.handler-failed`، `web.tenant-resolver-failed` |

وضعیت‌های تازهٔ این لایه: `PAYLOAD_TOO_LARGE` ۴۱۳ و `INVALID_REQUEST` ۴۰۰ و `INTERNAL_ERROR` ۵۰۰ (پیام‌های ۴۰۰/۵۰۰ با هسته یکی است؛ آزمونِ tooling قفلش می‌کند). کدهای دیگر (۴۰۱/۴۰۳/۴۰۵/۴۱۵/۴۲۹/…) از هسته می‌آید و `README`ِ هسته مرجع است.

## پورتِ ساختاری، نه import
این ماژول از هیچ ماژولِ دیگری import نمی‌کند. `CoreHttp` (در `types.ts`) شش تابعِ هستهٔ HTTPِ هویت را به‌صورتِ ساختاری می‌گوید و `createIdentityWeb<P>` نوعِ `principal` را از هستهٔ واقعی می‌گیرد. سازگاری با هستهٔ واقعی را `tsc` روی `tooling/identity-web-e2e.test.ts` (و اجرای همان آزمون) قفل می‌کند؛ اگر امضای هسته عوض شود `tsc` قرمز می‌شود. (دلیلِ این انتخاب: ADR-0097 بند ۱.)

## محدودیت‌های شناخته‌شده (صادقانه)
1. به `src/app` وصل نیست؛ routeها، `createNodeCrypto`/ساعت/ذخیرهٔ PG و پیامک برشِ بعد است.
2. **مهلتِ کندخوانی (slowloris)** نیست: تایمر/`Date` ممنوع است؛ مهلتِ خواندنِ بدنه با لایهٔ پلتفرم/سرور (یا `request.signal`) است.
3. محدودکنندهٔ نرخِ IP/دستگاه نیست (برشِ جدا).
4. کلیدِ تکراریِ JSON (`{"phone":"a","phone":"b"}`) را `JSON.parse` به «آخری» می‌برد؛ چون پس از این هیچ تجزیه‌گرِ دومی نیست، اختلافِ تجزیه‌گر رخ نمی‌دهد.
5. با سقفِ پیش‌فرض ۱۰۲۴ و حدِ ۶۴/۱۶ نویسه در هسته، حتی `\uXXXX`ِ کامل (۶ بایت به‌ازای نویسه) در سقف می‌گنجد؛ اگر کلیدهای بدنه گسترش یابند سقف باید بازنگری شود.
6. رفتارِ واقعیِ مرورگر (`__Host-`/`SameSite`) و HTTP/2 با چند سرایندِ `Cookie` آزموده نشده است.
