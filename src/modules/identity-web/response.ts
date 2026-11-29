/**
 * `CoreResponse` ← `Response` وب (ADR-0097). هر `Set-Cookie` یک سرایندِ جدا با `append` (ادغامِ ویرگولی `Expires` را می‌شکند).
 * شکست‌بسته: وضعیتِ خارج از ۲۰۰..۵۹۹، سرایندِ نامعتبر، `set-cookie` در سرایندهای عادی (دورزدنِ فهرستِ کوکی)،
 * کوکیِ دارای نویسهٔ کنترلی و بدنهٔ ناسریال‌شدنی ⇒ ۵۰۰ ثابت و **بی‌هیچ کوکی** (کوکیِ نیمه‌ساخته هرگز نمی‌رود).
 */
import type { CoreResponse } from "./types";

const JSON_HEADERS = Object.freeze({
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  pragma: "no-cache",
  vary: "Cookie, Origin",
  "x-content-type-options": "nosniff",
});

const body = (code: string, message: string, retryable: boolean): string => JSON.stringify({ ok: false, error: { code, message, retryable } });

const MESSAGES = Object.freeze({
  INTERNAL_ERROR: "خطای داخلی؛ بعداً دوباره تلاش کنید.",
  INVALID_REQUEST: "درخواست نامعتبر است.",
  PAYLOAD_TOO_LARGE: "حجمِ درخواست بیش از حدِ مجاز است.",
});

/** پاسخِ خطای بسته (بدونِ کوکی)؛ هر بار نمونهٔ تازه (Response یک‌بارمصرف است). */
export function webError(kind: keyof typeof MESSAGES): Response {
  const status = kind === "INTERNAL_ERROR" ? 500 : kind === "INVALID_REQUEST" ? 400 : 413;
  return new Response(body(kind, MESSAGES[kind], kind === "INTERNAL_ERROR"), { status, headers: JSON_HEADERS });
}

const HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

export type WebResponseResult = Readonly<{ ok: true; response: Response }> | Readonly<{ ok: false; response: Response }>;

/** `ok:false` ⇒ `response` همان ۵۰۰ِ ثابت است و فراخواننده می‌تواند رویدادِ `web.response-invalid` بدهد. */
export function toWebResponse(res: CoreResponse): WebResponseResult {
  const fail: WebResponseResult = { ok: false, response: webError("INTERNAL_ERROR") };
  try {
    if (typeof res !== "object" || res === null) return fail;
    const { status } = res;
    if (!Number.isInteger(status) || status < 200 || status > 599 || status === 204 || status === 205 || status === 304) return fail;
    if (typeof res.headers !== "object" || res.headers === null || !Array.isArray(res.setCookie)) return fail;
    const headers = new Headers();
    for (const [k, v] of Object.entries(res.headers)) {
      if (!HEADER_NAME_RE.test(k) || k.toLowerCase() === "set-cookie" || typeof v !== "string" || CONTROL_RE.test(v)) return fail;
      headers.set(k, v);
    }
    for (const c of res.setCookie as readonly unknown[]) {
      if (typeof c !== "string" || c.length === 0 || c.length > 4096 || CONTROL_RE.test(c)) return fail;
      headers.append("set-cookie", c);
    }
    const payload = JSON.stringify(res.body);
    if (typeof payload !== "string") return fail;
    return { ok: true, response: new Response(payload, { status, headers }) };
  } catch {
    return fail;
  }
}
