/**
 * rate-store-purge-bootstrap — بوتِ حلقهٔ نگهداشتِ ذخیرهٔ نرخ (ADR-0105). ترتیبِ کار (هر مرحله شکست‌بسته و بی‌پرتاب):
 *  ۱) `config` یک بار خوانده/تصویر می‌شود؛ ۲) env: خاموش ⇒ هیچ (حتی ظرف/پایگاه لمس نمی‌شود)؛ نامعتبر ⇒ `INVALID_ENV`؛
 *  ۳) ظرف: دستگیرهٔ موجود ⇒ `created:false` بی‌پایگاه؛ مقدارِ بیگانه ⇒ `STORE_INVALID` بی‌بازنویسی؛
 *  ۴) **اعتبارسنجیِ کاملِ بی‌پایگاه** (حلقهٔ آزمایشیِ هرگز-شروع‌نشده + ذخیرهٔ آزمایشی با پایگاهِ ساختگی) ⇒ `INVALID_CONFIG`؛ پیکربندیِ بد هیچ اتصالی نمی‌گیرد؛
 *  ۵) ادعای ظرف **همگام** (پیش از هر `await`) تا دو بوتِ هم‌زمان دو پایگاه/دو حلقه نسازند؛ ۶) بازکردنِ تنبلِ پایگاه ⇒ `DATABASE_UNAVAILABLE`؛
 *  ۷) ساختنِ ذخیرهٔ واقعی و حلقه و `start()` (شکست ⇒ `START_FAILED` و اجاره پس داده می‌شود)؛ ۸) ثبتِ شنوندهٔ سیگنال (SIGTERM/SIGINT ⇒ `stop()`؛ ماژول هرگز `exit` نمی‌زند).
 * اجاره فقط `release` می‌شود، هرگز `close`: استخر مالکِ برنامه/میزبان‌هاست و `stop()` دستیِ این حلقه نباید وبِ زنده را بی‌پایگاه کند.
 * هرگز مهاجرت نمی‌کند و حقی نمی‌دهد؛ نبودِ مهاجرت/حقِ DELETE در `status().loop.lastFailure` (`NOT_MIGRATED`/`42501`) دیده می‌شود، نه بلعیده.
 */
import { createPgRateStore } from "@/modules/rate-store-pg";
import type { PgRateStore, RatePgDatabase, RatePgResult, RatePgStoreOptions } from "@/modules/rate-store-pg";
import { createRatePurgeLoop } from "@/modules/rate-store-purge";
import type { PurgeLoopOptions, PurgeStatus, RatePurgeLoop } from "@/modules/rate-store-purge";
import { ENV_JITTER_PERCENT, ENV_ATTEMPT_DEADLINE_MS, ENV_BATCH_LIMIT, ENV_DRAIN_PAUSE_MS, ENV_INTERVAL_MS, ENV_MAX_BATCHES_PER_RUN, ENV_MAX_RETRY_MS, ENV_RETRY_MS, ENV_STORE_STATEMENT_TIMEOUT_MS, parseBootstrapEnv } from "./env";
import { claimSlot, readSlot, releaseSlot } from "./singleton";
import type {
  PurgeBootstrapConfig,
  PurgeBootstrapErrorCode,
  PurgeBootstrapEvent,
  PurgeBootstrapOutcome,
  PurgeHandleState,
  PurgeHandleStatus,
  PurgeHandleStopResult,
  PurgeSettings,
  PurgeSignal,
  PurgeSignalSource,
  PurgeStopTrigger,
  RatePurgeHandle,
} from "./types";

type Enabled = Extract<PurgeSettings, { enabled: true }>;
type CreateStore = (db: unknown, options: RatePgStoreOptions) => RatePgResult<PgRateStore>;

const defaultCreateStore: CreateStore = (db, options) => createPgRateStore(db as RatePgDatabase, options);

/** نامِ گزینهٔ حلقه ← نامِ متغیرِ env (برای پیامِ قابل‌اقدام)؛ نامِ نگاشت‌نشده فقط با فهرستِ سفیدِ نویسه می‌آید. */
const ISSUE_TO_ENV: Readonly<Record<string, string>> = Object.freeze({
  intervalMs: ENV_INTERVAL_MS,
  attemptDeadlineMs: ENV_ATTEMPT_DEADLINE_MS,
  storeStatementTimeoutMs: ENV_STORE_STATEMENT_TIMEOUT_MS,
  batchLimit: ENV_BATCH_LIMIT,
  maxBatchesPerRun: ENV_MAX_BATCHES_PER_RUN,
  drainPauseMs: ENV_DRAIN_PAUSE_MS,
  retryMs: ENV_RETRY_MS,
  maxRetryMs: ENV_MAX_RETRY_MS,
  jitterRatio: ENV_JITTER_PERCENT,
});
const SAFE_ISSUE = /^[A-Za-z0-9_:*<=.\-]{1,80}$/;
const issueName = (i: unknown): string => {
  if (typeof i !== "string") return "?";
  const mapped = Object.prototype.hasOwnProperty.call(ISSUE_TO_ENV, i) ? ISSUE_TO_ENV[i] : undefined;
  if (mapped !== undefined) return mapped;
  return SAFE_ISSUE.test(i) ? i : "?";
};

const failed = (code: PurgeBootstrapErrorCode, issues: readonly string[]): PurgeBootstrapOutcome => Object.freeze({ status: "failed" as const, code, issues: Object.freeze([...issues]) });

/** لاگ هرگز نمی‌پرتابد و وعدهٔ ردشده‌اش `unhandledRejection` نمی‌شود. */
function makeEmit(log: unknown): (event: PurgeBootstrapEvent) => void {
  return (event) => {
    if (typeof log !== "function") return;
    try {
      const r: unknown = (log as (e: PurgeBootstrapEvent) => unknown)(event);
      if (typeof r === "object" && r !== null && typeof (r as { then?: unknown }).then === "function") {
        (r as PromiseLike<unknown>).then(undefined, () => undefined);
      }
    } catch {
      // لاگ‌کننده خراب است؛ بوت/خاموشی نباید به آن وابسته باشد.
    }
  };
}

/**
 * ساعتِ حلقه (ADR-0107): همان ساعتِ تزریقیِ بوت، **فقط اگر شکلش درست باشد** (شیءِ دارای `now`)؛ ساعتِ خراب را ذخیره (`INVALID_CLOCK`) گزارش می‌کند و
 * حلقه آن را دوباره‌گزارش نمی‌کند (کدِ `issues` ی بوتِ موجود عوض نمی‌شود). دسترسیِ پرتاب‌کننده ⇒ «بی‌ساعت».
 */
function loopClock(clock: unknown): PurgeLoopOptions["clock"] | undefined {
  try {
    return typeof clock === "object" && clock !== null && typeof (clock as { now?: unknown }).now === "function" ? (clock as NonNullable<PurgeLoopOptions["clock"]>) : undefined;
  } catch {
    return undefined;
  }
}

function loopOptions(s: Enabled, store: PurgeLoopOptions["store"], timer: PurgeLoopOptions["timer"], random: unknown, clock: unknown, onEvent?: (event: unknown) => void): PurgeLoopOptions {
  const lc = loopClock(clock);
  return {
    store,
    timer,
    intervalMs: s.intervalMs,
    attemptDeadlineMs: s.attemptDeadlineMs,
    storeStatementTimeoutMs: s.storeStatementTimeoutMs,
    ...(s.batchLimit !== null ? { batchLimit: s.batchLimit } : {}),
    ...(s.maxBatchesPerRun !== null ? { maxBatchesPerRun: s.maxBatchesPerRun } : {}),
    ...(s.drainPauseMs !== null ? { drainPauseMs: s.drainPauseMs } : {}),
    ...(s.retryMs !== null ? { retryMs: s.retryMs } : {}),
    ...(s.maxRetryMs !== null ? { maxRetryMs: s.maxRetryMs } : {}),
    ...(s.jitterPercent !== null ? { jitterRatio: s.jitterPercent / 100 } : {}),
    // `random` فقط با لرزش می‌رود؛ نبودنش با لرزش ⇒ خطای پیکربندیِ حلقه (`random`).
    ...(typeof random === "function" ? { random: random as () => number } : {}),
    ...(lc !== undefined ? { clock: lc } : {}),
    ...(onEvent !== undefined ? { onEvent } : {}),
  };
}

const storeOptions = (s: Enabled, clock: RatePgStoreOptions["clock"]): RatePgStoreOptions => ({ clock, statementTimeoutMs: s.storeStatementTimeoutMs, ...(s.schema !== null ? { schema: s.schema } : {}) });

// ───── لاگِ دبونس‌شدهٔ شکستِ دسته‌ها (ADR-0108) ─────
/**

 * لاگِ دبونس‌شدهٔ شکستِ دسته‌های حلقهٔ نگهداشتِ ذخیرهٔ نرخ (ADR-0108). ورودی: رویدادهای `onEvent`ِ حلقه (`PurgeLoopEvent`)؛ خروجی: رویدادهای
 * `purge.loop.*` ی بوت. تا پیش از این، شکستِ پیاپی فقط در پروب دیده می‌شد و **هیچ لاگی** نداشت.
 *  - **دبونس:** شکستِ ۱ و ۲ بی‌صداست (یک پرشِ گذرا نباید لاگ بسازد). لاگ در شکستِ پیاپیِ شمارهٔ `T` (= ۳، هم‌آستانهٔ `LOOP_FAILING`ِ پروب)،
 *    سپس `2T`، `4T`، … می‌آید؛ حجمِ لاگ در یک خرابیِ بی‌پایان **لگاریتمی** است (نه یک خط به‌ازای هر دور، حتی با پس‌روی ۵ دقیقه‌ای).
 *  - **بازیابی:** `purge.loop.recovered` فقط اگر در همان دورهٔ شکست حداقل یک `failing` لاگ شده بود؛ شکستِ گذرای زیرِ آستانه بی‌لاگ می‌آید و می‌رود.
 *    هر دوره دقیقاً یک بازیابی دارد و موفقیت شمارنده را صفر می‌کند.
 *  - **halted:** توقفِ زمان‌بندی (`SCHEDULE_FAILED`) هر بار لاگ می‌شود (نادر و همیشه نیازمندِ اقدام است؛ دبونس ندارد).
 *  - **ورودیِ بی‌اعتماد:** شکلِ رویداد و کدها دوباره سنجیده می‌شوند (کدِ نامعتبر ⇒ `UNKNOWN`، SQLSTATE نامعتبر ⇒ `null`)، پرتابِ هر چیز بلعیده می‌شود.
 *    ساعت فقط برای فاصله‌ها (`sinceLastSuccessMs`/`downMs`) است و هرگز دبونس را تعیین نمی‌کند؛ ساعتِ بد ⇒ `null`.
 *  - هرگز متنِ خطا/کلید/SQL نمی‌گیرد؛ فقط کدِ بسته، SQLSTATE و عدد.
 */
type FailingEvent = Extract<PurgeBootstrapEvent, { type: "purge.loop.failing" }>;

/** شکستِ پیاپیِ نخستین لاگ؛ ثابتِ کد (همان منطقِ `FAILING_THRESHOLD` ی پروب، ADR-0106). */
const FAILURE_LOG_FIRST_AT = 3;
const FAILURE_CODE = /^[A-Z_]{1,32}$/;
const PG_SQLSTATE = /^[0-9A-Z]{5}$/;

const saturatingCount = (n: number): number => (n >= Number.MAX_SAFE_INTEGER ? Number.MAX_SAFE_INTEGER : n);

function readLogClock(clock: unknown): number | null {
  try {
    const now = typeof clock === "object" && clock !== null ? (clock as { now?: unknown }).now : undefined;
    if (typeof now !== "function") return null;
    const v: unknown = (now as () => unknown).call(clock);
    return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
  } catch {
    return null;
  }
}

const elapsed = (later: number | null, earlier: number | null): number | null => (later !== null && earlier !== null && later >= earlier ? later - earlier : null);

/** `emit` نمی‌پرتابد (بوت آن را بسته می‌کند)؛ بازگشتی تابعی است که هرگز نمی‌پرتابد. */
export function createPurgeFailureLog(deps: Readonly<{ emit: (event: PurgeBootstrapEvent) => void; clock: unknown }>): (event: unknown) => void {
  const { emit, clock } = deps;
  let streak = 0;
  let nextLogAt = FAILURE_LOG_FIRST_AT;
  let logged = false;
  let firstFailureAtMs: number | null = null;
  let lastSuccessAtMs: number | null = null;

  const reset = (): void => {
    streak = 0;
    nextLogAt = FAILURE_LOG_FIRST_AT;
    logged = false;
    firstFailureAtMs = null;
  };

  const onFailure = (code: unknown, pgCode: unknown): void => {
    streak = saturatingCount(streak + 1);
    const t = readLogClock(clock);
    if (streak === 1) firstFailureAtMs = t;
    if (streak < nextLogAt) return;
    const event: FailingEvent = Object.freeze({
      type: "purge.loop.failing" as const,
      code: (typeof code === "string" && FAILURE_CODE.test(code) ? code : "UNKNOWN") as FailingEvent["code"],
      pgCode: typeof pgCode === "string" && PG_SQLSTATE.test(pgCode) ? pgCode : null,
      consecutiveFailures: streak,
      sinceLastSuccessMs: elapsed(t, lastSuccessAtMs),
    });
    logged = true;
    nextLogAt = nextLogAt > Number.MAX_SAFE_INTEGER / 2 ? Number.POSITIVE_INFINITY : nextLogAt * 2;
    emit(event);
  };

  const onSuccess = (): void => {
    const t = readLogClock(clock);
    if (t !== null) lastSuccessAtMs = t;
    if (logged) emit(Object.freeze({ type: "purge.loop.recovered" as const, failedBatches: streak, downMs: elapsed(t, firstFailureAtMs) }));
    reset();
  };

  return (event: unknown): void => {
    try {
      if (typeof event !== "object" || event === null) return;
      const e = event as Record<string, unknown>;
      const type = e["type"];
      if (type === "halted") {
        if (e["reason"] === "SCHEDULE_FAILED") emit(Object.freeze({ type: "purge.loop.halted" as const, reason: "SCHEDULE_FAILED" as const }));
        return;
      }
      if (type !== "batch") return;
      const outcome = e["outcome"];
      if (outcome === "ok") onSuccess();
      else if (outcome === "failed" || outcome === "timed_out") onFailure(e["code"], e["pgCode"]);
    } catch {
      // لاگ هرگز حلقه را نمی‌شکند.
    }
  };
}

// ───── ناظرِ کهنگیِ «زنده ولی ساکت» (ADR-0109) ─────
/**
 * ناظرِ دوره‌ایِ کهنگی: هر `everyMs` یک بار `status()` ی حلقه را می‌خواند و اگر حلقهٔ `running` بیش از `STALE_LOG_GRACE_MS` از سررسیدِ پیشرفتش (`dueAtMs`)
 * دیر کرده باشد، **لاگ** می‌کند — همان تعریفِ `LOOP_STALE` ی پروب (ADR-0107) ولی برای اپراتورِ بی‌پروب. تا پیش از این، حلقه‌ای که تایمرش گم شده بود
 * (`consecutiveFailures=0`، بی‌رویداد) در لاگِ فرایند هیچ اثری نداشت.
 *  - **تعریفِ کهنگی از خودِ حلقه می‌آید** (`observedAtMs − dueAtMs`، یک ساعت)؛ ناظر ساعتِ جدا ندارد و دو ساعتِ ناهم‌مقیاس را نمی‌سنجد.
 *  - **دبونسِ شمارشی** مثلِ ADR-0108: بررسیِ ساکتِ ۱، ۲، ۴، ۸، … لاگ می‌شود (حجم لگاریتمی)؛ `unstalled` فقط پس از دوره‌ای که `stalled` لاگ شده بود.
 *  - **فقط `running`:** idle/halted/stopping دلیلِ ریشه‌ایِ دیگری دارند؛ شمارنده را بی‌صدا صفر می‌کنند. مهرِ نامعتبر/`null` (ساعتِ همان لحظه خراب) ⇒ همان بررسی نادیده، نه ساکت و نه تازه.
 *  - **شکست‌بسته و بی‌صدا نه:** زمان‌سنج نپذیرفت ⇒ `purge.watch.halted {SCHEDULE_FAILED}`؛ حلقه اصلاً مهرِ زمان نمی‌دهد ⇒ `{NO_TIMING}`؛ هر دو یک بار و ناظر می‌ایستد.
 *  - هرگز نمی‌پرتابد، `stop()` بعد از آن هرگز رویداد/زمان‌بندی نمی‌دهد، و هیچ متنِ خطا/کلید لاگ نمی‌شود (فقط عدد).
 */
type StalledEvent = Extract<PurgeBootstrapEvent, { type: "purge.loop.stalled" }>;

/** هم‌مقدارِ `STALE_GRACE_MS` ی ماژولِ پروب (آزمونِ tooling برابری را قفل می‌کند؛ ماژولِ بوت به پروب وابسته نیست). */
export const STALE_LOG_GRACE_MS = 30_000;
export const STALE_WATCH_MIN_MS = 1_000;
export const STALE_WATCH_MAX_MS = 3_600_000;

const isMs = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
export const isValidStaleWatchEvery = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= STALE_WATCH_MIN_MS && v <= STALE_WATCH_MAX_MS;

type WatchDeps = Readonly<{ emit: (event: PurgeBootstrapEvent) => void; timer: PurgeLoopOptions["timer"]; read: () => unknown; everyMs: number }>;

/** `emit` نمی‌پرتابد (بوت آن را بسته می‌کند)؛ `start`/`stop` هرگز نمی‌پرتابند و ایدمپوتنت‌اند. */
export function createPurgeStaleWatch(deps: WatchDeps): Readonly<{ start: () => void; stop: () => void }> {
  const { emit, timer, read, everyMs } = deps;
  let started = false;
  let stopped = false;
  let handle: unknown = null;
  let hasHandle = false;
  let staleChecks = 0;
  let nextLogAt = 1;
  let logged = false;
  let firstStaleAtMs: number | null = null;

  const resetEpisode = (): void => {
    staleChecks = 0;
    nextLogAt = 1;
    logged = false;
    firstStaleAtMs = null;
  };

  const halt = (reason: "SCHEDULE_FAILED" | "NO_TIMING"): void => {
    stopped = true;
    try {
      emit(Object.freeze({ type: "purge.watch.halted" as const, reason }));
    } catch {
      // `emit` قراردادی نمی‌پرتابد؛ کمربندِ دوم تا `start()` هرگز نپرتابد.
    }
  };

  const check = (): void => {
    let status: unknown;
    try {
      status = read();
    } catch {
      return; // خواندنِ وضعیت شکست خورد: «نمی‌دانم» ⇒ نه ساکت نه تازه.
    }
    if (typeof status !== "object" || status === null) return;
    const st = status as Record<string, unknown>;
    if (st["state"] !== "running") {
      resetEpisode();
      return;
    }
    if (!Object.hasOwn(st, "dueAtMs") || !Object.hasOwn(st, "observedAtMs") || !Object.hasOwn(st, "lastSuccessAtMs")) {
      halt("NO_TIMING");
      return;
    }
    const due = st["dueAtMs"];
    const observed = st["observedAtMs"];
    const last = st["lastSuccessAtMs"];
    if (!isMs(due) || !isMs(observed)) return; // ساعتِ همان لحظه خراب بود.
    const overdueMs = Math.max(0, observed - due);
    if (overdueMs <= STALE_LOG_GRACE_MS) {
      if (logged) emit(Object.freeze({ type: "purge.loop.unstalled" as const, staleChecks, staleForMs: elapsed(observed, firstStaleAtMs) }));
      resetEpisode();
      return;
    }
    staleChecks = saturatingCount(staleChecks + 1);
    if (staleChecks === 1) firstStaleAtMs = observed;
    if (staleChecks < nextLogAt) return;
    const event: StalledEvent = Object.freeze({
      type: "purge.loop.stalled" as const,
      overdueMs,
      lastSuccessAgeMs: isMs(last) ? Math.max(0, observed - last) : null,
      consecutiveChecks: staleChecks,
    });
    logged = true;
    nextLogAt = nextLogAt > Number.MAX_SAFE_INTEGER / 2 ? Number.POSITIVE_INFINITY : nextLogAt * 2;
    emit(event);
  };

  const schedule = (): void => {
    try {
      handle = timer.after(tick, everyMs);
      hasHandle = true;
    } catch {
      hasHandle = false;
      halt("SCHEDULE_FAILED");
    }
  };

  function tick(): void {
    hasHandle = false;
    handle = null;
    if (stopped) return;
    try {
      check();
    } catch {
      // ناظر هرگز زمان‌سنج/حلقه را نمی‌شکند.
    }
    if (!stopped) schedule();
  }

  return Object.freeze({
    start: (): void => {
      if (started || stopped) return;
      started = true;
      schedule();
    },
    stop: (): void => {
      stopped = true;
      if (!hasHandle) return;
      const h = handle;
      hasHandle = false;
      handle = null;
      try {
        timer.cancel(h);
      } catch {
        // برنداشتنِ زمان‌سنج خاموشی را نمی‌شکند.
      }
    },
  });
}

type Internals = Readonly<{ slotStore: unknown; emit: (e: PurgeBootstrapEvent) => void }>;

/** دستگیرهٔ یک بوت. `attach*` را فقط جریانِ بوتِ همین فایل صدا می‌زند. */
function createHandle(ctx: Internals) {
  let state: PurgeHandleState = "starting";
  let loop: RatePurgeLoop | null = null;
  let releaseLease: (() => unknown) | null = null;
  let detachSignals: () => void = () => undefined;
  let stopWatch: () => void = () => undefined;
  let trigger: PurgeStopTrigger | null = null;
  let stopRequested = false;
  let teardownPromise: Promise<PurgeHandleStopResult> | null = null;
  let settleStart: () => void = () => undefined;
  const startSettled = new Promise<void>((resolve) => {
    settleStart = resolve;
  });

  const status = (): PurgeHandleStatus => {
    let loopStatus: PurgeStatus | null = null;
    try {
      loopStatus = loop === null ? null : loop.status();
    } catch {
      loopStatus = null;
    }
    return Object.freeze({ state, loop: loopStatus });
  };

  /** هم‌زمان‌ها یک وعده را شریک‌اند؛ هرگز رد نمی‌شود. بدونِ `await startSettled` (جریانِ بوت خودش آن را صدا می‌زند). */
  const teardown = (): Promise<PurgeHandleStopResult> => {
    if (teardownPromise !== null) return teardownPromise;
    state = "stopping";
    teardownPromise = (async (): Promise<PurgeHandleStopResult> => {
      detachSignals();
      stopWatch(); // ناظرِ کهنگی پیش از ایستادنِ حلقه (در حالِ stopping نباید ساکت لاگ شود).
      let abandonedInFlight = false;
      const l = loop;
      if (l !== null) {
        try {
          abandonedInFlight = (await l.stop()).abandonedInFlight;
        } catch {
          abandonedInFlight = true; // قرارداد: stop نمی‌پرتابد؛ اگر پرتاب کرد، «پایانِ تمیز» ادعا نمی‌شود.
        }
      }
      let released = false;
      const rel = releaseLease;
      releaseLease = null;
      if (rel !== null) {
        try {
          await rel();
          released = true;
        } catch {
          released = false;
        }
      }
      state = "stopped";
      releaseSlot(ctx.slotStore, handle);
      if (trigger !== null) ctx.emit({ type: "purge.stopped", trigger, abandonedInFlight, released });
      return Object.freeze({ stopped: true as const, abandonedInFlight, released });
    })();
    return teardownPromise;
  };

  const stopWith = (t: PurgeStopTrigger): Promise<PurgeHandleStopResult> => {
    stopRequested = true;
    trigger ??= t;
    return startSettled.then(teardown);
  };

  const handle: RatePurgeHandle = Object.freeze({ status, stop: () => stopWith("manual") });

  return {
    handle,
    teardown,
    stopWith,
    isStopRequested: (): boolean => stopRequested,
    attachLease: (rel: () => unknown): void => {
      releaseLease = rel;
    },
    attachLoop: (l: RatePurgeLoop): void => {
      loop = l;
    },
    attachSignals: (d: () => void): void => {
      detachSignals = d;
    },
    attachWatch: (stop: () => void): void => {
      stopWatch = stop;
    },
    markRunning: (): void => {
      if (state === "starting") state = "running";
    },
    settleStart: (): void => settleStart(),
  };
}

function attachSignalListeners(signals: unknown, onSignal: () => void): { attached: boolean; detach: () => void } {
  if (typeof signals !== "object" || signals === null) return { attached: false, detach: () => undefined };
  const src = signals as Partial<PurgeSignalSource>;
  const on = src.on;
  const off = src.off;
  if (typeof on !== "function" || typeof off !== "function") return { attached: false, detach: () => undefined };
  const names: readonly PurgeSignal[] = ["SIGTERM", "SIGINT"];
  const registered: PurgeSignal[] = [];
  const detach = (): void => {
    for (const n of registered.splice(0)) {
      try {
        off.call(signals, n, onSignal);
      } catch {
        // برنداشتنِ شنونده خاموشی را نمی‌شکند.
      }
    }
  };
  try {
    for (const n of names) {
      on.call(signals, n, onSignal);
      registered.push(n);
    }
  } catch {
    detach();
    return { attached: false, detach: () => undefined };
  }
  return { attached: true, detach };
}

export async function startRatePurgeBootstrap(config: PurgeBootstrapConfig): Promise<PurgeBootstrapOutcome> {
  let emit: (e: PurgeBootstrapEvent) => void = () => undefined;
  const finish = (o: PurgeBootstrapOutcome): PurgeBootstrapOutcome => {
    if (o.status === "failed") emit({ type: "purge.failed", code: o.code, issues: o.issues });
    return o;
  };
  let mine: ReturnType<typeof createHandle> | null = null;
  try {
    // ۱) عکسِ یک‌باره از config (getterِ خصمانه دو پاسخ نمی‌دهد).
    if (typeof config !== "object" || config === null) return failed("INVALID_CONFIG", ["config باید شیء باشد."]);
    const c = config as Record<string, unknown>;
    const envRaw = c["env"];
    const storeRaw = c["store"];
    const openDatabase = c["openDatabase"];
    const timer = c["timer"];
    const clock = c["clock"];
    const random = c["random"];
    const signals = c["signals"];
    const createStoreRaw = c["createStore"];
    const staleEveryRaw = c["staleWatchEveryMs"];
    emit = makeEmit(c["log"]);

    // ۲) env.
    const env = parseBootstrapEnv(envRaw);
    if (!env.ok) return finish(failed("INVALID_ENV", env.issues));
    if (!env.value.enabled) {
      emit({ type: "purge.disabled" });
      return Object.freeze({ status: "disabled" as const });
    }
    const s: Enabled = env.value;

    // ۳) ظرف.
    const slot = readSlot(storeRaw);
    if (slot.kind === "handle") {
      emit({ type: "purge.started", created: false, signalsAttached: false });
      return Object.freeze({ status: "started" as const, created: false, handle: slot.handle });
    }
    if (slot.kind === "foreign") return finish(failed("STORE_INVALID", ["زیرِ کلیدِ حلقه مقدارِ بیگانه‌ای است (بازنویسی نمی‌شود)."]));
    if (slot.kind === "bad-store") return finish(failed("STORE_INVALID", ["store باید شیءِ خواندنی/نوشتنی باشد."]));
    if (typeof openDatabase !== "function") return finish(failed("INVALID_CONFIG", ["openDatabase باید تابع باشد."]));
    if (typeof timer !== "object" || timer === null) return finish(failed("INVALID_CONFIG", ["timer"]));
    const createStore: CreateStore = typeof createStoreRaw === "function" ? (createStoreRaw as CreateStore) : defaultCreateStore;
    const sOpts = storeOptions(s, clock as RatePgStoreOptions["clock"]);

    // ۴) اعتبارسنجیِ بی‌پایگاه: حلقهٔ آزمایشی (هرگز start نمی‌شود) و ذخیرهٔ آزمایشی با پایگاهِ ساختگیِ هرگز-صدا-نخورده.
    const dryLoop = createRatePurgeLoop(loopOptions(s, { purgeExpired: () => Promise.resolve(0) }, timer as PurgeLoopOptions["timer"], random, clock));
    const dryDb = { execute: () => Promise.reject(new Error("dry")), transaction: () => Promise.reject(new Error("dry")) };
    const dryStore = createStore(dryDb, sOpts);
    const problems: string[] = [];
    if (!dryLoop.ok) for (const i of dryLoop.error.issues) problems.push(issueName(i));
    if (typeof dryStore !== "object" || dryStore === null || dryStore.ok !== true) {
      const code = typeof dryStore === "object" && dryStore !== null && dryStore.ok === false && typeof dryStore.error === "object" && dryStore.error !== null ? String(dryStore.error.code).replace(/[^A-Z_]/g, "?").slice(0, 32) : "?";
      problems.push(`rate-store:${code} (RATE_PURGE_SCHEMA، ${ENV_STORE_STATEMENT_TIMEOUT_MS} یا ساعت)`);
    }
    if (staleEveryRaw !== undefined && !isValidStaleWatchEvery(staleEveryRaw)) problems.push("staleWatchEveryMs");
    if (problems.length > 0) return finish(failed("INVALID_CONFIG", problems));

    // ۵) ادعای ظرف — همگام، پیش از هر await.
    const ctx: Internals = { slotStore: storeRaw, emit };
    const h = createHandle(ctx);
    mine = h;
    if (!claimSlot(storeRaw, h.handle)) return finish(failed("STORE_INVALID", ["نوشتن در store ممکن نبود."]));

    // از این‌جا هر خروجِ شکست باید teardown و settleStart را صدا بزند.
    const abort = async (code: PurgeBootstrapErrorCode, issues: readonly string[]): Promise<PurgeBootstrapOutcome> => {
      try {
        await h.teardown();
      } finally {
        h.settleStart();
      }
      return finish(failed(code, issues));
    };

    // ۶) پایگاه.
    let opened: unknown;
    try {
      opened = await (openDatabase as () => unknown)();
    } catch {
      return await abort("DATABASE_UNAVAILABLE", ["openDatabase پرتاب کرد."]);
    }
    let db: unknown;
    let release: unknown;
    try {
      const o = opened as { db?: unknown; release?: unknown };
      db = typeof opened === "object" && opened !== null ? o.db : undefined;
      release = typeof opened === "object" && opened !== null ? o.release : undefined;
    } catch {
      return await abort("DATABASE_UNAVAILABLE", ["openDatabase نتیجهٔ ناخواندنی داد."]);
    }
    if (typeof release !== "function") return await abort("DATABASE_UNAVAILABLE", ["openDatabase باید release داشته باشد."]);
    h.attachLease(() => (release as () => unknown).call(opened));
    if (typeof db !== "object" || db === null) return await abort("DATABASE_UNAVAILABLE", ["openDatabase باید db بدهد."]);
    if (h.isStopRequested()) return await abort("START_FAILED", ["stopped-during-start"]);

    // ۷) ذخیره و حلقهٔ واقعی.
    let store: PgRateStore;
    let loop: RatePurgeLoop;
    try {
      const made = createStore(db, sOpts);
      if (made.ok !== true) return await abort("DATABASE_UNAVAILABLE", [`rate-store:${String(made.error.code).replace(/[^A-Z_]/g, "?").slice(0, 32)}`]);
      store = made.value;
      // لاگِ دبونس‌شدهٔ شکستِ دسته‌ها فقط روی حلقهٔ واقعی (ADR-0108)؛ حلقهٔ آزمایشیِ هرگز-شروع‌نشده رویدادی ندارد.
      const failureLog = createPurgeFailureLog({ emit: (e) => emit(e), clock });
      const l = createRatePurgeLoop(loopOptions(s, store, timer as PurgeLoopOptions["timer"], random, clock, failureLog));
      if (!l.ok) return await abort("INVALID_CONFIG", l.error.issues.map(issueName));
      loop = l.value;
    } catch {
      return await abort("START_FAILED", ["ساختنِ ذخیره/حلقه پرتاب کرد."]);
    }
    h.attachLoop(loop);
    const started = loop.start();
    if (!started.started) return await abort("START_FAILED", [started.reason]);
    // ناظرِ کهنگی (ADR-0109): فقط با گزینهٔ صریح و فقط روی حلقهٔ واقعیِ شروع‌شده؛ با خاموشیِ دستگیره پیش از حلقه متوقف می‌شود.
    if (isValidStaleWatchEvery(staleEveryRaw)) {
      const w = createPurgeStaleWatch({ emit: (e) => emit(e), timer: timer as PurgeLoopOptions["timer"], read: () => loop.status(), everyMs: staleEveryRaw });
      h.attachWatch(w.stop);
      w.start();
    }

    // ۸) سیگنال‌ها (غیرِ‌مرگبار: نصب‌نشدن فقط در رویداد دیده می‌شود).
    const sig = attachSignalListeners(signals, () => {
      void h.stopWith("signal");
    });
    h.attachSignals(sig.detach);
    h.markRunning();
    emit({ type: "purge.started", created: true, signalsAttached: sig.attached });
    h.settleStart();
    return Object.freeze({ status: "started" as const, created: true, handle: h.handle });
  } catch {
    // کمربندِ دوم: هیچ استثنایی از مرز بیرون نمی‌رود؛ اگر ظرف ادعا شده بود پاک می‌شود (نه دستگیرهٔ نیمه‌کاره روی singleton).
    if (mine !== null) {
      try {
        await mine.teardown();
      } catch {
        // teardown نمی‌پرتابد؛ کمربندِ سوم.
      }
      mine.settleStart();
    }
    return finish(failed("START_FAILED", ["خطای پیش‌بینی‌نشده در بوت."]));
  }
}
