/** ابزار آزمونِ identity-env (از index صادر نمی‌شود). مقدارها ساختگی‌اند و رازِ واقعی نیستند (به‌ویژه این‌ها هرگز در تولید استفاده نشوند). */
import { ENV_NAMES } from "./names";

/** دو رازِ «تصادفی‌نما» (از `openssl rand` ساخته شده و فقط برای آزمون ثابت شده‌اند). */
export const SESSION_SECRET = "Qj6s-VE6MwGFhlT6d0JrcG_3S57EcgH-8M3WlHNyGCye";
export const CSRF_SECRET = "afb4b8218e922124222ace6b05647ab37b07613587cceb49";
export const ORIGIN = "https://app.example.ir";

export type RawEnv = Record<string, unknown>;

/** envِ معتبرِ تولید؛ `over` با مقدارِ `undefined` کلید را حذف می‌کند. */
export function goodEnv(over: RawEnv = {}): RawEnv {
  const base: RawEnv = {
    NODE_ENV: "production",
    [ENV_NAMES.sessionSecret]: SESSION_SECRET,
    [ENV_NAMES.csrfSecret]: CSRF_SECRET,
    [ENV_NAMES.allowedOrigins]: ORIGIN,
    [ENV_NAMES.trustedProxies]: "1",
  };
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) delete base[k];
    else base[k] = v;
  }
  return base;
}

/** رشتهٔ pseudo-random قطعی (xorshift32) از الفبای داده‌شده. */
export function seededString(seed: number, length: number, alphabet: string): string {
  let x = seed >>> 0 || 1;
  let out = "";
  for (let i = 0; i < length; i++) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    out += alphabet[x % alphabet.length];
  }
  return out;
}
