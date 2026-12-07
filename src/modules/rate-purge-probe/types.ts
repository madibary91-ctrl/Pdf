/**
 * rate-purge-probe — نوع‌های عمومی (ADR-0106، برشِ ۰۱۰۵؛ گامِ ۱ی «گام بعد»ِ تحویل ۰۱۰۴).
 * این ماژول فقط **ترجمهٔ وضعیتِ حلقهٔ نگهداشتِ ذخیرهٔ نرخ به سه پروبِ HTTP** است. هیچ ماژولِ دیگری را import نمی‌کند: حلقه و بوتش
 * وضعیتشان را از راهِ «منبعِ پروب» (`ProbeSource`) روی ظرفِ تزریقی می‌دهند و این‌جا همه‌چیز دوباره **اعتبارسنجیِ سخت** می‌شود
 * (ورودی `unknown` است؛ هر چیزِ نامعتبر ⇒ «نمی‌دانم» ⇒ ۵۰۳، هرگز ۲۰۰).
 */

export type ProbeKind = "live" | "startup" | "ready";

/** کدهای بستهٔ شکستِ بوت؛ کپیِ عمدیِ اتحادِ بوت (آزمونِ tooling برابری را قفل می‌کند، نه import). */
export type BootFailureCode = "INVALID_ENV" | "INVALID_CONFIG" | "STORE_INVALID" | "DATABASE_UNAVAILABLE" | "START_FAILED";

export type HandleState = "starting" | "running" | "stopping" | "stopped";
export type LoopState = "idle" | "running" | "stopping" | "halted";

/** نمای اعتبارسنجی‌شدهٔ حلقه؛ فقط فیلدهای بسته (بی‌متنِ خطا، بی‌رشتهٔ اتصال). */
export type LoopView = Readonly<{
  state: LoopState;
  haltReason: "SCHEDULE_FAILED" | null;
  inFlight: boolean;
  runs: number;
  consecutiveFailures: number;
  /** کدِ بستهٔ شکست به‌شکلِ `NOT_MIGRATED`/`DB_ERROR`/… (الگوی `[A-Z][A-Z0-9_]{0,39}`) یا `null`. */
  lastFailure: string | null;
  /** فقط SQLSTATEِ پنج‌نویسه (مثلاً `42501`) یا `null`. */
  lastPgCode: string | null;
  saturated: boolean;
}>;

/**
 * مهرهای زمانِ **اختیاریِ** نمایشِ `active` (ADR-0107). منبع (گلو) آن‌ها را کنارِ `loop` می‌گذارد، نه درونِ آن (کلیدهای `LoopView` قفل‌اند):
 * `nowMs` ساعتِ لحظهٔ خواندن، `dueAtMs` سررسیدِ پیشرفتِ حلقه (`null` = حلقه نمی‌داند)، `lastSuccessAtMs` آخرین موفقیت (`null` = هنوز نه).
 * نبودنِ کلیدِ `timing` ≠ `null`: «گزارش‌نشده» است و هیچ سنجشِ کهنگی‌ای انجام نمی‌شود؛ حضورِ نامعتبرش ⇒ `INVALID_SNAPSHOT`.
 */
export type Timing = Readonly<{
  nowMs: number;
  dueAtMs: number | null;
  lastSuccessAtMs: number | null;
}>;

export type Snapshot =
  | Readonly<{ phase: "disabled" }>
  | Readonly<{ phase: "failed"; code: BootFailureCode }>
  | Readonly<{ phase: "active"; handle: HandleState; loop: LoopView | null; timing?: Timing }>;

/**
 * منبعِ پروب که گلوی برنامه روی ظرف می‌گذارد. `read` همگام و بی‌I/O است و خروجی‌اش `unknown` تلقی می‌شود (اعتبارسنجی با این ماژول است).
 */
export interface ProbeSource {
  read(): unknown;
}

export type ProbeState = "unknown" | "disabled" | "failed" | HandleState;

export type ProbeReason =
  | BootFailureCode
  | "NOT_BOOTED"
  | "SOURCE_ERROR"
  | "INVALID_SNAPSHOT"
  | "LOOP_MISSING"
  | "LOOP_HALTED"
  | "LOOP_STOPPING"
  | "LOOP_FAILING"
  | "LOOP_STALE";

/** جزئیاتِ حلقه برای اپراتور؛ فقط عددِ صحیح، بولین و کدهای بسته. `null` وقتی حلقه‌ای نیست. */
/**
 * کهنگیِ حلقه (ADR-0107): `fresh` = سررسیدِ پیشرفت نگذشته یا فقط در تأخیرِ مجازِ زمان‌سنج؛ `stale` = حلقه «زنده ولی ساکت» است (ready را ۵۰۳ می‌کند)؛
 * `unknown` = حلقه سررسید نمی‌داند (بی‌ساعتِ معتبر) — هشدار، نه شکست. `overdueMs` = گذشته از سررسید (۰ اگر نگذشته)؛
 * `lastSuccessAgeMs` = سنِ آخرین موفقیت (`null` = موفقیتی نبوده).
 */
export type Freshness = Readonly<{ status: "fresh" | "stale" | "unknown"; overdueMs: number; lastSuccessAgeMs: number | null }>;

export type ProbeDetail = Readonly<{
  loopState: LoopState;
  haltReason: "SCHEDULE_FAILED" | null;
  runs: number;
  consecutiveFailures: number;
  lastFailure: string | null;
  lastPgCode: string | null;
  /** هشدار، نه شکست: پسماندِ منقضی از ظرفیتِ پاک‌سازی بیشتر است (ready را ۵۰۳ نمی‌کند). */
  saturated: boolean;
  /** فقط وقتی منبع مهرِ زمان گزارش کرده و حلقه `running` است (ADR-0107)؛ وگرنه کلید نیست و `detail` همان هفت‌کلیدِ پیشین است. */
  freshness?: Freshness;
}>;

export type ProbeBody = Readonly<{
  probe: ProbeKind;
  ok: boolean;
  state: ProbeState;
  reason: ProbeReason | null;
  detail: ProbeDetail | null;
}>;

export type ProbeResult = Readonly<{ httpStatus: 200 | 503; body: ProbeBody }>;
