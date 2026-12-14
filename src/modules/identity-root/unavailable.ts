/** پاسخ و فرستندهٔ شکست‌بسته (ADR-0111). بی‌import و بی‌حالت. */

/** فرستندهٔ پیامکِ شکست‌بسته: هرگز نمی‌فرستد و هرگز کد را نمی‌بیند-نگه نمی‌دارد ⇒ سرویسِ هویت «در دسترس نیست» می‌دهد. */
export function createUnavailableSms(): Readonly<{ sendOtp: (input: Readonly<{ phone: string; code: string; ttlSeconds: number }>) => Promise<Readonly<{ ok: boolean }>> }> {
  return Object.freeze({ sendOtp: async (): Promise<Readonly<{ ok: boolean }>> => Object.freeze({ ok: false }) });
}

export const UNAVAILABLE_BODY = Object.freeze({
  ok: false,
  error: Object.freeze({ code: "AUTH_UNAVAILABLE", message: "سرویس ورود موقتاً در دسترس نیست؛ بعداً دوباره تلاش کنید.", retryable: true }),
});

/** ۵۰۳ ثابت: بی‌`Set-Cookie` (خطای زیرساخت نشستِ کاربر را پاک نمی‌کند)، بی‌بازتابِ ورودی و بی‌جزئیاتِ علت. */
export function unavailableResponse(retryAfterSec: number): Response {
  const sec = Number.isFinite(retryAfterSec) ? Math.min(Math.max(Math.ceil(retryAfterSec), 1), 300) : 5;
  return new Response(JSON.stringify(UNAVAILABLE_BODY), {
    status: 503,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      pragma: "no-cache",
      "retry-after": String(sec),
      "x-content-type-options": "nosniff",
    },
  });
}
