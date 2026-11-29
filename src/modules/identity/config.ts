/** اعتبارسنجیِ پیکربندی روی مرز؛ خطاها فقط نامِ کلید، هرگز مقدار (به‌ویژه `secret`). */
import type { IdentityConfig, IdentityResult } from "./types";

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

type Spec = Readonly<{ def: number; min: number; max: number }>;
/** پیش‌فرض‌ها انتخابِ عامل‌اند و بازبینیِ مالکِ امنیت را ندیده‌اند (ADR-0092). */
export const IDENTITY_LIMITS: Readonly<Record<Exclude<keyof IdentityConfig, "secret">, Spec>> = Object.freeze({
  otpLength: { def: 6, min: 4, max: 8 },
  otpTtlMs: { def: 2 * MIN, min: 30 * SEC, max: 10 * MIN },
  maxAttempts: { def: 5, min: 1, max: 10 },
  resendCooldownMs: { def: MIN, min: SEC, max: 10 * MIN },
  issueWindowMs: { def: HOUR, min: MIN, max: DAY },
  maxIssuesPerWindow: { def: 5, min: 1, max: 20 },
  sessionIdleTtlMs: { def: 8 * HOUR, min: MIN, max: 30 * DAY },
  sessionAbsoluteTtlMs: { def: 14 * DAY, min: MIN, max: 365 * DAY },
  touchIntervalMs: { def: MIN, min: 0, max: 30 * DAY },
});

export const SECRET_LIMITS = Object.freeze({ minLength: 32, maxLength: 512 });
const KEYS: ReadonlySet<string> = new Set(["secret", ...Object.keys(IDENTITY_LIMITS)]);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const keyName = (k: string): string => (k.length > 40 ? `${k.slice(0, 40)}…` : k);

const fail = (issues: readonly string[]): IdentityResult<never> => ({
  ok: false,
  error: Object.freeze({ code: "INVALID_CONFIG" as const, message: "پیکربندیِ هویت نامعتبر است.", retryable: false, issues: Object.freeze(issues.slice(0, 20)) }),
});

/** هر کلید فقط یک‌بار خوانده می‌شود؛ `secret` بی‌پیش‌فرض است؛ کلیدِ ناشناخته (غلطِ املایی) رد می‌شود. */
export function resolveIdentityConfig(raw: unknown): IdentityResult<IdentityConfig> {
  const issues: string[] = [];
  const o: Record<string, unknown> = {};
  try {
    if (!isRecord(raw)) return fail(["پیکربندی باید یک شیء ساده باشد."]);
    for (const k of Object.keys(raw)) {
      if (!KEYS.has(k)) issues.push(`کلید ناشناخته: ${JSON.stringify(keyName(k))}.`);
      else o[k] = raw[k];
    }
  } catch {
    return fail(["خواندن پیکربندی ناموفق بود."]);
  }
  const secret = o["secret"];
  if (typeof secret !== "string" || secret.length < SECRET_LIMITS.minLength || secret.length > SECRET_LIMITS.maxLength) {
    issues.push(`secret باید رشته‌ای ${SECRET_LIMITS.minLength} تا ${SECRET_LIMITS.maxLength} نویسه باشد.`);
  }
  const num: Record<string, number> = {};
  for (const [name, spec] of Object.entries(IDENTITY_LIMITS)) {
    const v = o[name];
    if (v === undefined) {
      num[name] = spec.def;
    } else if (typeof v !== "number" || !Number.isSafeInteger(v) || v < spec.min || v > spec.max) {
      issues.push(`${name} باید عدد صحیح ${spec.min} تا ${spec.max} باشد.`);
    } else {
      num[name] = v;
    }
  }
  const n = (k: string): number => num[k] ?? 0;
  if (issues.length === 0) {
    if (n("sessionAbsoluteTtlMs") < n("sessionIdleTtlMs")) issues.push("sessionAbsoluteTtlMs نباید از sessionIdleTtlMs کوچک‌تر باشد.");
    if (n("touchIntervalMs") > n("sessionIdleTtlMs")) issues.push("touchIntervalMs نباید از sessionIdleTtlMs بزرگ‌تر باشد.");
    if (n("issueWindowMs") < n("resendCooldownMs")) issues.push("issueWindowMs نباید از resendCooldownMs کوچک‌تر باشد.");
  }
  if (issues.length > 0) return fail(issues);
  return {
    ok: true,
    value: Object.freeze({
      secret: secret as string,
      otpLength: n("otpLength"),
      otpTtlMs: n("otpTtlMs"),
      maxAttempts: n("maxAttempts"),
      resendCooldownMs: n("resendCooldownMs"),
      issueWindowMs: n("issueWindowMs"),
      maxIssuesPerWindow: n("maxIssuesPerWindow"),
      sessionIdleTtlMs: n("sessionIdleTtlMs"),
      sessionAbsoluteTtlMs: n("sessionAbsoluteTtlMs"),
      touchIntervalMs: n("touchIntervalMs"),
    }),
  };
}
