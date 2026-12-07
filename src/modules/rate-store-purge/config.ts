/** اعتبارسنجیِ گزینه‌های ساخت (ورودیِ ناشناخته؛ هر کلید یک بار خوانده می‌شود؛ هیچ مقداری بازتاب نمی‌شود). */
import type { PurgeConfigError, PurgeLoopOptions } from "./types";

type Range = Readonly<{ min: number; max: number }>;

/**
 * کران‌ها. `batchLimit` و `storeStatementTimeoutMs` عمداً کپیِ `STORE_LIMITS.purge` و `STORE_LIMITS.{min,max}TimeoutMs`ِ ذخیرهٔ PG‌اند
 * (این ماژول import ندارد)؛ برابری را `tooling/rate-store-purge-source.test.ts` قفل می‌کند.
 */
export const PURGE_LIMITS = Object.freeze({
  intervalMs: Object.freeze({ min: 1_000, max: 86_400_000 }),
  attemptDeadlineMs: Object.freeze({ min: 300, max: 300_000 }),
  storeStatementTimeoutMs: Object.freeze({ min: 100, max: 60_000 }),
  batchLimit: Object.freeze({ min: 1, max: 10_000, default: 1_000 }),
  maxBatchesPerRun: Object.freeze({ min: 1, max: 1_000, default: 20 }),
  drainPauseMs: Object.freeze({ min: 0, max: 60_000, default: 250 }),
  retryMs: Object.freeze({ min: 100, max: 3_600_000, default: 5_000 }),
  maxRetryMs: Object.freeze({ min: 100, max: 3_600_000, default: 300_000 }),
  jitterRatio: Object.freeze({ min: 0, max: 0.5, default: 0 }),
  /** هر تراکنشِ ذخیره تا سه دستور دارد (تنظیمِ مهلت، نگهبانِ جلسه، حذف) که هرکدام تا `statementTimeoutMs` وقت دارند. */
  statementsPerAttempt: 3,
});

const KEYS = [
  "store",
  "timer",
  "intervalMs",
  "attemptDeadlineMs",
  "storeStatementTimeoutMs",
  "batchLimit",
  "maxBatchesPerRun",
  "drainPauseMs",
  "retryMs",
  "maxRetryMs",
  "jitterRatio",
  "random",
  "clock",
  "onEvent",
] as const;

export type ParsedOptions = Readonly<{
  purge: (limit: number) => Promise<unknown>;
  after: (fn: () => void, ms: number) => unknown;
  cancel: (handle: unknown) => void;
  random: () => unknown;
  /** ساعتِ اختیاری؛ نبودن ⇒ `null` (فیلدهای مهرِ زمان اصلاً در `status()` نمی‌آیند). */
  now: (() => unknown) | null;
  /** شنوندهٔ اختیاریِ رویدادها (ADR-0108)؛ نبودن ⇒ `null`. با `this`ِ `undefined` صدا زده می‌شود. */
  onEvent: ((event: unknown) => unknown) | null;
  intervalMs: number;
  attemptDeadlineMs: number;
  batchLimit: number;
  maxBatchesPerRun: number;
  drainPauseMs: number;
  retryMs: number;
  maxRetryMs: number;
  jitterRatio: number;
}>;

const isInt = (v: unknown, r: Range): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= r.min && v <= r.max;
const isRatio = (v: unknown, r: Range): v is number => typeof v === "number" && Number.isFinite(v) && v >= r.min && v <= r.max;

function member(owner: unknown, key: string): unknown {
  try {
    return typeof owner === "object" && owner !== null ? (owner as Record<string, unknown>)[key] : undefined;
  } catch {
    return undefined; // دسترسی به کلید پرتاب کرد ⇒ نامعتبر
  }
}

export function parseOptions(options: unknown): { ok: true; value: ParsedOptions } | { ok: false; error: PurgeConfigError } {
  const issues: string[] = [];
  const bad = (): { ok: false; error: PurgeConfigError } => ({
    ok: false,
    error: Object.freeze({ code: "INVALID_CONFIG", message: "گزینه‌های حلقهٔ نگهداشتِ ذخیرهٔ نرخ نامعتبر است.", issues: Object.freeze(issues.slice(0, 20)) }),
  });
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    issues.push("options");
    return bad();
  }
  const got: Record<string, unknown> = {};
  try {
    for (const k of Object.keys(options)) if (!(KEYS as readonly string[]).includes(k)) issues.push(`unknown:${k.length <= 40 ? k : "?"}`);
    for (const k of KEYS) got[k] = (options as Record<string, unknown>)[k];
  } catch {
    issues.push("options");
    return bad();
  }
  const L = PURGE_LIMITS;
  const store = got["store"] as PurgeLoopOptions["store"] | undefined;
  const timer = got["timer"] as PurgeLoopOptions["timer"] | undefined;
  const purge = member(store, "purgeExpired");
  const after = member(timer, "after");
  const cancel = member(timer, "cancel");
  if (typeof purge !== "function") issues.push("store.purgeExpired");
  if (typeof after !== "function") issues.push("timer.after");
  if (typeof cancel !== "function") issues.push("timer.cancel");

  const need = (key: string, range: Range): number | undefined => {
    const v = got[key];
    if (isInt(v, range)) return v;
    issues.push(key);
    return undefined;
  };
  const opt = (key: string, range: Readonly<{ min: number; max: number; default: number }>): number | undefined => {
    const v = got[key];
    if (v === undefined) return range.default;
    if (isInt(v, range)) return v;
    issues.push(key);
    return undefined;
  };

  const intervalMs = need("intervalMs", L.intervalMs);
  const attemptDeadlineMs = need("attemptDeadlineMs", L.attemptDeadlineMs);
  const storeTimeout = need("storeStatementTimeoutMs", L.storeStatementTimeoutMs);
  const batchLimit = opt("batchLimit", L.batchLimit);
  const maxBatchesPerRun = opt("maxBatchesPerRun", L.maxBatchesPerRun);
  const drainPauseMs = opt("drainPauseMs", L.drainPauseMs);
  const retryMs = opt("retryMs", L.retryMs);
  const maxRetryMs = opt("maxRetryMs", L.maxRetryMs);

  let jitterRatio: number | undefined = L.jitterRatio.default;
  if (got["jitterRatio"] !== undefined) {
    if (isRatio(got["jitterRatio"], L.jitterRatio)) jitterRatio = got["jitterRatio"];
    else {
      issues.push("jitterRatio");
      jitterRatio = undefined;
    }
  }
  const random = got["random"];
  if (random !== undefined && typeof random !== "function") issues.push("random");
  if (jitterRatio !== undefined && jitterRatio > 0 && typeof random !== "function") issues.push("random");
  // ساعتِ اختیاری (ADR-0107): اگر داده شد باید شیءِ دارای `now` باشد (شکستِ بسته؛ ساعتِ نیمه‌کاره بی‌صدا «بی‌ساعت» نمی‌شود).
  const clock = got["clock"];
  const nowFn = clock === undefined ? undefined : member(clock, "now");
  if (clock !== undefined && typeof nowFn !== "function") issues.push("clock");
  // شنوندهٔ اختیاری (ADR-0108): نبودن مجاز؛ حضورِ غیرتابع (حتی `null`) شکستِ بسته است نه «بی‌شنونده».
  const onEvent = got["onEvent"];
  if (onEvent !== undefined && typeof onEvent !== "function") issues.push("onEvent");

  if (attemptDeadlineMs !== undefined && storeTimeout !== undefined && storeTimeout * L.statementsPerAttempt > attemptDeadlineMs) {
    issues.push("relation:3*storeStatementTimeoutMs<=attemptDeadlineMs");
  }
  if (retryMs !== undefined && maxRetryMs !== undefined && retryMs > maxRetryMs) issues.push("relation:retryMs<=maxRetryMs");
  if (issues.length > 0) return bad();

  const fnPurge = purge as (limit: number) => Promise<unknown>;
  const fnAfter = after as (fn: () => void, ms: number) => unknown;
  const fnCancel = cancel as (h: unknown) => void;
  const fnNow = typeof nowFn === "function" ? (nowFn as () => unknown) : undefined;
  const fnRandom = typeof random === "function" ? (random as () => unknown) : (): unknown => 0.5;
  return {
    ok: true,
    value: Object.freeze({
      purge: (limit: number) => fnPurge.call(store, limit),
      after: (fn: () => void, ms: number) => fnAfter.call(timer, fn, ms),
      cancel: (h: unknown) => void fnCancel.call(timer, h),
      random: () => fnRandom.call(undefined),
      now: fnNow === undefined ? null : () => fnNow.call(clock),
      onEvent: typeof onEvent === "function" ? (e: unknown) => (onEvent as (event: unknown) => unknown).call(undefined, e) : null,
      intervalMs: intervalMs as number,
      attemptDeadlineMs: attemptDeadlineMs as number,
      batchLimit: batchLimit as number,
      maxBatchesPerRun: maxBatchesPerRun as number,
      drainPauseMs: drainPauseMs as number,
      retryMs: retryMs as number,
      maxRetryMs: maxRetryMs as number,
      jitterRatio: jitterRatio as number,
    }),
  };
}
