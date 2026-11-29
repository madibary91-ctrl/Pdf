/** نرمال‌سازیِ شمارهٔ موبایلِ ایران به قالبِ E.164 (`+989XXXXXXXXX`). فقط ساختار؛ جدولِ اپراتور از حافظه ساخته نمی‌شود. */
import type { IdentityResult } from "./types";

const MAX_RAW = 40;
/** ارقامِ فارسی (U+06F0..) و عربی-هندی (U+0660..) ⇒ ASCII. */
export function toAsciiDigits(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0) as number;
    if (c >= 0x06f0 && c <= 0x06f9) out += String.fromCharCode(48 + c - 0x06f0);
    else if (c >= 0x0660 && c <= 0x0669) out += String.fromCharCode(48 + c - 0x0660);
    else out += ch;
  }
  return out;
}

const STRIP = /[\s\-()\u200c\u200e\u200f\u202a-\u202e]/g;
const invalid = (): IdentityResult<never> => ({
  ok: false,
  error: Object.freeze({ code: "INVALID_PHONE" as const, message: "شمارهٔ موبایل نامعتبر است.", retryable: false }),
});

/** هر ورودیِ غیررشته، بلند یا دارای نویسهٔ غیرمجاز ⇒ INVALID_PHONE؛ هرگز نمی‌پرتابد و ورودی را بازتاب نمی‌دهد. */
export function normalizePhone(raw: unknown): IdentityResult<string> {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_RAW) return invalid();
  const s = toAsciiDigits(raw).replace(STRIP, "");
  let national: string;
  if (/^\+98\d{10}$/.test(s)) national = s.slice(3);
  else if (/^0098\d{10}$/.test(s)) national = s.slice(4);
  else if (/^98\d{10}$/.test(s)) national = s.slice(2);
  else if (/^0\d{10}$/.test(s)) national = s.slice(1);
  else if (/^\d{10}$/.test(s)) national = s;
  else return invalid();
  if (!/^9\d{9}$/.test(national)) return invalid();
  return { ok: true, value: `+98${national}` };
}

/** نمایشِ ماسک‌شده برای رابط/لاگ‌های مجاز: `0912•••4567`. ورودیِ غیرِ E.164 ⇒ `•••`. */
export function maskPhone(e164: string): string {
  const m = /^\+98(9\d{2})\d{3}(\d{4})$/.exec(e164);
  return m === null ? "•••" : `0${m[1]}•••${m[2]}`;
}
