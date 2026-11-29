/**
 * خواندنِ بدنهٔ JSON از `Request` با سقفِ **بایتِ واقعی** (ADR-0097). سه اصل:
 * ۱) `Content-Length` فقط برای ردِ زودهنگام است و اعتباری ندارد؛ سقفِ اصلی روی بایت‌های خوانده‌شده از جریان است
 *    (بدنهٔ chunked یا Content-Length دروغ هم از سقف رد نمی‌شود)؛ ۲) با عبور از سقف جریان لغو می‌شود و بقیه خوانده نمی‌شود؛
 * ۳) UTF-8 سخت (بایتِ نامعتبر و BOM رد) و فقط `JSON.parse`. هرگز نمی‌پرتابد و متنِ استثنا/بدنه را برنمی‌گرداند.
 */
import type { BodyRead } from "./types";

const CONTENT_LENGTH_RE = /^[0-9]{1,15}$/;

/** `fatal` بایتِ نامعتبر را رد می‌کند؛ `ignoreBOM:true` یعنی BOM حذف نمی‌شود و `JSON.parse` آن را رد می‌کند (RFC 8259). */
const decoder = (): TextDecoder => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function declaredLength(request: Request): number | null {
  let raw: string | null;
  try {
    raw = request.headers.get("content-length");
  } catch {
    return null;
  }
  return typeof raw === "string" && CONTENT_LENGTH_RE.test(raw) ? Number(raw) : null;
}

export async function readJsonBody(request: Request, maxBytes: number): Promise<BodyRead> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  try {
    const declared = declaredLength(request);
    if (declared !== null && declared > maxBytes) return { ok: false, reason: "too-large" };
    const stream = request.body;
    if (stream === null || stream === undefined) return { ok: false, reason: "malformed" };
    reader = stream.getReader() as ReadableStreamDefaultReader<Uint8Array>;
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      const v: unknown = r.value;
      if (!ArrayBuffer.isView(v)) return { ok: false, reason: "unreadable" };
      total += v.byteLength;
      if (total > maxBytes) {
        try {
          void reader.cancel().catch(() => undefined);
        } catch {
          /* لغوِ جریان بهترین‌تلاش است */
        }
        return { ok: false, reason: "too-large" };
      }
      chunks.push(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    }
    const all = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      all.set(c, at);
      at += c.byteLength;
    }
    let text: string;
    try {
      text = decoder().decode(all);
    } catch {
      return { ok: false, reason: "malformed" };
    }
    try {
      return { ok: true, body: JSON.parse(text) as unknown };
    } catch {
      return { ok: false, reason: "malformed" };
    }
  } catch {
    return { ok: false, reason: "unreadable" };
  } finally {
    try {
      reader?.releaseLock();
    } catch {
      /* قفلِ آزادشده/جریانِ لغوشده */
    }
  }
}
