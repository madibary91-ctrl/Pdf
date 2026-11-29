# identity-http (لایهٔ ۵ · بی‌I/O: ساعت/رمزنگاری/سرویس تزریق می‌شوند · 🔴 بازبینی انسانیِ اجباری: مالک امنیت) — برش ۰۰۹۵ (برش ۵ از ۷ی هویت)

**هدف:** هستهٔ HTTPِ هویت، فریم‌ورک‌-مستقل، روی `IdentityService`: کوکیِ نشستِ سخت‌شده، سیاستِ **Origin**، **CSRF**ِ گره‌خورده به نشست، بدنهٔ سختِ JSON و نگاشتِ بستهٔ خطا به وضعیتِ HTTP.
**قاعده:** رد به‌طورِ پیش‌فرض و شکست‌بسته؛ هرگز نمی‌پرتابد؛ هرگز توکن/شماره/کد/متنِ استثنا را بازتاب نمی‌دهد. تصمیم‌ها: `docs/adr/0096-identity-http.md`.
**وابستگی:** فقط `identity` و آن هم **فقط `import type`** (هیچ مقدارِ زمان‌اجرایی؛ تصمیم‌های OTP/نشست/مستأجر کپی نشده‌اند).

> ⚠️ **هنوز به `src/app` وصل نیست** (`planned`): ریشهٔ I/O (سرویس + ذخیرهٔ PG + پیامک + `Response` نکست)، محدودکنندهٔ نرخِ IP و آداپتورِ پیامک برشِ بعد است. بازبینیِ مالک امنیت انجام نشده.

## رابط
```ts
import { createIdentityHttp } from "@/modules/identity-http";
const made = createIdentityHttp({
  config: { csrfSecret, allowedOrigins: ["https://app.example.ir"] /*, secure, sameSite */ },
  identity,   // IdentityService (از createIdentityService)
  crypto, clock, /* onEvent */
});                                   // Result؛ هرگز نمی‌پرتابد
const http = made.value;
// هر متد: ({ method, headers: { get(name) }, body? /* JSONِ پارس‌شده */ }) ⇒ { status, headers, setCookie: string[], body }
await http.requestOtp(req);          // POST {phone}
await http.verifyOtp(req);           // POST {phone, code} ⇒ Set-Cookie + body.csrfToken
await http.session(req, { tenantId }); // GET ⇒ { userId, principal, csrfToken }
await http.logout(req);              // POST (Origin + CSRF)
await http.logoutEverywhere(req);    // POST (Origin + CSRF)
const a = await http.authenticateRequest(req, { tenantId });   // برای بقیهٔ API: a.ok ? {userId, principal} : a.response
```
هر `Set-Cookie` یک سرایندِ جداست (`setCookie` آرایه است؛ با ویرگول ادغام نکنید). همهٔ پاسخ‌ها `Cache-Control: no-store`، `X-Content-Type-Options: nosniff`، `Vary: Cookie, Origin`.

## قواعد
- **کوکی:** `__Host-sid=<توکن ۴۳نویسه>; Max-Age=N; Path=/; HttpOnly; Secure; SameSite=Lax` (حالتِ امن). بی‌`Domain` ⇒ زیردامنه نمی‌تواند بنویسد. `SameSite=None` هرگز؛ `Strict` با پیکربندی. حالتِ توسعهٔ `secure:false` نامِ `sid` و بی‌`Secure` است و فقط برای مبدأ‌های `http://localhost|127.0.0.1|[::1]` پذیرفته می‌شود. `Max-Age` از انقضای مطلقِ نشست محاسبه، به ثانیه گرد‌شده به پایین و حداکثر ۳۱ روز است (کوکی زودتر از نشست می‌میرد، نه دیرتر).
- **خواندنِ کوکی:** دو کوکیِ هم‌نام ⇒ `duplicate` ⇒ رد؛ مقدارِ بدشکل/سرایندِ بیش از ۸۱۹۲ نویسه ⇒ رد. نشستِ بدشکل/مرده ⇒ ۴۰۱ + **پاک‌کردنِ کوکی**؛ ناکامیِ ذخیره/مستأجر (۵۰۰/۴۰۳) کوکی را نگه می‌دارد.
- **Origin (متدهای غیر از GET/HEAD):** `Origin` الزامی و **برابرِ دقیق** با یکی از `allowedOrigins` (کانونی: `https://host[:port]`، بی‌wildcard/مسیر/اسلش/حروفِ بزرگ/درگاهِ پیش‌فرض)؛ `Sec-Fetch-Site` اگر باشد باید `same-origin` باشد (`same-site` هم رد)؛ `Referer` پشتیبان **نیست**. متدِ ناشناخته/حروفِ کوچک ناامن است.
- **JSON-فقط:** `requestOtp`/`verifyOtp` به `Content-Type: application/json` نیاز دارند (فرمِ HTML نمی‌تواند پست کند)؛ بدنه باید شیءِ ساده با **دقیقاً** کلیدهای مجاز و مقدارِ رشته‌ایِ کران‌دار باشد.
- **CSRF:** `HMAC(csrfSecret, "csrf.v1|"+توکنِ نشست)` (۶۴ هگز) در `body.csrfToken` می‌آید و در سرایندِ `x-csrf-token` برمی‌گردد؛ زمان‌ثابت سنجیده می‌شود. `csrfSecret` **جدا** از رازِ identity است.
- **ترتیب (متدِ ناامن):** متد ← Origin ← Content-Type ← بدنه ← کوکی ← CSRF ← سرویس؛ درخواستِ جعلی پیش از هر خواندنِ ذخیره رد می‌شود.
- **چرخشِ نشست:** ورودِ موفق با کوکیِ معتبرِ دیگر ⇒ نشستِ پیشین ابطال می‌شود (بهترین‌تلاش؛ شکستش پاسخ را عوض نمی‌کند).
- **خروج:** بی‌نشستِ معتبر ⇒ ۲۰۰ (ایدمپوتنت) و پاک‌کردن؛ ابطالِ ناموفق (۵۰۰) کوکی را **نگه می‌دارد** تا کاربر دوباره تلاش کند.
- **مرز با سرویس:** خطای سرویس فقط با ویژگی‌های **خودی** و فیلدهای بسته (`code/message/retryable/retryAfterMs/remainingAttempts`) بازتاب می‌شود؛ `issues` و هر چیزِ دیگر نه؛ کدِ ناشناخته/`INVALID_CONFIG`/ساختارِ بدشکل ⇒ ۵۰۰ ثابت.

## جدولِ وضعیت
| کد | وضعیت | یادداشت |
|---|---|---|
| `INVALID_PHONE` | 400 | شمارهٔ بدشکل |
| `INVALID_REQUEST` | 400 | بدنه/ورودیِ بدشکل |
| `INVALID_CODE` | 401 | با `remainingAttempts` |
| `CODE_EXPIRED` | 401 | |
| `UNAUTHENTICATED` | 401 | نشستِ مرده ⇒ پاک‌کردنِ کوکی |
| `FORBIDDEN` | 403 | مستأجر/نقش؛ کوکی می‌ماند |
| `ORIGIN_REJECTED` | 403 | |
| `CSRF_REJECTED` | 403 | |
| `METHOD_NOT_ALLOWED` | 405 | با `Allow` |
| `CONFLICT` | 409 | |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | |
| `TOO_MANY_ATTEMPTS` | 429 | |
| `RATE_LIMITED` | 429 | با `Retry-After` (ثانیه، ۱ تا ۸۶۴۰۰) |
| `INTERNAL_ERROR` | 500 | پیامِ ثابت |
| `INVALID_CONFIG` | 500 | هرگز از سرویس بازتاب نمی‌شود |
| `SMS_UNAVAILABLE` | 503 | |

## محدودیت‌های شناخته‌شده (صادقانه)
- **کلاینتِ غیرمرورگر** (دسکتاپ، اسکریپت) `Origin` نمی‌فرستد ⇒ برای متدِ ناامن رد می‌شود؛ مسیرِ احرازِ آن‌ها باید جدا طراحی شود (برشِ بعد).
- **محدودکنندهٔ IP/دستگاه نیست:** سقفِ نرخ فقط per-phone در identity است؛ حملهٔ پراکنده روی شماره‌های زیاد و هزینهٔ پیامک بدونِ آن باز می‌ماند.
- **ریشهٔ HTTP/وصل به نکست نیست:** پارسِ بدنه با سقفِ حجم، `Response` و خواندنِ `Headers` کارِ فراخواننده است؛ `headers.get("cookie")` باید همهٔ سرایندهای `Cookie` را (HTTP/2) با `; ` یکی کرده باشد.
- **نشانهٔ CSRF به ازای نشست ثابت است** (نه به ازای درخواست)؛ در برابر XSS که بدنهٔ `/session` را می‌خواند حفاظتی نیست (XSS هر حالتی را می‌شکند).
- ورودِ «ورودِ جعلی» (login CSRF) با Origin بسته می‌شود، نه با نشانه (پیش از نشست نشانه‌ای نیست).
- `Max-Age` از ساعتِ تزریقی و `expiresAt`ِ سرویس است؛ رانشِ ساعتِ سرور و مرورگر روی کوکی اثر دارد ولی اعتبارِ نشست را سرور تعیین می‌کند.
- زمانِ پاسخِ «کوکیِ نامعتبر» و «نشستِ نامعتبر» یکسان‌سازی نشده است.

## آزمون
`config`، `cookie` (متنِ دقیقِ سرایند، تزریق، تکراری، سقف‌ها)، `csrf` (جعل، تک‌بیت، رمزنگاریِ خراب)، `origin` (جدولِ بزرگِ مبدأ/متد/Content-Type)، `http` (هر نقطهٔ ورود: دروازه، بدنه، نگاشتِ خطا، چرخش، پاک‌کردنِ کوکی، بی‌نشت، ناظرِ پرتاب‌کننده)، `purity` (نگهبانِ منبع)؛ و در `tooling/`: `identity-http-e2e.test.ts` (سرویسِ واقعیِ identity: ورود ← API ← خروج، چرخش، CSRFِ بین‌نشستی، مستأجر، بی‌کاری، بی‌نشت، همسانیِ قالبِ توکن و کدهای خطا) و `identity-http-source.test.ts`.
