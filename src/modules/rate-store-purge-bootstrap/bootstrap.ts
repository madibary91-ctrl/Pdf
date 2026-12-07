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

function loopOptions(s: Enabled, store: PurgeLoopOptions["store"], timer: PurgeLoopOptions["timer"], random: unknown, clock: unknown): PurgeLoopOptions {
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
  };
}

const storeOptions = (s: Enabled, clock: RatePgStoreOptions["clock"]): RatePgStoreOptions => ({ clock, statementTimeoutMs: s.storeStatementTimeoutMs, ...(s.schema !== null ? { schema: s.schema } : {}) });

type Internals = Readonly<{ slotStore: unknown; emit: (e: PurgeBootstrapEvent) => void }>;

/** دستگیرهٔ یک بوت. `attach*` را فقط جریانِ بوتِ همین فایل صدا می‌زند. */
function createHandle(ctx: Internals) {
  let state: PurgeHandleState = "starting";
  let loop: RatePurgeLoop | null = null;
  let releaseLease: (() => unknown) | null = null;
  let detachSignals: () => void = () => undefined;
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
      const l = createRatePurgeLoop(loopOptions(s, store, timer as PurgeLoopOptions["timer"], random, clock));
      if (!l.ok) return await abort("INVALID_CONFIG", l.error.issues.map(issueName));
      loop = l.value;
    } catch {
      return await abort("START_FAILED", ["ساختنِ ذخیره/حلقه پرتاب کرد."]);
    }
    h.attachLoop(loop);
    const started = loop.start();
    if (!started.started) return await abort("START_FAILED", [started.reason]);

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
