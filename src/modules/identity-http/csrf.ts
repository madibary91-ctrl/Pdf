/**
 * CSRF بی‌حالت و گره‌خورده به نشست (ADR-0096): `HMAC(csrfSecret, "csrf.v1|" + توکنِ نشست)` به‌صورتِ ۶۴ هگز.
 * مهاجم بدونِ راز و توکنِ نشست نمی‌تواند بسازدش؛ کوکیِ ساختگیِ هم‌دامنه هم کمکی نمی‌کند (نشانه از کوکیِ ورودی مشتق می‌شود
 * ولی با راز امضا شده و بدونِ آن جعل‌شدنی نیست). نشانه در بدنهٔ پاسخِ احراز می‌آید و در سرایندِ `x-csrf-token` برمی‌گردد.
 * مقایسه زمان‌ثابت (`equalHex`)؛ هر پرتاب ⇒ رد.
 */
import type { CryptoPort } from "./types";

export const CSRF_HEADER = "x-csrf-token";
const TOKEN_RE = /^[0-9a-f]{64}$/;

export function deriveCsrfToken(crypto: CryptoPort, secret: string, sessionToken: string): string | null {
  try {
    const t = crypto.hmacSha256Hex(secret, `csrf.v1|${sessionToken}`);
    return typeof t === "string" && TOKEN_RE.test(t) ? t : null;
  } catch {
    return null;
  }
}

export function verifyCsrfToken(crypto: CryptoPort, secret: string, sessionToken: string, presented: string | null): boolean {
  if (presented === null || !TOKEN_RE.test(presented)) return false;
  const expected = deriveCsrfToken(crypto, secret, sessionToken);
  if (expected === null) return false;
  try {
    return crypto.equalHex(expected, presented) === true;
  } catch {
    return false;
  }
}
