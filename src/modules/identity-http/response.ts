/** ساختِ پاسخ‌های بسته و بی‌نشت (ADR-0096): پیام‌ها ثابت‌اند و هیچ‌وقت ورودی/توکن/متنِ استثنا را بازتاب نمی‌دهند. */
import type { HttpBody, HttpErrorCode, HttpResponse } from "./types";

const OWN_MESSAGES = {
  INVALID_REQUEST: "درخواست نامعتبر است.",
  METHOD_NOT_ALLOWED: "روشِ درخواست مجاز نیست.",
  UNSUPPORTED_MEDIA_TYPE: "قالبِ درخواست باید JSON باشد.",
  ORIGIN_REJECTED: "مبدأِ درخواست مجاز نیست.",
  CSRF_REJECTED: "نشانهٔ امنیتیِ درخواست نامعتبر است؛ صفحه را دوباره بارگذاری کنید.",
  INTERNAL_ERROR: "خطای داخلی؛ بعداً دوباره تلاش کنید.",
} as const;

/** وضعیتِ HTTP برای هر کد؛ `Record` کامل ⇒ افزودنِ کدِ تازه به identity بدونِ نگاشت خطای تایپ می‌دهد. */
export const STATUS_OF: Readonly<Record<HttpErrorCode, number>> = Object.freeze({
  INVALID_CONFIG: 500,
  INVALID_PHONE: 400,
  INVALID_CODE: 401,
  CODE_EXPIRED: 401,
  TOO_MANY_ATTEMPTS: 429,
  RATE_LIMITED: 429,
  SMS_UNAVAILABLE: 503,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  CONFLICT: 409,
  INTERNAL_ERROR: 500,
  INVALID_REQUEST: 400,
  METHOD_NOT_ALLOWED: 405,
  UNSUPPORTED_MEDIA_TYPE: 415,
  ORIGIN_REJECTED: 403,
  CSRF_REJECTED: 403,
});

const BASE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  pragma: "no-cache",
  vary: "Cookie, Origin",
  "x-content-type-options": "nosniff",
});

export function respond(status: number, body: HttpBody, extra?: Readonly<{ setCookie?: readonly string[]; headers?: Readonly<Record<string, string>> }>): HttpResponse {
  return Object.freeze({
    status,
    headers: Object.freeze({ ...BASE_HEADERS, ...(extra?.headers ?? {}) }),
    setCookie: Object.freeze([...(extra?.setCookie ?? [])]),
    body: Object.freeze(body),
  });
}

/** خطای خودیِ این ماژول (پیام ثابت). */
export function ownError(code: keyof typeof OWN_MESSAGES, extra?: Readonly<{ setCookie?: readonly string[]; headers?: Readonly<Record<string, string>> }>): HttpResponse {
  const retryable = code === "INTERNAL_ERROR";
  return respond(STATUS_OF[code], { ok: false, error: Object.freeze({ code, message: OWN_MESSAGES[code], retryable }) }, extra);
}

/** فقط ویژگیِ **خودیِ** شیء (ارثِ پروتوتایپ نادیده؛ هم‌قاعده با identity/hex.ts `ownRecord`). */
export const ownField = (o: unknown, key: string): unknown =>
  typeof o === "object" && o !== null && Object.prototype.hasOwnProperty.call(o, key) ? (o as Record<string, unknown>)[key] : undefined;

const isSafeMs = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

/**
 * خطای identity ⇒ پاسخ. فقط فیلدهای بستهٔ `code/message/retryable/retryAfterMs/remainingAttempts` می‌روند (`issues` هرگز).
 * کدِ ناشناخته/بدشکل (ماژولِ نادرست) ⇒ `INTERNAL_ERROR`. `Retry-After` به ثانیه، ۱ تا ۸۶۴۰۰.
 */
export function fromIdentityError(error: unknown, extra?: Readonly<{ setCookie?: readonly string[] }>): HttpResponse {
  const code = ownField(error, "code");
  if (typeof code !== "string" || !Object.prototype.hasOwnProperty.call(STATUS_OF, code) || code === "INVALID_CONFIG") return ownError("INTERNAL_ERROR");
  const c = code as HttpErrorCode;
  const message = ownField(error, "message");
  const retryable = ownField(error, "retryable");
  if (typeof message !== "string" || typeof retryable !== "boolean") return ownError("INTERNAL_ERROR");
  const out: Record<string, unknown> = { code: c, message: message.slice(0, 200), retryable };
  const headers: Record<string, string> = {};
  const retryAfterMs = ownField(error, "retryAfterMs");
  if (isSafeMs(retryAfterMs)) {
    out["retryAfterMs"] = retryAfterMs;
    headers["retry-after"] = String(Math.min(86_400, Math.max(1, Math.ceil(retryAfterMs / 1000))));
  }
  const remaining = ownField(error, "remainingAttempts");
  if (typeof remaining === "number" && Number.isSafeInteger(remaining) && remaining >= 0) out["remainingAttempts"] = remaining;
  return respond(STATUS_OF[c], { ok: false, error: Object.freeze(out) }, { ...(extra ?? {}), headers });
}
