/**
 * نگهبانِ `Request→Response` (ADR-0098): پیش از هر کارِ دیگر (پیش از خواندنِ بدنه) نرخ را می‌سنجد؛ ردّ ⇒ ۴۲۹ با `Retry-After`،
 * ناتوانی (ذخیره/ساعت/موضوعِ نامعلوم) ⇒ ۵۰۳ ثابت — **هرگز** «ندانستم ⇒ بگذر». پاسخ‌ها بی‌کوکی و بی‌بازتابِ ورودی‌اند.
 * به هیچ ماژولِ دیگری import نمی‌دهد: دستگیره فقط `(Request)=>Promise<Response>` است.
 */
import type { CheckItem, Decision, HeaderReader, RateEvent, Result } from "./types";

export type Handler = (request: Request) => Promise<Response>;

export type GuardConfig = Readonly<{
  limiter: Readonly<{ checkAll: (items: readonly CheckItem[]) => Promise<Decision> }>;
  /** موردهای سنجش برای این درخواست؛ `null`/پرتاب ⇒ ۵۰۳ (کلاینت ناشناخته نباید بی‌محدودیت بماند). */
  subjectsOf: (request: Request) => readonly CheckItem[] | null;
  onEvent?: (event: RateEvent) => void;
}>;

const MESSAGES = Object.freeze({
  RATE_LIMITED: "تعداد درخواست‌ها زیاد است؛ کمی بعد دوباره تلاش کنید.",
  RATE_LIMIT_UNAVAILABLE: "سرویس موقتاً در دسترس نیست؛ بعداً دوباره تلاش کنید.",
});
export const UNAVAILABLE_RETRY_SEC = 5;
const CONFIG_KEYS = new Set(["limiter", "subjectsOf", "onEvent"]);

function reply(status: number, code: keyof typeof MESSAGES, retryAfterSec: number): Response {
  return new Response(JSON.stringify({ ok: false, error: { code, message: MESSAGES[code], retryable: true } }), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      pragma: "no-cache",
      "retry-after": String(retryAfterSec),
      "x-content-type-options": "nosniff",
    },
  });
}

export function createRateLimitGuard(config: GuardConfig): Result<(handler: Handler) => Handler> {
  const c = config as unknown as Record<string, unknown> | null;
  const issues: string[] = [];
  if (typeof c !== "object" || c === null) return { ok: false, issues: ["config: شیء نیست"] };
  for (const k of Object.keys(c)) if (!CONFIG_KEYS.has(k)) issues.push("config: کلیدِ ناشناخته");
  const limiter = c["limiter"] as { checkAll?: unknown } | undefined;
  if (typeof limiter !== "object" || limiter === null || typeof limiter.checkAll !== "function") issues.push("limiter: checkAll لازم است");
  if (typeof c["subjectsOf"] !== "function") issues.push("subjectsOf: تابع لازم است");
  if (c["onEvent"] !== undefined && typeof c["onEvent"] !== "function") issues.push("onEvent: تابع نیست");
  if (issues.length > 0) return { ok: false, issues: Object.freeze(issues) };

  const { subjectsOf, onEvent } = config;
  const emit = (e: RateEvent): void => {
    try { onEvent?.(e); } catch { /* شنونده تصمیم را نمی‌شکند */ }
  };

  const wrap = (handler: Handler): Handler =>
    async (request: Request): Promise<Response> => {
      let items: readonly CheckItem[] | null = null;
      try { items = subjectsOf(request); } catch { items = null; }
      if (!Array.isArray(items)) {
        emit({ type: "ratelimit.subject-unresolved" });
        return reply(503, "RATE_LIMIT_UNAVAILABLE", UNAVAILABLE_RETRY_SEC);
      }
      let d: Decision;
      try { d = await config.limiter.checkAll(items); } catch {
        emit({ type: "ratelimit.guard-failed" });
        return reply(503, "RATE_LIMIT_UNAVAILABLE", UNAVAILABLE_RETRY_SEC);
      }
      // فقط `allowed === true` اجازه می‌دهد؛ هر شکلِ ناشناخته ⇒ ردّ.
      if (d !== null && typeof d === "object" && d.allowed === true) return handler(request);
      if (d !== null && typeof d === "object" && d.allowed === false && d.reason === "limited" && Number.isSafeInteger(d.retryAfterSec) && d.retryAfterSec >= 1) {
        return reply(429, "RATE_LIMITED", d.retryAfterSec);
      }
      return reply(503, "RATE_LIMIT_UNAVAILABLE", UNAVAILABLE_RETRY_SEC);
    };
  return { ok: true, value: wrap };
}

/** `subjectsOf` رایج: IPِ کلاینت (نرمال) برای هر قاعدهٔ داده‌شده؛ IPِ نامعلوم ⇒ `null`. */
export function subjectsFromClientIp(resolveIp: (headers: HeaderReader) => string | null, rules: readonly string[]): (request: Request) => readonly CheckItem[] | null {
  return (request) => {
    const ip = resolveIp(request.headers);
    return ip === null ? null : rules.map((rule) => ({ rule, subject: ip }));
  };
}
