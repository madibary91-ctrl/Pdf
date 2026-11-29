/** نوع‌های `identity-ratelimit` (ADR-0098): پورتِ ذخیره، سیاست، تصمیم و رویدادِ بی‌نشت. بی‌import از ماژولِ دیگر. */

/** ساعتِ تزریقی (میلی‌ثانیهٔ epoch)؛ هم‌شکلِ `Clock`ِ هویت ولی بی‌import. */
export type Clock = Readonly<{ now: () => number }>;

export type Result<T> = Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; issues: readonly string[] }>;

/**
 * سیاستِ یک قاعده (GCRA): سطلی با ظرفیتِ `burst` که هر `refillMs` میلی‌ثانیه یک جا خالی می‌شود.
 * نرخِ پایدار = یک درخواست در هر `refillMs`؛ انفجارِ مجاز = `burst` درخواستِ پیاپی. هر دو **عددِ صحیح** (بی‌گردکردن).
 */
export type RatePolicy = Readonly<{ burst: number; refillMs: number }>;

/**
 * پورتِ ذخیرهٔ وضعیت. وضعیتِ هر کلید فقط یک عددِ صحیح است (زمانِ نظریِ رسیدنِ بعدی، TAT).
 * قرارداد (ذخیره‌های واقعی باید همین‌ها را بدهند):
 * - `read`: مقدارِ زنده یا `null` (نبود یا منقضی).
 * - `swap`: **اتمیک** مقایسه‌وتعویض؛ فقط اگر مقدارِ زندهٔ فعلی برابرِ `expected` باشد (`null` = نبود/منقضی) `next` را با انقضای
 *   `expiresAtMs` می‌نویسد و `true` می‌دهد؛ باختِ مسابقه ⇒ `false` (نه پرتاب). خطای زیرساخت ⇒ **پرتاب**.
 * - مهلتِ زمانیِ هر فراخوانی با خودِ ذخیره است (این ماژول تایمر ندارد).
 */
export interface RateStore {
  read(key: string): Promise<number | null>;
  swap(key: string, expected: number | null, next: number, expiresAtMs: number): Promise<boolean>;
}

export type Decision =
  | Readonly<{ allowed: true; remaining: number }>
  | Readonly<{ allowed: false; reason: "limited"; retryAfterSec: number }>
  | Readonly<{ allowed: false; reason: "unavailable" }>;

export type CheckItem = Readonly<{ rule: string; subject: string }>;

/** رویدادِ بی‌نشت: هرگز موضوعِ سنجش (IP/شماره)، کلید یا متنِ استثنا نمی‌آید؛ `rule` نامِ پیکربندی‌شده است. */
export type RateEvent =
  | Readonly<{ type: "ratelimit.limited"; rule: string }>
  | Readonly<{ type: "ratelimit.store-failed"; rule: string }>
  | Readonly<{ type: "ratelimit.contention"; rule: string }>
  | Readonly<{ type: "ratelimit.state-repaired"; rule: string }>
  | Readonly<{ type: "ratelimit.invalid-input" }>
  | Readonly<{ type: "ratelimit.clock-invalid" }>
  | Readonly<{ type: "ratelimit.subject-unresolved" }>
  | Readonly<{ type: "ratelimit.guard-failed" }>;

export type LimiterConfig = Readonly<{
  store: RateStore;
  clock: Clock;
  rules: Readonly<Record<string, RatePolicy>>;
  /** حداکثر دورِ CAS در هر سنجش (پیش‌فرض ۴)؛ پس از آن شکست‌بسته. */
  maxAttempts?: number;
  onEvent?: (event: RateEvent) => void;
}>;

export interface RateLimiter {
  /** همهٔ موردها را به ترتیب می‌سنجد (بی‌میان‌برش)؛ هرگز نمی‌پرتابد. */
  checkAll(items: readonly CheckItem[]): Promise<Decision>;
  check(rule: string, subject: string): Promise<Decision>;
}

export type HeaderReader = Readonly<{ get: (name: string) => string | null }>;
