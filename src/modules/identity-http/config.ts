/**
 * پیکربندیِ identity-http: **بسته و شکست‌بسته**. کلیدِ ناشناخته رد؛ `allowedOrigins` فهرستِ صریحِ مبدأهای کانونی است
 * (بدونِ wildcard، مسیر، اسلشِ پایانی، نویسهٔ بزرگ یا درگاهِ پیش‌فرض)؛ خطاها فقط نامِ کلید و جملهٔ ثابت‌اند، هرگز مقدار.
 */
import type { HttpConfig, HttpConfigResult } from "./types";

export const HTTP_LIMITS = Object.freeze({
  secretMin: 32,
  secretMax: 512,
  originsMax: 8,
  /** سقفِ Max-Age کوکی: ۳۱ روز (بالاتر از سقفِ مطلقِ نشستِ پیش‌فرضِ ۱۴ روزه). */
  maxAgeMaxSeconds: 31 * 24 * 3600,
});

const KEYS: ReadonlySet<string> = new Set(["csrfSecret", "allowedOrigins", "secure", "sameSite"]);
const HOST_RE = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

const isPlain = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v) as unknown;
  return p === Object.prototype || p === null;
};

/** مبدأِ کانونی `scheme://host[:port]` را می‌سنجد؛ دلیلِ ردّ یک جملهٔ ثابت است. */
export function checkCanonicalOrigin(origin: string, secure: boolean): string | null {
  const m = /^(https?):\/\/(\[::1\]|[^/:?#@\s[\]]+)(?::([0-9]{1,5}))?$/.exec(origin);
  if (m === null) return "قالبِ مبدأ باید scheme://host[:port] کانونی باشد.";
  const scheme = m[1] as string;
  const host = m[2] as string;
  const port = m[3];
  if (host !== "[::1]" && !HOST_RE.test(host)) return "نامِ میزبانِ مبدأ کانونی (حروفِ کوچک) نیست.";
  if (scheme === "http" && (secure || !LOCAL_HOSTS.has(host))) return "مبدأِ http فقط برای میزبانِ محلی و فقط با secure=false مجاز است.";
  if (port !== undefined) {
    if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) return "درگاهِ مبدأ نامعتبر است.";
    if ((scheme === "https" && port === "443") || (scheme === "http" && port === "80")) return "درگاهِ پیش‌فرض باید حذف شود (مرورگر آن را نمی‌فرستد).";
  }
  return null;
}

export function resolveHttpConfig(raw: unknown): HttpConfigResult {
  if (!isPlain(raw)) return { ok: false, issues: Object.freeze(["پیکربندی باید شیء ساده باشد."]) };
  const issues: string[] = [];
  for (const k of Object.keys(raw)) if (!KEYS.has(k)) issues.push(`کلید ناشناخته: ${JSON.stringify(k.slice(0, 40))}.`);

  const secret = raw["csrfSecret"];
  if (typeof secret !== "string" || secret.length < HTTP_LIMITS.secretMin || secret.length > HTTP_LIMITS.secretMax) {
    issues.push(`csrfSecret باید رشته‌ای ${HTTP_LIMITS.secretMin} تا ${HTTP_LIMITS.secretMax} نویسه‌ای باشد.`);
  }

  const secureRaw = raw["secure"];
  if (secureRaw !== undefined && typeof secureRaw !== "boolean") issues.push("secure باید بولین باشد.");
  const secure = secureRaw === undefined ? true : secureRaw === true;

  const sameSiteRaw = raw["sameSite"];
  if (sameSiteRaw !== undefined && sameSiteRaw !== "Lax" && sameSiteRaw !== "Strict") issues.push("sameSite فقط Lax یا Strict است (None هرگز).");
  const sameSite: "Lax" | "Strict" = sameSiteRaw === "Strict" ? "Strict" : "Lax";

  const origins = raw["allowedOrigins"];
  const list: string[] = [];
  if (!Array.isArray(origins) || origins.length < 1 || origins.length > HTTP_LIMITS.originsMax) {
    issues.push(`allowedOrigins باید آرایه‌ای ۱ تا ${HTTP_LIMITS.originsMax} عضوی باشد.`);
  } else {
    origins.forEach((o: unknown, i: number) => {
      if (typeof o !== "string") return void issues.push(`allowedOrigins[${i}] باید رشته باشد.`);
      const why = checkCanonicalOrigin(o, secure);
      if (why !== null) return void issues.push(`allowedOrigins[${i}]: ${why}`);
      if (list.includes(o)) return void issues.push(`allowedOrigins[${i}] تکراری است.`);
      list.push(o);
    });
  }

  if (issues.length > 0) return { ok: false, issues: Object.freeze(issues.slice(0, 20)) };
  const value: HttpConfig = Object.freeze({ csrfSecret: secret as string, allowedOrigins: Object.freeze(list), secure, sameSite });
  return { ok: true, value };
}
