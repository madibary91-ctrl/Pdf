/** کمک‌های بدون I/O: هگز و base64url (بدون Buffer تا ماژول به محیط وابسته نشود). */
export const toHex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/** base64url بدونِ padding؛ ۳۲ بایت ⇒ ۴۳ نویسه. */
export function toBase64Url(b: Uint8Array): string {
  let out = "";
  for (let i = 0; i < b.length; i += 3) {
    const x = b[i] as number;
    const y = i + 1 < b.length ? (b[i + 1] as number) : 0;
    const z = i + 2 < b.length ? (b[i + 2] as number) : 0;
    const n = (x << 16) | (y << 8) | z;
    out += B64[(n >> 18) & 63];
    out += B64[(n >> 12) & 63];
    if (i + 1 < b.length) out += B64[(n >> 6) & 63];
    if (i + 2 < b.length) out += B64[n & 63];
  }
  return out;
}

/** بایت‌های تصادفی را با بررسیِ قرارداد می‌گیرد؛ خروجیِ نادرست (طول/نوع) ⇒ پرتاب (فراخوان می‌گیرد و بسته شکست می‌دهد). */
export function drawBytes(randomBytes: (n: number) => Uint8Array, n: number): Uint8Array {
  const b = randomBytes(n);
  if (!(b instanceof Uint8Array) || b.length !== n) throw new Error("bad-random");
  return b;
}

/** فقط ویژگی‌های **خودیِ** شمارش‌پذیر (ارثِ پروتوتایپ نادیده)؛ نامعتبر یا پرتاب‌کننده ⇒ null. */
export function ownRecord(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  try {
    return Object.fromEntries(Object.entries(raw));
  } catch {
    return null;
  }
}
