/**
 * سنجشِ مبدأِ کانونی برای env (ADR-0110). **کپیِ سازگار** از `checkCanonicalOrigin` ی هستهٔ HTTP هویت به‌علاوهٔ حالتِ `strict`
 * (فقط https)؛ برابریِ پذیرش روی یک پیکرهٔ بزرگ را `tooling/identity-env-e2e.test.ts` قفل می‌کند (هر چه این‌جا بپذیرد،
 * هستهٔ HTTP هویت هم می‌پذیرد).
 */
const HOST_RE = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** `null` = پذیرفته؛ وگرنه جملهٔ ثابت. `strict` ⇒ فقط `https`. */
export function checkOrigin(origin: string, secure: boolean, strict: boolean): string | null {
  const m = /^(https?):\/\/(\[::1\]|[^/:?#@\s[\]]+)(?::([0-9]{1,5}))?$/.exec(origin);
  if (m === null) return "قالبِ مبدأ باید scheme://host[:port] کانونی باشد (بدونِ مسیر، اسلشِ پایانی، فاصله).";
  const scheme = m[1] as string;
  const host = m[2] as string;
  const port = m[3];
  if (host !== "[::1]" && !HOST_RE.test(host)) return "نامِ میزبانِ مبدأ کانونی (حروفِ کوچک) نیست.";
  if (strict && scheme !== "https") return "در حالتِ سخت (NODE_ENV جز development/test) فقط مبدأِ https مجاز است.";
  if (scheme === "http" && (secure || !LOCAL_HOSTS.has(host))) return "مبدأِ http فقط برای میزبانِ محلی و فقط با AUTH_COOKIE_SECURE=false مجاز است.";
  if (port !== undefined) {
    if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) return "درگاهِ مبدأ نامعتبر است.";
    if ((scheme === "https" && port === "443") || (scheme === "http" && port === "80")) return "درگاهِ پیش‌فرض باید حذف شود (مرورگر آن را نمی‌فرستد).";
  }
  return null;
}
