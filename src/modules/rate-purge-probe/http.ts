/**
 * rate-purge-probe · پاسخ HTTP پروب‌ها (ADR-0106). فقط ترجمهٔ `ProbeResult` به `Response` استاندارد؛ هرگز نمی‌پرتابد، هرگز کش نمی‌شود،
 * بدنه از نوعِ بسته است. `kind` ناشناخته یا خطای غیرمنتظره ⇒ ۵۰۳ با بدنهٔ ثابتِ `{ok:false}` (هیچ مسیری از «نمی‌دانم» به ۲۰۰ نیست).
 */
import { isProbeKind, probeRatePurge } from "./evaluate";

const HEADERS = Object.freeze({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });

const unavailable = (): Response => new Response(JSON.stringify({ ok: false }), { status: 503, headers: { ...HEADERS } });

export function probeHttpResponse(store: unknown, kind: unknown): Response {
  try {
    if (!isProbeKind(kind)) return unavailable();
    const r = probeRatePurge(store, kind);
    if (r.body.ok !== (r.httpStatus === 200)) return unavailable();
    return new Response(JSON.stringify(r.body), { status: r.httpStatus, headers: { ...HEADERS } });
  } catch {
    return unavailable();
  }
}
