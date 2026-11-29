/**
 * کوکیِ نشست (ADR-0096): سریال‌سازیِ سخت و خواندنِ شکست‌بسته.
 * - در حالتِ امن نام `__Host-sid` است (مرورگر `Secure` + `Path=/` + بی‌`Domain` را اجبار می‌کند ⇒ زیردامنه نمی‌تواند کوکی را بنویسد).
 * - همیشه `HttpOnly`؛ `SameSite` فقط `Lax`/`Strict` (هرگز `None`)؛ `Max-Age` عددِ صحیحِ کران‌دار.
 * - توکن پیش از سریال‌سازی با قالبِ ۴۳نویسهٔ base64url سنجیده می‌شود ⇒ تزریقِ سرایند (CR/LF/`;`) ناممکن است.
 * - خواندن: دو کوکیِ هم‌نام ⇒ ابهام ⇒ رد (نه «اولی/آخری»)، چون مهاجمِ هم‌دامنه می‌تواند کوکیِ هم‌نامِ دیگری بنشاند.
 */
import { HTTP_LIMITS } from "./config";

export const SECURE_COOKIE_NAME = "__Host-sid";
export const PLAIN_COOKIE_NAME = "sid";
/** همان قالبِ identity/session.ts؛ برابریِ آن‌ها با آزمونِ tooling/identity-http-e2e.test.ts قفل است. */
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const MAX_COOKIE_HEADER = 8192;

export const cookieNameFor = (secure: boolean): string => (secure ? SECURE_COOKIE_NAME : PLAIN_COOKIE_NAME);

export type CookieRead =
  | Readonly<{ state: "absent" }>
  | Readonly<{ state: "ok"; token: string }>
  | Readonly<{ state: "invalid"; reason: "too-long" | "duplicate" | "malformed" }>;

export function readSessionCookie(header: string | null, name: string): CookieRead {
  if (header === null || header === "") return { state: "absent" };
  if (header.length > MAX_COOKIE_HEADER) return { state: "invalid", reason: "too-long" };
  let count = 0;
  let value = "";
  for (const part of header.split(";")) {
    const pair = part.replace(/^[ \t]+|[ \t]+$/g, "");
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    if (pair.slice(0, eq) !== name) continue;
    count += 1;
    value = pair.slice(eq + 1);
  }
  if (count === 0) return { state: "absent" };
  if (count > 1) return { state: "invalid", reason: "duplicate" };
  if (!TOKEN_RE.test(value)) return { state: "invalid", reason: "malformed" };
  return { state: "ok", token: value };
}

export type CookieAttrs = Readonly<{ secure: boolean; sameSite: "Lax" | "Strict" }>;

const attrs = (a: CookieAttrs): string => `Path=/; HttpOnly${a.secure ? "; Secure" : ""}; SameSite=${a.sameSite}`;

/** `null` یعنی ورودی نامعتبر است (فراخوان بسته شکست می‌دهد؛ کوکیِ نیمه‌درست هرگز ساخته نمی‌شود). */
export function serializeSessionCookie(a: CookieAttrs & Readonly<{ token: string; maxAgeSeconds: number }>): string | null {
  if (typeof a.token !== "string" || !TOKEN_RE.test(a.token)) return null;
  if (!Number.isSafeInteger(a.maxAgeSeconds) || a.maxAgeSeconds < 1 || a.maxAgeSeconds > HTTP_LIMITS.maxAgeMaxSeconds) return null;
  if (a.sameSite !== "Lax" && a.sameSite !== "Strict") return null;
  return `${cookieNameFor(a.secure)}=${a.token}; Max-Age=${a.maxAgeSeconds}; ${attrs(a)}`;
}

export function serializeClearCookie(a: CookieAttrs): string {
  return `${cookieNameFor(a.secure)}=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; ${attrs(a)}`;
}
