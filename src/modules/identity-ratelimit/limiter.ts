/**
 * محدودکنندهٔ نرخ (GCRA) روی پورتِ `RateStore` (ADR-0098). شکست‌بسته: هر ناهنجاری (ذخیره، ساعت، ورودی، رقابتِ CAS) ⇒ `unavailable`،
 * هرگز «مجاز». هرگز نمی‌پرتابد و هیچ‌وقت متنِ استثنا/موضوع را بیرون نمی‌دهد.
 */
import type { CheckItem, Decision, LimiterConfig, RateEvent, RateLimiter, RatePolicy, Result } from "./types";

export const LIMITS = Object.freeze({
  burst: Object.freeze({ min: 1, max: 1000 }),
  refillMs: Object.freeze({ min: 1000, max: 86_400_000 }),
  attempts: Object.freeze({ default: 4, min: 1, max: 10 }),
  maxRules: 32,
  maxChecks: 8,
  subjectMax: 200,
});

const KEY_PREFIX = "rl1|";
const RULE_RE = /^[a-z][a-z0-9-]{0,31}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const CONFIG_KEYS = new Set(["store", "clock", "rules", "maxAttempts", "onEvent"]);
const POLICY_KEYS = new Set(["burst", "refillMs"]);

const UNAVAILABLE: Decision = Object.freeze({ allowed: false, reason: "unavailable" });
const isInt = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
const own = (o: unknown, k: string): unknown => (typeof o === "object" && o !== null && Object.prototype.hasOwnProperty.call(o, k) ? (o as Record<string, unknown>)[k] : undefined);
const isFn = (v: unknown): boolean => typeof v === "function";
/** پورتِ تزریقی (نه داده‌ی کاربر): متدِ پروتوتایپ هم پذیرفته است. */
const hasFn = (o: unknown, k: string): boolean => typeof o === "object" && o !== null && isFn((o as Record<string, unknown>)[k]);

/** موضوعِ سنجش: رشتهٔ ۱..۲۰۰ نویسهٔ بی‌نویسهٔ کنترلی (IP نرمال‌شده، شناسهٔ دستگاه، …). */
export function isValidSubject(s: unknown): s is string {
  return typeof s === "string" && s.length >= 1 && s.length <= LIMITS.subjectMax && !CONTROL_RE.test(s);
}

export function createRateLimiter(config: LimiterConfig): Result<RateLimiter> {
  const issues: string[] = [];
  const c = config as unknown;
  if (typeof c !== "object" || c === null || Array.isArray(c)) return { ok: false, issues: ["config: شیء نیست"] };
  for (const k of Object.keys(c)) if (!CONFIG_KEYS.has(k)) issues.push(`config: کلیدِ ناشناخته`);
  const store = own(c, "store");
  if (!hasFn(store, "read") || !hasFn(store, "swap")) issues.push("store: read/swap لازم است");
  const clock = own(c, "clock");
  if (!hasFn(clock, "now")) issues.push("clock: now لازم است");
  const onEvent = own(c, "onEvent");
  if (onEvent !== undefined && !isFn(onEvent)) issues.push("onEvent: تابع نیست");
  const attemptsRaw = own(c, "maxAttempts");
  if (attemptsRaw !== undefined && !isInt(attemptsRaw, LIMITS.attempts.min, LIMITS.attempts.max)) issues.push(`maxAttempts: ${LIMITS.attempts.min}..${LIMITS.attempts.max}`);

  const policies = new Map<string, RatePolicy>();
  const rules = own(c, "rules");
  if (typeof rules !== "object" || rules === null || Array.isArray(rules)) issues.push("rules: شیء نیست");
  else {
    const names = Object.keys(rules);
    if (names.length < 1 || names.length > LIMITS.maxRules) issues.push(`rules: تعداد ۱..${LIMITS.maxRules}`);
    for (const name of names) {
      const p = own(rules, name);
      if (!RULE_RE.test(name)) { issues.push("rules: نامِ قاعدهٔ نامعتبر"); continue; }
      if (typeof p !== "object" || p === null || Array.isArray(p)) { issues.push(`rules.${name}: شیء نیست`); continue; }
      for (const k of Object.keys(p)) if (!POLICY_KEYS.has(k)) issues.push(`rules.${name}: کلیدِ ناشناخته`);
      const burst = own(p, "burst");
      const refillMs = own(p, "refillMs");
      if (!isInt(burst, LIMITS.burst.min, LIMITS.burst.max)) issues.push(`rules.${name}.burst: ${LIMITS.burst.min}..${LIMITS.burst.max}`);
      else if (!isInt(refillMs, LIMITS.refillMs.min, LIMITS.refillMs.max)) issues.push(`rules.${name}.refillMs: ${LIMITS.refillMs.min}..${LIMITS.refillMs.max}`);
      else policies.set(name, Object.freeze({ burst, refillMs }));
    }
  }
  if (issues.length > 0) return { ok: false, issues: Object.freeze(issues) };

  const st = store as { read(k: string): Promise<number | null>; swap(k: string, e: number | null, n: number, x: number): Promise<boolean> };
  const clk = clock as { now: () => number };
  const attempts = (attemptsRaw as number | undefined) ?? LIMITS.attempts.default;
  const emit = (e: RateEvent): void => {
    if (onEvent === undefined) return;
    try { (onEvent as (x: RateEvent) => void)(e); } catch { /* شنونده نباید تصمیم را بشکند */ }
  };

  async function checkOne(rule: unknown, subject: unknown): Promise<Decision> {
    const policy = typeof rule === "string" ? policies.get(rule) : undefined;
    if (policy === undefined || typeof rule !== "string" || !isValidSubject(subject)) {
      emit({ type: "ratelimit.invalid-input" });
      return UNAVAILABLE;
    }
    let now = Number.NaN;
    try { now = clk.now(); } catch { /* now = NaN */ }
    if (!Number.isSafeInteger(now) || now < 0) {
      emit({ type: "ratelimit.clock-invalid" });
      return UNAVAILABLE;
    }
    const key = KEY_PREFIX + rule + "|" + subject;
    const span = policy.burst * policy.refillMs;
    try {
      for (let i = 0; i < attempts; i++) {
        const stored = await st.read(key);
        if (stored !== null && !(Number.isSafeInteger(stored) && stored >= 0)) throw new Error("corrupt");
        // ترمیم: مقدارِ بیش از یک سطلِ کامل در آینده (اختلافِ ساعت/دستکاری) هرگز رخ نمی‌دهد؛ به یک سطلِ کامل برش می‌خورد و
        // **نوشته** می‌شود (فقط کران‌کردنِ خواندن کافی نیست: ردّ‌ها نمی‌نویسند و قفل تا آن آینده می‌ماند).
        let cur = stored;
        if (cur !== null && cur > now + span) {
          if (!(await st.swap(key, cur, now + span, now + span))) continue;
          emit({ type: "ratelimit.state-repaired", rule });
          cur = now + span;
        }
        const base = cur === null ? now : Math.max(cur, now);
        const next = base + policy.refillMs;
        if (next - now > span) {
          emit({ type: "ratelimit.limited", rule });
          return Object.freeze({ allowed: false, reason: "limited", retryAfterSec: Math.max(1, Math.ceil((next - span - now) / 1000)) });
        }
        if ((await st.swap(key, cur, next, next)) === true) return Object.freeze({ allowed: true, remaining: Math.floor((span - (next - now)) / policy.refillMs) });
      }
      emit({ type: "ratelimit.contention", rule });
      return UNAVAILABLE;
    } catch {
      emit({ type: "ratelimit.store-failed", rule });
      return UNAVAILABLE;
    }
  }

  async function checkAll(items: readonly CheckItem[]): Promise<Decision> {
    if (!Array.isArray(items) || items.length < 1 || items.length > LIMITS.maxChecks) {
      emit({ type: "ratelimit.invalid-input" });
      return UNAVAILABLE;
    }
    const ds: Decision[] = [];
    for (const it of items) ds.push(await checkOne(own(it, "rule"), own(it, "subject")));
    if (ds.some((d) => !d.allowed && d.reason === "unavailable")) return UNAVAILABLE;
    let retry = 0;
    let remaining = Number.MAX_SAFE_INTEGER;
    for (const d of ds) {
      if (d.allowed) remaining = Math.min(remaining, d.remaining);
      else if (d.reason === "limited") retry = Math.max(retry, d.retryAfterSec);
    }
    return retry > 0 ? Object.freeze({ allowed: false, reason: "limited", retryAfterSec: retry }) : Object.freeze({ allowed: true, remaining });
  }

  return { ok: true, value: Object.freeze({ checkAll, check: (rule: string, subject: string) => checkAll([{ rule, subject }]) }) };
}
