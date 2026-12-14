/**
 * نام‌ها و حدهای ثابتِ لایهٔ env هویت (ADR-0110). فقط ثابت؛ هیچ مقدارِ env این‌جا خوانده نمی‌شود.
 * حدهای مشترک با ماژول‌های دیگر **کپی** هستند (این ماژول از هیچ ماژولِ دیگر import نمی‌کند)؛
 * `tooling/identity-env-e2e.test.ts` برابری‌شان را با منبعِ اصلی قفل می‌کند.
 */
export const ENV_PREFIX = "AUTH_";

export const ENV_NAMES = Object.freeze({
  sessionSecret: "AUTH_SESSION_SECRET",
  csrfSecret: "AUTH_CSRF_SECRET",
  allowedOrigins: "AUTH_ALLOWED_ORIGINS",
  cookieSecure: "AUTH_COOKIE_SECURE",
  cookieSameSite: "AUTH_COOKIE_SAMESITE",
  clientIpHeader: "AUTH_CLIENT_IP_HEADER",
  trustedProxies: "AUTH_TRUSTED_PROXIES",
} as const);

/** هر `AUTH_*`ی که این‌جا نباشد غلطِ املایی است و رد می‌شود (بی‌صدا نادیده‌گرفتنِ `AUTH_SESION_SECRET` خطرناک است). */
export const KNOWN_AUTH_ENV: ReadonlySet<string> = new Set(Object.values(ENV_NAMES));

export const ENV_LIMITS = Object.freeze({
  /** کپیِ `SECRET_LIMITS` ی identity و `HTTP_LIMITS` ی هستهٔ HTTP هویت. */
  secretMin: 32,
  secretMax: 512,
  originsMax: 8,
  /** کپیِ `TRUSTED` ی محدودکنندهٔ نرخِ هویت. */
  trustedProxiesMin: 1,
  trustedProxiesMax: 8,
  /** حداقلِ تنوعِ نویسه‌ها؛ رازِ hex/base64ِ تصادفیِ ۳۲ نویسه‌ای عملاً هرگز زیرِ ۸ نمی‌رود (احتمالِ ≈ ۳×۱۰⁻⁶). */
  minDistinctChars: 8,
  /** سقفِ طولِ خامِ فهرستِ مبدأها پیش از شکستن (جلوگیری از کارِ بی‌حد روی env خراب). */
  originsRawMax: 2048,
  keyEchoMax: 40,
  issuesMax: 20,
});

export const CLIENT_IP_FORBIDDEN_HEADERS: ReadonlySet<string> = new Set(["x-forwarded-for", "forwarded", "via"]);

/** `NODE_ENV`هایی که سخت‌گیری را شل می‌کنند؛ نبودن/هر مقدارِ دیگر ⇒ سخت (شکست‌بسته). */
export const RELAXED_NODE_ENVS: ReadonlySet<string> = new Set(["development", "test"]);
