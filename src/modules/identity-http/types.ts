/**
 * نوع‌ها و پورت‌های identity-http (ADR-0096). این ماژول فقط **نوع** از identity می‌گیرد (`import type`)؛
 * هیچ مقدارِ زمان‌اجرایی از آن نمی‌خواند، پس تصمیم‌های امنیتیِ سرویس (OTP، نشست، مستأجر) اینجا کپی نمی‌شوند.
 */
import type { Authenticated, Clock, CryptoPort, IdentityErrorCode, IdentityResult, IdentityService, LoginResult, OtpRequested } from "@/modules/identity";

export type { Authenticated, Clock, CryptoPort, IdentityResult, IdentityService, LoginResult, OtpRequested };

/** هر چیزی که `get(name)` داشته باشد (Headers وب، Next، نمونهٔ ساختگی). */
export type HeaderBag = Readonly<{ get: (name: string) => string | null }>;

/** ورودیِ فریم‌ورک‌-مستقل: متد (با حروفِ بزرگ)، سرایندها و بدنهٔ **از‌پیش‌پارس‌شدهٔ** JSON (سقفِ حجمِ بدنه با فراخواننده است). */
export type HttpRequestInput = Readonly<{ method: string; headers: HeaderBag; body?: unknown }>;

export type HttpErrorCode = IdentityErrorCode | "INVALID_REQUEST" | "METHOD_NOT_ALLOWED" | "UNSUPPORTED_MEDIA_TYPE" | "ORIGIN_REJECTED" | "CSRF_REJECTED";

export type HttpBody = Readonly<Record<string, unknown>>;

/** پاسخِ فریم‌ورک‌-مستقل. `setCookie` فهرست است (هر کوکی یک سرایندِ جدا؛ هرگز با ویرگول ادغام نشود). */
export type HttpResponse = Readonly<{
  status: number;
  headers: Readonly<Record<string, string>>;
  setCookie: readonly string[];
  body: HttpBody;
}>;

export type HttpConfig = Readonly<{
  csrfSecret: string;
  allowedOrigins: readonly string[];
  secure: boolean;
  sameSite: "Lax" | "Strict";
}>;

export type HttpConfigResult = Readonly<{ ok: true; value: HttpConfig }> | Readonly<{ ok: false; issues: readonly string[] }>;

/** رویدادِ بسته و بی‌نشت (بدونِ توکن/کوکی/مبدأ/شماره): فقط نوع و دلیلِ کوتاهِ ثابت. */
export type HttpEvent = Readonly<{
  type: "http.origin-rejected" | "http.csrf-rejected" | "http.cookie-invalid" | "http.bad-request" | "http.login-rotated";
  reason?: string;
}>;

export type AuthenticatedRequest = Readonly<
  { ok: true; userId: string; principal: Authenticated["principal"] } | { ok: false; response: HttpResponse }
>;

export type IdentityHttp = Readonly<{
  /** نام (و در نتیجه حالتِ امن) کوکیِ نشست برای مستندات/آزمون. */
  cookieName: string;
  /** POST: `{phone}` ⇒ پیامکِ کد. */
  requestOtp: (req: HttpRequestInput) => Promise<HttpResponse>;
  /** POST: `{phone, code}` ⇒ کوکیِ نشست (HttpOnly) + نشانهٔ CSRF در بدنه؛ توکنِ نشست هرگز در بدنه نیست. */
  verifyOtp: (req: HttpRequestInput) => Promise<HttpResponse>;
  /** GET: نشستِ کنونی (+ نشانهٔ CSRF). نشستِ مرده/بدشکل ⇒ ۴۰۱ و پاک‌کردنِ کوکی. */
  session: (req: HttpRequestInput, opts?: Readonly<{ tenantId?: unknown }>) => Promise<HttpResponse>;
  /** POST: ابطالِ نشستِ کنونی (نیازمندِ Origin و CSRF). ناکامیِ ابطال کوکی را پاک نمی‌کند. */
  logout: (req: HttpRequestInput) => Promise<HttpResponse>;
  /** POST: ابطالِ همهٔ نشست‌های کاربرِ کنونی. */
  logoutEverywhere: (req: HttpRequestInput) => Promise<HttpResponse>;
  /** برای مسیرهای دیگرِ API: احرازِ کوکی؛ برای متدِ ناامن Origin و CSRF هم **اجباری** است. */
  authenticateRequest: (req: HttpRequestInput, opts?: Readonly<{ tenantId?: unknown }>) => Promise<AuthenticatedRequest>;
}>;

export type IdentityHttpOptions = Readonly<{
  config: unknown;
  identity: IdentityService;
  crypto: CryptoPort;
  clock: Clock;
  onEvent?: (event: HttpEvent) => void;
}>;
