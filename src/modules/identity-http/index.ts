/**
 * رابط عمومی identity-http (هستهٔ HTTPِ هویت: کوکیِ نشست، Origin، CSRF؛ ADR-0096، برش ۵ از ۷ی identity).
 * هر چیز دیگرِ این پوشه داخلی است. به `src/app` وصل نیست؛ ریشهٔ I/O (برشِ بعد) سرویس/ساعت/رمزنگاری را می‌دهد.
 */
export { createIdentityHttp } from "./http";
export type { CreateResult } from "./http";
export { resolveHttpConfig, HTTP_LIMITS } from "./config";
export { CSRF_HEADER } from "./csrf";
export { SECURE_COOKIE_NAME, PLAIN_COOKIE_NAME } from "./cookie";
export type {
  AuthenticatedRequest,
  HeaderBag,
  HttpBody,
  HttpConfig,
  HttpErrorCode,
  HttpEvent,
  HttpRequestInput,
  HttpResponse,
  IdentityHttp,
  IdentityHttpOptions,
} from "./types";
