/** نوع‌های identity-env (ADR-0110). هیچ import ای از ماژولِ دیگر نیست؛ شکلِ خروجی ساختاری و با tsc در tooling قفل است. */

/** ریشهٔ ترکیب `process.env` را می‌دهد؛ این ماژول به `process` دست نمی‌زند. */
export type EnvSource = Readonly<Record<string, string | undefined>>;

/** ساختاریِ هم‌شکل با `ClientIpSource` ی محدودکنندهٔ نرخِ هویت. */
export type ClientIpSource =
  | Readonly<{ kind: "header"; name: string }>
  | Readonly<{ kind: "forwarded-for"; trustedProxies: number }>;

/**
 * خروجیِ بسته. `identity`/`http` به‌ترتیب ورودیِ `config` ی `createIdentityService` و `createIdentityHttp` هستند
 * (آن‌ها خودشان دوباره اعتبارسنجی می‌کنند؛ این ماژول جانشینِ آن اعتبارسنج‌ها نیست).
 * **رازها در مقدارند:** `JSON.stringify`/`util.inspect` آن را بازتاب نمی‌دهند (ویژگی‌های ناشمارا)، ولی هرگز لاگش نکنید.
 */
export type AuthEnvConfig = Readonly<{
  identity: Readonly<{ secret: string }>;
  http: Readonly<{ csrfSecret: string; allowedOrigins: readonly string[]; secure: boolean; sameSite: "Lax" | "Strict" }>;
  clientIp: ClientIpSource;
}>;

/** خطاها فقط نامِ متغیر + جملهٔ ثابت‌اند؛ **هرگز مقدار** (به‌ویژه رازها). */
export type AuthEnvResult = Readonly<{ ok: true; value: AuthEnvConfig }> | Readonly<{ ok: false; issues: readonly string[] }>;
