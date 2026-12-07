/**
 * rate-purge-probe — اعتبارسنجیِ سختِ خروجیِ منبع. ورودی `unknown`؛ فیلدهای اضافه نادیده، فیلدِ ناقص/بیرون از مجموعهٔ بسته ⇒ `null`
 * (⇒ «INVALID_SNAPSHOT»). هیچ رشتهٔ آزادی به بدنهٔ پروب نمی‌رسد: فقط الگوهای بستهٔ زیر.
 */
import type { BootFailureCode, HandleState, LoopState, LoopView, Snapshot, Timing } from "./types";

export const BOOT_FAILURE_CODES: readonly BootFailureCode[] = Object.freeze(["INVALID_ENV", "INVALID_CONFIG", "STORE_INVALID", "DATABASE_UNAVAILABLE", "START_FAILED"] as const);
const HANDLE_STATES: readonly HandleState[] = ["starting", "running", "stopping", "stopped"];
const LOOP_STATES: readonly LoopState[] = ["idle", "running", "stopping", "halted"];
const FAILURE_PATTERN = /^[A-Z][A-Z0-9_]{0,39}$/;
const PG_CODE_PATTERN = /^[0-9A-Z]{5}$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

/** فیلدها را با `Object.hasOwn` می‌خوانیم تا ویژگیِ ارثیِ prototype (آلودگی) هرگز نتیجه را نسازد. */
const own = (o: Record<string, unknown>, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);

export function parseLoop(v: unknown): LoopView | null {
  if (!isObject(v)) return null;
  const state = own(v, "state");
  const haltReason = own(v, "haltReason");
  const inFlight = own(v, "inFlight");
  const runs = own(v, "runs");
  const consecutiveFailures = own(v, "consecutiveFailures");
  const lastFailure = own(v, "lastFailure");
  const lastPgCode = own(v, "lastPgCode");
  const saturated = own(v, "saturated");
  if (typeof state !== "string" || !LOOP_STATES.includes(state as LoopState)) return null;
  if (haltReason !== null && haltReason !== "SCHEDULE_FAILED") return null;
  if (typeof inFlight !== "boolean" || typeof saturated !== "boolean") return null;
  if (!isCount(runs) || !isCount(consecutiveFailures)) return null;
  if (lastFailure !== null && !(typeof lastFailure === "string" && FAILURE_PATTERN.test(lastFailure))) return null;
  if (lastPgCode !== null && !(typeof lastPgCode === "string" && PG_CODE_PATTERN.test(lastPgCode))) return null;
  return { state: state as LoopState, haltReason, inFlight, runs, consecutiveFailures, lastFailure, lastPgCode, saturated };
}

/** مهرهای زمان (ADR-0107): همه عددِ صحیحِ ایمنِ نامنفی؛ `dueAtMs`/`lastSuccessAtMs` می‌توانند `null` باشند؛ هر چیزِ دیگر ⇒ `null`. */
export function parseTiming(v: unknown): Timing | null {
  if (!isObject(v)) return null;
  const nowMs = own(v, "nowMs");
  const dueAtMs = own(v, "dueAtMs");
  const lastSuccessAtMs = own(v, "lastSuccessAtMs");
  if (!isCount(nowMs)) return null;
  if (dueAtMs !== null && !isCount(dueAtMs)) return null;
  if (lastSuccessAtMs !== null && !isCount(lastSuccessAtMs)) return null;
  return { nowMs, dueAtMs, lastSuccessAtMs };
}

export function parseSnapshot(v: unknown): Snapshot | null {
  if (!isObject(v)) return null;
  const phase = own(v, "phase");
  if (phase === "disabled") return { phase: "disabled" };
  if (phase === "failed") {
    const code = own(v, "code");
    return typeof code === "string" && BOOT_FAILURE_CODES.includes(code as BootFailureCode) ? { phase: "failed", code: code as BootFailureCode } : null;
  }
  if (phase === "active") {
    const handle = own(v, "handle");
    if (typeof handle !== "string" || !HANDLE_STATES.includes(handle as HandleState)) return null;
    const rawLoop = own(v, "loop");
    // `timing` اختیاری است: نبودنِ کلید = گزارش‌نشده؛ کلیدِ موجودِ نامعتبر (حتی `null`/`undefined` صریح) ⇒ نمایشِ نامعتبر.
    const timing = Object.hasOwn(v, "timing") ? parseTiming(v["timing"]) : undefined;
    if (timing === null) return null;
    const extra = timing === undefined ? {} : { timing };
    if (rawLoop === null) return { phase: "active", handle: handle as HandleState, loop: null, ...extra };
    const loop = parseLoop(rawLoop);
    return loop === null ? null : { phase: "active", handle: handle as HandleState, loop, ...extra };
  }
  return null;
}
