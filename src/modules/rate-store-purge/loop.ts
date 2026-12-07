/**
 * حلقهٔ نگهداشتِ دوره‌ایِ ذخیرهٔ نرخ (ADR-0104): `store.purgeExpired(batchLimit)` را با زمان‌سنجِ تزریقی دوره‌ای صدا می‌زند.
 * - **دور و دسته:** هر دور با یک دسته آغاز می‌شود؛ اگر دسته «پُر» بود (`حذف‌شده === batchLimit`) پسماندِ بیشتری هست و دستهٔ بعد پس از
 *   `drainPauseMs` می‌آید، تا سقفِ `maxBatchesPerRun`. رسیدن به سقف با دستهٔ پُر ⇒ `saturated` و انتظارِ `intervalMs`: **بارِ پایگاه کران‌دار می‌ماند**
 *   (هرگز حلقهٔ بی‌پایانِ حذف) و پسماندِ فراتر از ظرفیت **دیده می‌شود** (نه بی‌صدا).
 * - **شکست ⇒ پس‌رویِ نمایی** (`retryMs·2^(n−1)` تا `maxRetryMs`)؛ دورِ شکست‌خورده همان‌جا تمام می‌شود و دورِ بعد از نو شروع می‌شود.
 * - **هرگز منتظرِ بی‌پایان نمی‌ماند:** هر دسته نگهبانِ مهلت دارد؛ دستهٔ بی‌پاسخ `timed_out` است و نتیجهٔ دیرهنگامش دورریخته می‌شود.
 * - نتیجهٔ ذخیره ورودیِ ناشناخته است: فقط عددِ صحیحِ امنِ `۰..batchLimit` پذیرفته می‌شود (غیرِ آن ⇒ `INVALID_RESULT`، نه «موفق»).
 * - شکستِ زمان‌بندی (`timer.after` پرتاب کرد) بی‌صدا نیست: حالتِ `halted`.
 * - هرگز نمی‌پرتابد و متنِ خطا را نمی‌گیرد؛ فقط کدِ بسته (و SQLSTATEِ پنج‌نویسه). هیچ زمان‌سنج/ساعت/محیطی را مستقیم نمی‌شناسد.
 */
import { parseOptions } from "./config";
import type {
  PurgeFailureCode,
  PurgeLoopEvent,
  PurgeOutcome,
  PurgeResult,
  PurgeLoopOptions,
  PurgeStartResult,
  PurgeState,
  PurgeStatus,
  PurgeStopResult,
  RatePurgeLoop,
} from "./types";

type Attempt = { done: boolean; watchdog: unknown };
type Classified = Readonly<{ outcome: PurgeOutcome; code: PurgeFailureCode | null; pg: string | null; count: number }>;

/** کدهای بستهٔ ذخیره که حلقه می‌شناسد؛ کدِ ناشناخته ⇒ `PURGE_THREW` (بی‌بازتابِ مقدار). */
const STORE_CODES: Readonly<Record<Exclude<PurgeFailureCode, "TIMED_OUT" | "PURGE_THREW" | "INVALID_RESULT">, true>> = Object.freeze({
  INVALID_INPUT: true,
  INVALID_ARGUMENT: true,
  INVALID_CLOCK: true,
  NOT_MIGRATED: true,
  MIGRATION_TAMPERED: true,
  MIGRATION_UNKNOWN: true,
  UNSAFE_SESSION: true,
  CORRUPT_DATA: true,
  DB_ERROR: true,
});

const TIMED_OUT: Classified = Object.freeze({ outcome: "timed_out", code: "TIMED_OUT", pg: null, count: 0 });
const failed = (code: PurgeFailureCode, pg: string | null = null): Classified => Object.freeze({ outcome: "failed", code, pg, count: 0 });
const SQLSTATE = /^[0-9A-Z]{5}$/;

const saturating = (n: number): number => (n >= Number.MAX_SAFE_INTEGER ? Number.MAX_SAFE_INTEGER : n);

/** نتیجهٔ ذخیره ورودیِ ناشناخته است: فقط عددِ صحیحِ امنِ `۰..limit` موفقیت است. */
function classifyResult(result: unknown, limit: number): Classified {
  if (typeof result !== "number" || !Number.isSafeInteger(result) || result < 0 || result > limit) return failed("INVALID_RESULT");
  return Object.freeze({ outcome: "ok", code: null, pg: null, count: result });
}

/** استثنا ورودیِ ناشناخته است: فقط `error.code`ِ بسته و `error.pgCode`ِ پنج‌نویسه خوانده می‌شود؛ هرگز `message`/`stack`/`cause`. */
function classifyError(e: unknown): Classified {
  try {
    const err = (e as { error?: unknown } | null | undefined)?.error;
    const code = (err as { code?: unknown } | null | undefined)?.code;
    if (typeof code === "string" && Object.prototype.hasOwnProperty.call(STORE_CODES, code)) {
      const pg = (err as { pgCode?: unknown }).pgCode;
      return failed(code as PurgeFailureCode, typeof pg === "string" && SQLSTATE.test(pg) ? pg : null);
    }
  } catch {
    // دسترسی پرتاب کرد ⇒ شکستِ ناشناخته
  }
  return failed("PURGE_THREW");
}

export function createRatePurgeLoop(options: PurgeLoopOptions): PurgeResult<RatePurgeLoop> {
  const parsed = parseOptions(options);
  if (!parsed.ok) return parsed;
  const { purge, after, cancel, random, now, onEvent, intervalMs, attemptDeadlineMs, batchLimit, maxBatchesPerRun, drainPauseMs, retryMs, maxRetryMs, jitterRatio } = parsed.value;

  let phase: PurgeState = "idle";
  let haltReason: "SCHEDULE_FAILED" | null = null;
  let generation = 0;
  let inflight: Attempt | null = null;
  let nextHandle: unknown;
  let hasNext = false;
  let stopPromise: Promise<PurgeStopResult> | undefined;
  let stopResolve: ((r: PurgeStopResult) => void) | undefined;

  let runs = 0;
  let batches = 0;
  let totalPurged = 0;
  let runPurged = 0;
  let runBatches = 0;
  let lastRunPurged = 0;
  let lastRunBatches = 0;
  let lastOutcome: PurgeOutcome | null = null;
  let failures = 0;
  let lastFailure: PurgeFailureCode | null = null;
  let lastPgCode: string | null = null;
  let saturated = false;
  let lastSuccessAtMs: number | null = null;
  let dueAtMs: number | null = null;
  let haltNotice = false;

  const safeCancel = (handle: unknown): void => {
    try {
      cancel(handle);
    } catch {
      // قرارداد: cancel نمی‌پرتابد؛ پرتاب نباید حلقه را بشکند.
    }
  };

  /** لرزشِ فقط رو به کاهش: `d·(1 − j·r)`؛ هرگز از `d` بیشتر نمی‌شود. `random` نامعتبر/پرتاب‌کننده ⇒ ۰٫۵. */
  const jitter = (base: number): number => {
    if (jitterRatio === 0) return base;
    let r: unknown;
    try {
      r = random();
    } catch {
      r = 0.5;
    }
    const x = typeof r === "number" && Number.isFinite(r) && r >= 0 && r < 1 ? r : 0.5;
    return Math.max(1, Math.round(base * (1 - jitterRatio * x)));
  };

  /** ساعتِ تزریقی ورودیِ ناشناخته است: فقط عددِ صحیحِ امنِ نامنفی مهر می‌شود؛ پرتاب/نامعتبر ⇒ `null` (هرگز شکستِ حلقه؛ ADR-0107). */
  const readNow = (): number | null => {
    try {
      const v = now === null ? undefined : now();
      return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
    } catch {
      return null;
    }
  };
  const dueIn = (delayMs: number): number | null => {
    const t = readNow();
    if (t === null) return null;
    const d = t + delayMs;
    return Number.isSafeInteger(d) ? d : null;
  };

  /** شنونده ورودیِ بی‌اعتماد است: پرتاب و وعدهٔ ردشده بلعیده می‌شوند و مقدارِ بازگشتی نادیده است (ADR-0108). */
  const notify = (event: PurgeLoopEvent): void => {
    if (onEvent === null) return;
    try {
      const r: unknown = onEvent(event);
      if (typeof r === "object" && r !== null && typeof (r as { then?: unknown }).then === "function") {
        (r as PromiseLike<unknown>).then(undefined, () => undefined);
      }
    } catch {
      // شنونده خراب است؛ حلقه به آن وابسته نیست.
    }
  };
  /** اعلانِ `halted` پس از اتمامِ کارِ جاری (نه میانِ `settle`) تا ترتیب «batch سپس halted» ثابت باشد. */
  const flushHalt = (): void => {
    if (!haltNotice) return;
    haltNotice = false;
    notify(Object.freeze({ type: "halted" as const, reason: "SCHEDULE_FAILED" as const }));
  };

  const backoff = (n: number): number => Math.min(maxRetryMs, retryMs * 2 ** Math.min(Math.max(n - 1, 0), 30));

  const halt = (): void => {
    phase = "halted";
    haltReason = "SCHEDULE_FAILED";
    dueAtMs = null;
    haltNotice = true;
  };

  /** پایانِ یک دور: شمارنده‌ها ثبت و صفر می‌شوند؛ `sat === null` ⇒ `saturated` دست‌نخورده. */
  function finishRun(sat: boolean | null): void {
    lastRunPurged = runPurged;
    lastRunBatches = runBatches;
    runs = saturating(runs + 1);
    runPurged = 0;
    runBatches = 0;
    if (sat !== null) saturated = sat;
  }

  function resolveStop(abandoned: boolean): void {
    phase = "idle";
    dueAtMs = null;
    const resolve = stopResolve;
    stopResolve = undefined;
    stopPromise = undefined;
    resolve!(Object.freeze({ stopped: true, abandonedInFlight: abandoned }));
  }

  /** رویداد فقط برای دسته‌ای که واقعاً تسویه شد (نتیجهٔ دیرهنگامِ دستهٔ رهاشده صدایی ندارد) و **پس از** کاملِ‌شدنِ وضعیت و زمان‌بندی. */
  function settle(attempt: Attempt, c: Classified, fromWatchdog: boolean): void {
    if (attempt.done) return;
    settleCore(attempt, c, fromWatchdog);
    notify(
      Object.freeze({
        type: "batch" as const,
        outcome: c.outcome,
        code: c.code,
        pgCode: c.pg,
        count: c.count,
        consecutiveFailures: failures,
      }),
    );
    flushHalt();
  }

  function settleCore(attempt: Attempt, c: Classified, fromWatchdog: boolean): void {
    attempt.done = true;
    if (!fromWatchdog) safeCancel(attempt.watchdog);
    inflight = null;
    lastOutcome = c.outcome;
    if (c.outcome === "ok") {
      failures = 0;
      lastFailure = null;
      lastPgCode = null;
      const t = readNow();
      if (t !== null) lastSuccessAtMs = t;
      totalPurged = saturating(totalPurged + c.count);
      runPurged = saturating(runPurged + c.count);
      runBatches += 1;
      if (phase === "stopping") {
        finishRun(null);
        resolveStop(false);
        return;
      }
      if (c.count === batchLimit && runBatches < maxBatchesPerRun) {
        schedule(drainPauseMs);
        return;
      }
      finishRun(c.count === batchLimit);
      schedule(jitter(intervalMs));
      return;
    }
    failures = saturating(failures + 1);
    lastFailure = c.code;
    lastPgCode = c.pg;
    finishRun(null);
    if (phase === "stopping") {
      resolveStop(c.outcome === "timed_out");
      return;
    }
    schedule(jitter(backoff(failures)));
  }

  function schedule(delayMs: number): void {
    const mine = generation;
    try {
      nextHandle = after(() => onTick(mine), delayMs);
      hasNext = true;
      dueAtMs = dueIn(delayMs);
    } catch {
      hasNext = false;
      halt();
    }
  }

  function onTick(mine: number): void {
    if (phase !== "running" || mine !== generation) return;
    hasNext = false;
    if (!launch()) halt();
    flushHalt();
  }

  /** نگهبانِ مهلت پیش از دسته بسته می‌شود تا هرگز دستهٔ بی‌نگهبان نداشته باشیم. */
  function launch(): boolean {
    const attempt: Attempt = { done: false, watchdog: undefined };
    try {
      attempt.watchdog = after(() => settle(attempt, TIMED_OUT, true), attemptDeadlineMs);
    } catch {
      return false;
    }
    inflight = attempt;
    dueAtMs = dueIn(attemptDeadlineMs);
    batches = saturating(batches + 1);
    new Promise<unknown>((resolve) => resolve(purge(batchLimit))).then(
      (r) => settle(attempt, classifyResult(r, batchLimit), false),
      (e: unknown) => settle(attempt, classifyError(e), false),
    );
    return true;
  }

  const start = (): PurgeStartResult => {
    if (phase === "running") return Object.freeze({ started: false, reason: "ALREADY_RUNNING" });
    if (phase === "stopping") return Object.freeze({ started: false, reason: "STOPPING" });
    generation += 1;
    haltReason = null;
    phase = "running";
    runPurged = 0;
    runBatches = 0;
    if (!launch()) {
      halt();
      flushHalt();
      return Object.freeze({ started: false, reason: "SCHEDULE_FAILED" });
    }
    return Object.freeze({ started: true });
  };

  const stop = (): Promise<PurgeStopResult> => {
    if (stopPromise !== undefined) return stopPromise;
    if (hasNext) {
      safeCancel(nextHandle);
      hasNext = false;
    }
    if (inflight === null) {
      phase = "idle";
      haltReason = null;
      dueAtMs = null;
      return Promise.resolve(Object.freeze({ stopped: true, abandonedInFlight: false }));
    }
    phase = "stopping";
    stopPromise = new Promise<PurgeStopResult>((resolve) => {
      stopResolve = resolve;
    });
    return stopPromise;
  };

  /** مهرهای زمان **فقط با ساعتِ تزریقی** در `status()` می‌آیند؛ بی‌ساعت ⇒ شکلِ وضعیت دقیقاً مثلِ پیش از ADR-0107. */
  const timing = (): Readonly<{ lastSuccessAtMs: number | null; dueAtMs: number | null; observedAtMs: number | null }> | null =>
    now === null ? null : { lastSuccessAtMs, dueAtMs: phase === "running" || phase === "stopping" ? dueAtMs : null, observedAtMs: readNow() };

  const status = (): PurgeStatus =>
    Object.freeze({
      state: phase,
      haltReason,
      inFlight: inflight !== null,
      runs,
      batches,
      totalPurged,
      lastRunPurged,
      lastRunBatches,
      lastOutcome,
      consecutiveFailures: failures,
      lastFailure,
      lastPgCode,
      saturated,
      ...timing(),
    });

  return { ok: true, value: Object.freeze({ start, stop, status }) };
}
