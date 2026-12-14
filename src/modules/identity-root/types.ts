/**
 * نوع‌های identity-root (ADR-0111). **هیچ import ای از ماژولِ دیگر نیست**: ریشهٔ ترکیب فقط به «پورت‌های ساختاری» وابسته است و
 * سازگاری با سازنده‌های واقعی را آزمونِ `tooling/identity-root-e2e.test.ts` در زمانِ کامپایل (`tsc`) و اجرا قفل می‌کند.
 */

/** نتیجهٔ یک سازنده؛ فقط `ok` و `value` خوانده می‌شود (هر ویژگیِ دیگرِ شکست، از جمله متنِ خطا، هرگز خوانده/بازتاب نمی‌شود). */
export type Port<T> = Readonly<{ ok: true; value: T }> | Readonly<{ ok: false }>;

/** پورتِ بارِ env (خروجیِ `resolveAuthEnv`). `issues` فقط «نام: جملهٔ ثابت» است و پیش از نگهداری دوباره پالایش می‌شود. */
export type EnvPort<I, H, C> =
  | Readonly<{ ok: true; value: Readonly<{ identity: I; http: H; clientIp: C }> }>
  | Readonly<{ ok: false; issues: readonly string[] }>;

export type ClockPort = Readonly<{ now: () => number }>;

/** پورتِ ساختاریِ آداپتورِ وب (خروجیِ `createIdentityWeb(...).value`). */
export type WebPort = Readonly<{
  requestOtp: (request: Request) => Promise<Response>;
  verifyOtp: (request: Request) => Promise<Response>;
  session: (request: Request) => Promise<Response>;
  logout: (request: Request) => Promise<Response>;
  logoutEverywhere: (request: Request) => Promise<Response>;
  authenticate: (request: Request) => Promise<Readonly<{ ok: true; userId: string; principal: unknown } | { ok: false; response: Response }>>;
}>;

export type RootStage = "env" | "store" | "identity" | "http" | "web" | "timeout" | "unexpected";
export type DownstreamSource = "identity" | "http" | "web";

/** رویدادِ بستهٔ ریشه: فقط نوع و مرحله (بی‌متنِ استثنا، بی‌مقدارِ env). */
export type RootEvent =
  | Readonly<{ type: "root.built" }>
  | Readonly<{ type: "root.failed"; stage: RootStage }>
  | Readonly<{ type: "root.retry" }>;

export type RootTimers = Readonly<{ set: (fn: () => void, ms: number) => unknown; clear: (handle: unknown) => void }>;

export type RootOptions<St, Sm, Cr, Cl extends ClockPort, I, H, C, Id, Co, W extends WebPort> = Readonly<{
  /** ریشهٔ ترکیب `process.env` را می‌دهد؛ این ماژول به `process` دست نمی‌زند. هر بار تلاشِ ساخت یک‌بار صدا زده می‌شود. */
  readEnv: () => unknown;
  /** `resolveAuthEnv` */
  resolveEnv: (env: unknown) => EnvPort<I, H, C>;
  /** ذخیرهٔ هویت (مثلاً `createPgIdentityStore(...)`)؛ پرتاب/رد/`null` ⇒ شکست‌بسته. */
  openStore: () => St | Promise<St>;
  /** **صریح**: تا آداپتورِ واقعی نیست، `createUnavailableSms()` را بدهید. پیش‌فرضِ ضمنی نداریم. */
  sms: Sm;
  crypto: Cr;
  clock: Cl;
  factories: Readonly<{
    identity: (o: Readonly<{ config: I; store: St; sms: Sm; crypto: Cr; clock: Cl; onEvent: (event: unknown) => void }>) => Port<Id>;
    http: (o: Readonly<{ config: H; identity: Id; crypto: Cr; clock: Cl; onEvent: (event: unknown) => void }>) => Port<Co>;
    web: (o: Readonly<{ http: Co; onEvent: (event: unknown) => void }>) => Port<W>;
  }>;
  onEvent?: (event: RootEvent) => void;
  /** رویدادهای بستهٔ سازنده‌های پایین‌دست (هرکدام بی‌نشتِ خودشان). */
  onDownstreamEvent?: (source: DownstreamSource, event: unknown) => void;
  /** مدتی که یک شکستِ ساخت حفظ می‌شود (بی‌کوبیدنِ پایگاه در هر درخواست)؛ ۱۰۰۰..۳۰۰۰۰۰ (پیش‌فرض ۵۰۰۰). */
  failureTtlMs?: number;
  /** سقفِ زمانِ یک ساخت؛ ۱۰۰..۱۲۰۰۰۰ (پیش‌فرض ۱۵۰۰۰). */
  buildTimeoutMs?: number;
  timers?: RootTimers;
}>;

export type RootReady<W extends WebPort, C> = Readonly<{ ok: true; value: Readonly<{ web: W; clientIp: C }> }>;
export type RootFailure = Readonly<{ ok: false; stage: RootStage; issues: readonly string[]; retryAfterSec: number }>;
export type RootResult<W extends WebPort, C> = RootReady<W, C> | RootFailure;

export type RootState = Readonly<{ state: "idle" | "building" | "ready" | "failed"; stage?: RootStage }>;

export type RootAuthenticated = Readonly<{ ok: true; userId: string; principal: unknown } | { ok: false; response: Response }>;

export type IdentityRoot<W extends WebPort, C> = Readonly<{
  /** هرگز نمی‌پرتابد؛ هم‌زمان‌ها یک ساخت را می‌بینند؛ موفقیت ماندگار، شکست تا `failureTtlMs`. */
  get: () => Promise<RootResult<W, C>>;
  /** نمایِ هم‌زمانِ بی‌رازِ وضعیت (برای پروبِ سلامت)؛ ساخت را آغاز نمی‌کند. */
  status: () => RootState;
  /** دستگیره‌های آمادهٔ route؛ در ناکامیِ ریشه ۵۰۳ ثابتِ بی‌کوکی و بی‌جزئیات. */
  handlers: Readonly<{
    requestOtp: (request: Request) => Promise<Response>;
    verifyOtp: (request: Request) => Promise<Response>;
    session: (request: Request) => Promise<Response>;
    logout: (request: Request) => Promise<Response>;
    logoutEverywhere: (request: Request) => Promise<Response>;
  }>;
  /** برای مسیرهای دیگرِ API؛ هرگز نمی‌پرتابد. */
  authenticate: (request: Request) => Promise<RootAuthenticated>;
}>;

export type CreateRootResult<W extends WebPort, C> = Readonly<{ ok: true; value: IdentityRoot<W, C> } | { ok: false; issues: readonly string[] }>;
