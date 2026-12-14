/**
 * rate-store-purge-bootstrap — نوع‌های عمومی (ADR-0105، برشِ ۰۱۰۴؛ گامِ ۱ی «گام بعد»ِ تحویل ۰۱۰۳).
 * این ماژول فقط **مرزِ برنامه** را می‌سازد: سیاستِ env (پیش‌فرض خاموش، شکست‌بسته) ← اعتبارسنجیِ بی‌پایگاه ← بازکردنِ تنبلِ پایگاه ←
 * `createPgRateStore` ← `createRatePurgeLoop` ← singleton روی ظرفِ تزریقی ← خاموشیِ مرتب. هیچ‌چیزِ فرایندی (`process`، `Date`، `Math.random`،
 * `setTimeout`، `console`) را نمی‌شناسد؛ ساعت/زمان‌سنج/تصادف/سیگنال/لاگ همه از گلوی `src/instrumentation-rate-purge.ts` تزریق می‌شوند.
 */
import type { PurgeFailureCode, PurgeStatus, PurgeTimer } from "@/modules/rate-store-purge";
import type { PgRateStore, RatePgClock, RatePgResult, RatePgStoreOptions } from "@/modules/rate-store-pg";

/** پیام‌ها و کدها فقط نامِ متغیر/گزینه و کدِ بسته‌اند، هرگز مقدار (حتی اگر رشتهٔ اتصال یا کلید در متغیرِ اشتباه باشد). */
export type PurgeBootstrapErrorCode = "INVALID_ENV" | "INVALID_CONFIG" | "STORE_INVALID" | "DATABASE_UNAVAILABLE" | "START_FAILED";

/** تنظیماتِ فعالِ حلقه؛ سه عددِ نخست الزامی‌اند (ADR-0104 بند ۵: پیش‌فرضِ «خوب» می‌توانست رابطهٔ ۳× را بی‌صدا نقض کند). */
export type PurgeSettings =
  | Readonly<{ enabled: false }>
  | Readonly<{
      enabled: true;
      intervalMs: number;
      attemptDeadlineMs: number;
      storeStatementTimeoutMs: number;
      batchLimit: number | null;
      maxBatchesPerRun: number | null;
      drainPauseMs: number | null;
      retryMs: number | null;
      maxRetryMs: number | null;
      /** درصدِ صحیح ۱..۵۰ (`RATE_PURGE_JITTER_PERCENT`)؛ `null` = بی‌لرزش. */
      jitterPercent: number | null;
      schema: string | null;
    }>;

export type EnvResult = Readonly<{ ok: true; value: PurgeSettings }> | Readonly<{ ok: false; issues: readonly string[] }>;

/** پایگاهِ بازشده (هم‌شکلِ `openSharedDatabase`). `release` پس‌دادنِ اجاره **بی‌بستنِ** استخر است؛ `close` را این ماژول هرگز صدا نمی‌زند. */
export type PurgeOpenedDatabase = Readonly<{
  db: unknown;
  close?: () => unknown;
  release: () => unknown;
}>;

/** منبعِ سیگنال (هم‌شکلِ `SignalSource`ِ settlement-host؛ کپیِ ساختاری، نه import). */
export type PurgeSignal = "SIGTERM" | "SIGINT";
export type PurgeSignalSource = Readonly<{
  on: (signal: PurgeSignal, listener: () => void) => unknown;
  off: (signal: PurgeSignal, listener: () => void) => unknown;
}>;

export type PurgeStopTrigger = "signal" | "manual";

/** رویدادهای بسته برای لاگ ساختاریافته. هیچ مقدارِ محیط، پیامِ خطای پایگاه یا رشتهٔ اتصالی در آن نیست. */
export type PurgeBootstrapEvent =
  | Readonly<{ type: "purge.disabled" }>
  | Readonly<{ type: "purge.started"; created: boolean; signalsAttached: boolean }>
  | Readonly<{ type: "purge.failed"; code: PurgeBootstrapErrorCode; issues: readonly string[] }>
  | Readonly<{ type: "purge.stopped"; trigger: PurgeStopTrigger; abandonedInFlight: boolean; released: boolean }>
  /** شکستِ پیاپیِ دسته‌ها (دبونس‌شده: ۳، ۶، ۱۲، …؛ ADR-0108). `code` کدِ بستهٔ حلقه یا `UNKNOWN`؛ `pgCode` فقط SQLSTATEِ پنج‌نویسه. */
  | Readonly<{ type: "purge.loop.failing"; code: PurgeFailureCode | "UNKNOWN"; pgCode: string | null; consecutiveFailures: number; sinceLastSuccessMs: number | null }>
  /** فقط پس از دوره‌ای که `failing` لاگ شده بود؛ `downMs` از نخستین شکستِ دوره (یا `null` با ساعتِ بد). */
  | Readonly<{ type: "purge.loop.recovered"; failedBatches: number; downMs: number | null }>
  /** زمان‌بندیِ حلقه شکست خورد و حلقه خاموش است (نیازمندِ اقدام؛ بی‌دبونس). */
  | Readonly<{ type: "purge.loop.halted"; reason: "SCHEDULE_FAILED" }>
  /**
   * «زنده ولی ساکت» (ADR-0109): سررسیدِ پیشرفتِ حلقه بیش از ۳۰ ثانیه (هم‌مرزِ `STALE_GRACE_MS` ی پروب) گذشته. دبونس‌شده: بررسیِ ساکتِ ۱، ۲، ۴، ۸، …
   * `consecutiveChecks` شمارِ بررسی‌های پیاپیِ ساکت؛ `lastSuccessAgeMs` از آخرین موفقیتِ حلقه (`null` اگر هنوز نبوده/ساعتِ بد).
   */
  | Readonly<{ type: "purge.loop.stalled"; overdueMs: number; lastSuccessAgeMs: number | null; consecutiveChecks: number }>
  /** فقط پس از دوره‌ای که `stalled` لاگ شده بود؛ `staleForMs` از نخستین بررسیِ ساکت (`null` با ساعتِ بد). */
  | Readonly<{ type: "purge.loop.unstalled"; staleChecks: number; staleForMs: number | null }>
  /** ناظرِ کهنگی خودش ایستاد (نیازمندِ اقدام؛ بی‌دبونس): `SCHEDULE_FAILED` زمان‌سنج نپذیرفت، `NO_TIMING` حلقه مهرِ زمان گزارش نکرد. */
  | Readonly<{ type: "purge.watch.halted"; reason: "SCHEDULE_FAILED" | "NO_TIMING" }>;

export type PurgeHandleState = "starting" | "running" | "stopping" | "stopped";

export type PurgeHandleStatus = Readonly<{
  state: PurgeHandleState;
  /** وضعیتِ حلقه؛ `null` تا پیش از ساخته‌شدنِ حلقه (starting) و پس از توقف. */
  loop: PurgeStatus | null;
}>;

export type PurgeHandleStopResult = Readonly<{ stopped: true; abandonedInFlight: boolean; released: boolean }>;

/** دستگیرهٔ حلقه روی singleton؛ هیچ متدی نمی‌پرتابد. */
export interface RatePurgeHandle {
  /** همگام و بی‌I/O. */
  status(): PurgeHandleStatus;
  /** خاموشیِ مرتب: سیگنال‌ها را برمی‌دارد، حلقه را (حداکثر تا `attemptDeadlineMs`) می‌ایستاند و **اجارهٔ** پایگاه را پس می‌دهد (استخر بسته نمی‌شود). هم‌زمان‌ها یک وعده را شریک‌اند. */
  stop(): Promise<PurgeHandleStopResult>;
}

export type PurgeBootstrapOutcome =
  | Readonly<{ status: "disabled" }>
  /** `created:false` ⇒ دستگیره از پیش بوده (یا هم‌زمانِ دیگری در حالِ بوت است)؛ هیچ پایگاهِ تازه‌ای باز نشد. */
  | Readonly<{ status: "started"; created: boolean; handle: RatePurgeHandle }>
  | Readonly<{ status: "failed"; code: PurgeBootstrapErrorCode; issues: readonly string[] }>;

/** ورودی `unknown` است و روی مرز اعتبارسنجی می‌شود؛ این نوع فقط مستند است. */
export type PurgeBootstrapConfig = Readonly<{
  /** نقشهٔ متغیرهای محیط (مثلاً `process.env`)؛ ماژول خودش `process` را نمی‌خواند. */
  env: Readonly<Record<string, string | undefined>>;
  /** ظرفِ singleton (مثلاً `globalThis`). */
  store: unknown;
  /** فقط وقتی `on` و پیکربندی معتبر است و دستگیره‌ای از پیش نیست صدا زده می‌شود. */
  openDatabase: () => PurgeOpenedDatabase | Promise<PurgeOpenedDatabase>;
  timer: PurgeTimer;
  /** همان ساعتِ ذخیرهٔ نرخ (میلی‌ثانیهٔ epoch). */
  clock: RatePgClock;
  /** `() => [0,1)`؛ فقط وقتی `RATE_PURGE_JITTER_PERCENT` تنظیم است الزامی است. */
  random?: () => number;
  /** نبود/`false` ⇒ بدونِ خاموشیِ سیگنال‌محور (فقط `handle.stop()`). */
  signals?: PurgeSignalSource | false;
  log?: (event: PurgeBootstrapEvent) => unknown;
  /**
   * ناظرِ **اختیاریِ** کهنگی (ADR-0109): هر این‌قدر میلی‌ثانیه (عددِ صحیحِ ۱۰۰۰ تا ۳٬۶۰۰٬۰۰۰) `status()` ی حلقه را می‌سنجد و «زنده ولی ساکت» را لاگ می‌کند.
   * نبود ⇒ هیچ زمان‌سنجِ اضافه‌ای نیست و رفتار مثلِ پیش؛ مقدارِ نامعتبر ⇒ `INVALID_CONFIG` (بی‌اتصال). با `timer`ِ همین پیکربندی کار می‌کند.
   */
  staleWatchEveryMs?: number;
  /** فقط برای آزمون (درز ساختِ ذخیره)؛ پیش‌فرض `createPgRateStore`. */
  createStore?: (db: unknown, options: RatePgStoreOptions) => RatePgResult<PgRateStore>;
}>;
