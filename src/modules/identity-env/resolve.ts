/**
 * `resolveAuthEnv(env)` — بارِ شکست‌بستهٔ پیکربندیِ ورودِ هویت از متغیرهای محیطی (ADR-0110).
 * خالص: `env` را نمی‌خواند مگر آنچه به‌عنوان آرگومان بگیرد؛ هرگز نمی‌پرتابد؛ خطاها نامِ متغیر + جملهٔ ثابت‌اند (هرگز مقدار).
 */
import { CLIENT_IP_FORBIDDEN_HEADERS, ENV_LIMITS, ENV_NAMES, ENV_PREFIX, KNOWN_AUTH_ENV, RELAXED_NODE_ENVS } from "./names";
import { checkOrigin } from "./origin";
import { checkSecretShape, secretsOverlap } from "./secret";
import type { AuthEnvConfig, AuthEnvResult, ClientIpSource } from "./types";

type Slot = string | undefined | null; // undefined = نیست؛ null = وجود داشت ولی ناپذیرفتنی (خطا ثبت شده)

const HEADER_NAME_RE = /^[a-z][a-z0-9-]{0,63}$/;
const INSPECT = Symbol.for("nodejs.util.inspect.custom");

/** رازها را از `JSON.stringify` و `util.inspect` پنهان می‌کند (ویژگی‌های ناشمارا؛ `Object.keys` و اعتبارسنج‌های پایین‌دست بی‌اثرند). */
function seal<T extends object>(o: T, label: string): T {
  Object.defineProperty(o, "toJSON", { value: () => `[${label}: redacted]`, enumerable: false });
  Object.defineProperty(o, INSPECT, { value: () => `[${label}: redacted]`, enumerable: false });
  return Object.freeze(o);
}

const fail = (issues: readonly string[]): AuthEnvResult => ({ ok: false, issues: Object.freeze(issues.slice(0, ENV_LIMITS.issuesMax)) });
const echoKey = (k: string): string => JSON.stringify(k.length > ENV_LIMITS.keyEchoMax ? `${k.slice(0, ENV_LIMITS.keyEchoMax)}…` : k);

export function resolveAuthEnv(env: unknown): AuthEnvResult {
  if (typeof env !== "object" || env === null || Array.isArray(env)) return fail(["env باید شیء ساده باشد."]);
  const issues: string[] = [];
  const add = (m: string): void => {
    if (!issues.includes(m)) issues.push(m);
  };

  // ۱) خواندنِ یک‌باره: هر کلیدِ AUTH_* (هر حروف) + NODE_ENV؛ کلیدِ ناشناخته و مقدارِ غیررشته رد می‌شود.
  const raw = new Map<string, Slot>();
  let nodeEnv: string | undefined;
  try {
    for (const key of Object.keys(env)) {
      const isAuth = key.trim().toUpperCase().startsWith(ENV_PREFIX); // «AUTH_X » و « AUTH_X» هم غلطِ املایی‌اند
      if (!isAuth && key !== "NODE_ENV") continue;
      const v = (env as Record<string, unknown>)[key];
      if (key === "NODE_ENV") {
        if (typeof v === "string") nodeEnv = v;
        continue;
      }
      if (!KNOWN_AUTH_ENV.has(key)) {
        add(`متغیرِ ناشناخته: ${echoKey(key)} (غلطِ املایی؟ نامِ متغیرها باید دقیقاً با حروفِ بزرگ و یکی از مجازها باشد).`);
        continue;
      }
      if (v === undefined) continue;
      if (typeof v !== "string") {
        add(`${key}: باید رشته باشد.`);
        raw.set(key, null);
      } else if (v.length === 0) {
        add(`${key}: خالی است؛ یا حذفش کنید یا مقدار بدهید (خالی هرگز «پیش‌فرض» حساب نمی‌شود).`);
        raw.set(key, null);
      } else raw.set(key, v);
    }
  } catch {
    return fail(["خواندنِ env ناموفق بود."]);
  }
  const strict = nodeEnv === undefined || !RELAXED_NODE_ENVS.has(nodeEnv);
  const slot = (name: string): Slot => (raw.has(name) ? (raw.get(name) as Slot) : undefined);
  const required = (name: string): string | null => {
    const s = slot(name);
    if (s === undefined) {
      add(`${name}: الزامی است و تنظیم نشده.`);
      return null;
    }
    return s;
  };

  // ۲) رازها
  const secretOf = (name: string): string | null => {
    const s = required(name);
    if (s === null) return null;
    const why = checkSecretShape(s);
    if (why !== null) {
      add(`${name}: ${why}`);
      return null;
    }
    return s;
  };
  const sessionSecret = secretOf(ENV_NAMES.sessionSecret);
  const csrfSecret = secretOf(ENV_NAMES.csrfSecret);
  if (sessionSecret !== null && csrfSecret !== null && secretsOverlap(sessionSecret, csrfSecret)) {
    add(`${ENV_NAMES.csrfSecret}: باید کاملاً جدا از ${ENV_NAMES.sessionSecret} باشد (یکی نباشد و یکی درونِ دیگری نیاید).`);
  }

  // ۳) کوکی
  let secure = true;
  const secureRaw = slot(ENV_NAMES.cookieSecure);
  if (typeof secureRaw === "string") {
    if (secureRaw === "true") secure = true;
    else if (secureRaw === "false") {
      if (strict) add(`${ENV_NAMES.cookieSecure}: false فقط با NODE_ENV=development یا test مجاز است.`);
      secure = false;
    } else add(`${ENV_NAMES.cookieSecure}: فقط true یا false (دقیقاً با حروفِ کوچک).`);
  }
  let sameSite: "Lax" | "Strict" = "Lax";
  const sameSiteRaw = slot(ENV_NAMES.cookieSameSite);
  if (typeof sameSiteRaw === "string") {
    if (sameSiteRaw === "Lax" || sameSiteRaw === "Strict") sameSite = sameSiteRaw;
    else add(`${ENV_NAMES.cookieSameSite}: فقط Lax یا Strict (None هرگز).`);
  }

  // ۴) مبدأها
  const origins: string[] = [];
  const originsRaw = required(ENV_NAMES.allowedOrigins);
  if (originsRaw !== null) {
    if (originsRaw.length > ENV_LIMITS.originsRawMax) add(`${ENV_NAMES.allowedOrigins}: بیش از ${ENV_LIMITS.originsRawMax} نویسه است.`);
    else {
      const parts = originsRaw.split(",").map((p) => p.replace(/^ +| +$/g, ""));
      if (parts.length > ENV_LIMITS.originsMax) add(`${ENV_NAMES.allowedOrigins}: حداکثر ${ENV_LIMITS.originsMax} مبدأ.`);
      else {
        parts.forEach((p, i) => {
          if (p.length === 0) return void add(`${ENV_NAMES.allowedOrigins}[${i}]: عضوِ خالی (ویرگولِ اضافه؟).`);
          const why = checkOrigin(p, secure, strict);
          if (why !== null) return void add(`${ENV_NAMES.allowedOrigins}[${i}]: ${why}`);
          if (origins.includes(p)) return void add(`${ENV_NAMES.allowedOrigins}[${i}]: تکراری است.`);
          origins.push(p);
        });
      }
    }
  }

  // ۵) منبعِ IPِ کلاینت: دقیقاً یکی؛ پیش‌فرض نداریم (حدس زدنِ سرایندِ مورداعتماد = جعلِ IP و دورزدنِ محدودکننده).
  let clientIp: ClientIpSource | null = null;
  const headerRaw = slot(ENV_NAMES.clientIpHeader);
  const proxiesRaw = slot(ENV_NAMES.trustedProxies);
  if (headerRaw === undefined && proxiesRaw === undefined) {
    add(`${ENV_NAMES.clientIpHeader} یا ${ENV_NAMES.trustedProxies}: دقیقاً یکی الزامی است (منبعِ مورداعتمادِ IPِ کلاینت حدس زده نمی‌شود).`);
  } else if (headerRaw !== undefined && proxiesRaw !== undefined) {
    add(`${ENV_NAMES.clientIpHeader} و ${ENV_NAMES.trustedProxies} را هم‌زمان نگذارید (دقیقاً یکی).`);
  } else if (typeof headerRaw === "string") {
    if (!HEADER_NAME_RE.test(headerRaw)) add(`${ENV_NAMES.clientIpHeader}: نامِ سرایندِ کوچک‌حرف (a-z، 0-9، -) تا ۶۴ نویسه.`);
    else if (CLIENT_IP_FORBIDDEN_HEADERS.has(headerRaw)) add(`${ENV_NAMES.clientIpHeader}: سرایندِ فهرستی ممنوع است (از ${ENV_NAMES.trustedProxies} استفاده کنید).`);
    else clientIp = Object.freeze({ kind: "header" as const, name: headerRaw });
  } else if (typeof proxiesRaw === "string") {
    if (!/^(0|[1-9][0-9]?)$/.test(proxiesRaw) || Number(proxiesRaw) < ENV_LIMITS.trustedProxiesMin || Number(proxiesRaw) > ENV_LIMITS.trustedProxiesMax) {
      add(`${ENV_NAMES.trustedProxies}: عددِ صحیحِ ${ENV_LIMITS.trustedProxiesMin} تا ${ENV_LIMITS.trustedProxiesMax}.`);
    } else clientIp = Object.freeze({ kind: "forwarded-for" as const, trustedProxies: Number(proxiesRaw) });
  }

  if (issues.length > 0 || sessionSecret === null || csrfSecret === null || clientIp === null) {
    return fail(issues.length > 0 ? issues : ["پیکربندیِ env ناقص است."]);
  }
  const http = seal({ csrfSecret, allowedOrigins: Object.freeze(origins), secure, sameSite }, "auth http config");
  const identity = seal({ secret: sessionSecret }, "auth identity config");
  const value: AuthEnvConfig = seal({ identity, http, clientIp }, "auth env config");
  return { ok: true, value };
}
