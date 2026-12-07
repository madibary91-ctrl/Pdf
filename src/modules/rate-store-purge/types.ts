/**
 * نوع‌های «حلقهٔ نگهداشتِ دوره‌ایِ ذخیرهٔ نرخ» (ADR-0104، برشِ ۰۱۰۳؛ گامِ ۱ی «گام بعد»ِ تحویل ۰۱۰۲).
 * زمان‌سنج و ذخیره پورت‌های تزریقی‌اند؛ این ماژول `setTimeout`، `Date`، `process` و هیچ ماژولِ دیگری را نمی‌شناسد
 * (سازگاریِ ساختاری با `createPgRateStore` و زمان‌سنجِ ریشه را آزمونِ `tooling/rate-store-purge-*.test.ts` قفل می‌کند).
 */

/** هم‌شکلِ `RefreshTimer`/`LoopTimer`؛ `after` باید با ورودیِ نامعتبر بپرتابد (شکستِ بسته). */
export interface PurgeTimer {
  after(fn: () => void, ms: number): unknown;
  cancel(handle: unknown): void;
}

/**
 * ساعتِ تزریقیِ **اختیاریِ** حلقه (ADR-0107): فقط برای مهرِ زمانِ `lastSuccessAtMs`/`dueAtMs` در `status()`؛ هرگز تصمیمِ زمان‌بندی از آن گرفته نمی‌شود
 * (زمان‌بندی فقط با `timer`). نبودنِ ساعت ⇒ هر دو `null` و رفتارِ حلقه دقیقاً مثلِ پیش. مقدارِ نامعتبر/پرتاب ⇒ آن مهر `null`/بی‌به‌روزرسانی، هرگز شکستِ حلقه.
 */
export interface PurgeClock {
  now(): number;
}

/** کوچک‌ترین بخشِ `PgRateStore` که حلقه لازم دارد؛ نتیجه ورودیِ ناشناخته است و بازبینی می‌شود. */
export interface PurgeableStore {
  purgeExpired(limit?: number): Promise<number>;
}

export type PurgeLoopOptions = Readonly<{
  store: PurgeableStore;
  timer: PurgeTimer;
  /** فاصلهٔ پایانِ یک «دور» (یک یا چند دسته) تا آغازِ دورِ بعد. */
  intervalMs: number;
  /** سقفِ انتظارِ حلقه برای **یک دسته**؛ پس از آن دسته «بی‌پاسخ» حساب می‌شود و حلقه با پس‌رویِ نمایی ادامه می‌دهد. */
  attemptDeadlineMs: number;
  /** همان `statementTimeoutMs`ِ ذخیره (برای سنجشِ رابطه؛ حلقه آن را به ذخیره نمی‌دهد). */
  storeStatementTimeoutMs: number;
  /** اندازهٔ هر دسته (`purgeExpired(limit)`)؛ پیش‌فرض ۱۰۰۰. */
  batchLimit?: number;
  /** سقفِ دسته‌های پیاپیِ پُر در یک دور؛ رسیدن به آن ⇒ `saturated` و انتظارِ `intervalMs` (بارِ پایگاه کران‌دار می‌ماند)؛ پیش‌فرض ۲۰. */
  maxBatchesPerRun?: number;
  /** مکثِ میانِ دسته‌های پیاپیِ پُر؛ پیش‌فرض ۲۵۰. */
  drainPauseMs?: number;
  /** نخستین فاصلهٔ پسِ شکست؛ دوبرابر می‌شود تا `maxRetryMs`؛ پیش‌فرض ۵۰۰۰. */
  retryMs?: number;
  /** سقفِ پس‌رویِ نمایی؛ پیش‌فرض ۳۰۰٬۰۰۰. */
  maxRetryMs?: number;
  /** لرزشِ **فقط رو به کاهش** در فاصله‌های دور/شکست (`d·(1 − j·r)`) تا نمونه‌های هم‌زمان همگام نشوند؛ ۰ تا ۰٫۵؛ پیش‌فرض ۰ (بی‌لرزش). */
  jitterRatio?: number;
  /** `() => [0,1)`؛ فقط وقتی `jitterRatio > 0` الزامی است. مقدارِ نامعتبر ⇒ ۰٫۵ (نه شکست). */
  random?: () => number;
  /** ساعتِ اختیاری برای مهرِ زمانِ `status()` (ADR-0107)؛ نبودن ⇒ `lastSuccessAtMs`/`dueAtMs` اصلاً در وضعیت نمی‌آیند. */
  clock?: PurgeClock;
  /**
   * شنوندهٔ **اختیاریِ** رویدادهای حلقه (ADR-0108): پس از هر دستهٔ پایان‌یافته (`batch`) و پس از توقفِ زمان‌بندی (`halted`) صدا زده می‌شود.
   * **همیشه پس از آن‌که وضعیت و زمان‌بندیِ بعدی کامل شد** (شنونده می‌تواند `stop()`/`start()` بزند) و هرگز رفتارِ حلقه را عوض نمی‌کند:
   * پرتاب و وعدهٔ ردشده بلعیده می‌شوند، مقدارِ بازگشتی نادیده است و حلقه منتظرش نمی‌ماند. نبودن ⇒ رفتارِ دقیقاً مثلِ پیش.
   */
  onEvent?: (event: PurgeLoopEvent) => unknown;
}>;

/**
 * رویدادِ بستهٔ حلقه (ADR-0108)؛ فقط کدهای بسته و شمارنده — هرگز متنِ خطا/کلید/SQL.
 * - `batch`: یک دسته تمام شد؛ `consecutiveFailures` پس از همین دسته (در موفقیت ۰). دستهٔ رهاشده‌ای که نتیجه‌اش دیر می‌رسد رویداد **نمی‌دهد** (`attempt.done`).
 * - `halted`: زمان‌بندی شکست خورد و حلقه خاموش شد (همان `haltReason` ی `status()`)؛ **پس از** رویدادِ `batch`ِ همان لحظه می‌آید.
 */
export type PurgeLoopEvent =
  | Readonly<{
      type: "batch";
      outcome: PurgeOutcome;
      code: PurgeFailureCode | null;
      pgCode: string | null;
      count: number;
      consecutiveFailures: number;
    }>
  | Readonly<{ type: "halted"; reason: "SCHEDULE_FAILED" }>;

export type PurgeConfigError = Readonly<{ code: "INVALID_CONFIG"; message: string; issues: readonly string[] }>;
export type PurgeResult<T> = Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; error: PurgeConfigError }>;

/**
 * کدِ شکستِ یک دسته: کدهای بستهٔ `RatePgErrorCode` (کپیِ ساختاری؛ برابری با ماژولِ ذخیره را `tsc` در tooling قفل می‌کند) +
 * سه کدِ خودِ حلقه. هرگز متنِ خطا، کلید (IP) یا SQL.
 */
export type PurgeFailureCode =
  | "INVALID_INPUT"
  | "INVALID_ARGUMENT"
  | "INVALID_CLOCK"
  | "NOT_MIGRATED"
  | "MIGRATION_TAMPERED"
  | "MIGRATION_UNKNOWN"
  | "UNSAFE_SESSION"
  | "CORRUPT_DATA"
  | "DB_ERROR"
  | "TIMED_OUT"
  | "PURGE_THREW"
  | "INVALID_RESULT";

export type PurgeOutcome = "ok" | "failed" | "timed_out";

/**
 * - `idle`: کار نمی‌کند. - `running`: فعال. - `stopping`: `stop()` منتظرِ پایانِ دستهٔ در جریان است (حداکثر `attemptDeadlineMs`).
 * - `halted`: زمان‌بندی شکست خورد (`SCHEDULE_FAILED`)؛ حلقه خاموش است و **بی‌صدا نیست** (وضعیت و `start()` دوباره).
 */
export type PurgeState = "idle" | "running" | "stopping" | "halted";

export type PurgeStatus = Readonly<{
  state: PurgeState;
  haltReason: "SCHEDULE_FAILED" | null;
  inFlight: boolean;
  /** دورهای پایان‌یافته (موفق یا شکست‌خورده). */
  runs: number;
  /** دسته‌های آغازشده. */
  batches: number;
  /** جمعِ ردیف‌های پاک‌شده (اشباع‌شونده در `MAX_SAFE_INTEGER`). */
  totalPurged: number;
  /** ردیف‌های پاک‌شدهٔ آخرین دورِ پایان‌یافته (در شکست: تا پیش از آن). */
  lastRunPurged: number;
  lastRunBatches: number;
  lastOutcome: PurgeOutcome | null;
  consecutiveFailures: number;
  lastFailure: PurgeFailureCode | null;
  /** فقط SQLSTATEِ پنج‌نویسه (مثلاً `42501` = حقِ DELETE نیست) یا `null`. */
  lastPgCode: string | null;
  /**
   * آخرین دورِ پایان‌یافته با دسته‌ای پُر به سقفِ `maxBatchesPerRun` رسید ⇒ احتمالاً پسماندِ منقضی از ظرفیتِ پاک‌سازی بیشتر است
   * (نشانهٔ هشدار برای مالک: بزرگ‌ترکردنِ `batchLimit`/`maxBatchesPerRun` یا کوتاه‌کردنِ `intervalMs`). با اولین دورِ غیرِپُر پاک می‌شود.
   */
  saturated: boolean;
  /**
   * **فقط وقتی `clock` داده شده** (وگرنه کلید نیست و شکلِ وضعیت مثلِ پیش است). زمانِ (میلی‌ثانیهٔ ساعتِ تزریقی) آخرین دسته‌ای که **موفق** شد؛
   * `null` = تا کنون موفقیتی دیده نشده (یا ساعت در آن لحظه نامعتبر بود). ساعتِ نامعتبر مقدارِ پیشین را پاک نمی‌کند؛ با `stop()`/`start()` صفر نمی‌شود (ADR-0107).
   */
  lastSuccessAtMs?: number | null;
  /**
   * «سررسیدِ پیشرفت» (ADR-0107): زمانی که حلقه وعده داده تا آن‌جا کاری **دیده‌شدنی** کرده باشد — آغازِ دستهٔ بعد (زمان‌سنج)، یا پایانِ دستهٔ در جریان (نگهبانِ مهلت).
   * **فقط با `clock`** (وگرنه کلید نیست)؛ در `running`/`stopping` و با ساعتِ معتبر عدد، وگرنه `null`. سررسیدِ گذشته (بیشتر از تأخیرِ عادیِ زمان‌سنج) = «زنده ولی ساکت».
   * خودِ حلقه آن را تفسیر نمی‌کند؛ مرزِ تأخیر سیاستِ پروب است.
   */
  dueAtMs?: number | null;
  /**
   * **فقط با `clock`.** ساعتِ همان ساعتِ تزریقی در **لحظهٔ خواندنِ `status()`** (`null` اگر ساعت همان لحظه نامعتبر بود). سنجشِ کهنگی (`observedAtMs − dueAtMs`)
   * باید با همین مهر باشد، نه ساعتِ دیگری، تا دو ساعتِ ناهم‌مقیاس سررسید را جعل نکنند (ADR-0107).
   */
  observedAtMs?: number | null;
}>;

export type PurgeStartFailureReason = "ALREADY_RUNNING" | "STOPPING" | "SCHEDULE_FAILED";
export type PurgeStartResult = Readonly<{ started: true }> | Readonly<{ started: false; reason: PurgeStartFailureReason }>;
/** `abandonedInFlight`: دسته تا سقفِ مهلت پاسخ نداد و رها شد (نتیجه‌اش اگر برسد دورریخته می‌شود). */
export type PurgeStopResult = Readonly<{ stopped: true; abandonedInFlight: boolean }>;

export interface RatePurgeLoop {
  /** همگام: نخستین دسته را بی‌درنگ آغاز می‌کند و منتظرش نمی‌ماند. هرگز نمی‌پرتابد. */
  start(): PurgeStartResult;
  /** تایمرِ بعدی را لغو می‌کند و برای دستهٔ در جریان حداکثر تا `attemptDeadlineMs` صبر می‌کند. هم‌زمان‌ها یک وعده را شریک‌اند. هرگز نمی‌پرتابد. */
  stop(): Promise<PurgeStopResult>;
  /** همگام و بی‌I/O. */
  status(): PurgeStatus;
}
