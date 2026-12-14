/**
 * رابط عمومی identity-env (ADR-0110): بارِ شکست‌بستهٔ پیکربندیِ ورودِ هویت از env. هر چیز دیگرِ این پوشه داخلی است.
 * خالص و بی‌import از ماژولِ دیگر؛ به `src/app` وصل نیست (برشِ بعد: ریشهٔ ترکیبِ `auth/*`).
 */
export { resolveAuthEnv } from "./resolve";
export { ENV_NAMES, ENV_LIMITS, KNOWN_AUTH_ENV } from "./names";
export type { AuthEnvConfig, AuthEnvResult, ClientIpSource, EnvSource } from "./types";
