/**
 * نوع‌های identity-web (ADR-0097). **هیچ import از ماژولِ دیگری نیست**: آداپتور فقط به یک «پورتِ ساختاری» (شش تابع که هستهٔ HTTPِ هویت
 * دارد) وابسته است، نه به خودِ آن ماژول. سازگاریِ ساختاری با هستهٔ واقعی را آزمونِ `tooling/identity-web-e2e.test.ts` در زمانِ
 * کامپایل (`tsc`) و اجرا قفل می‌کند؛ هیچ تصمیمِ امنیتی (کوکی، Origin، CSRF، شکلِ بدنه) اینجا تکرار نمی‌شود.
 */

/** هر چیزی که `get(name)` داشته باشد (Headers وب). */
export type HeaderBag = Readonly<{ get: (name: string) => string | null }>;

/** ورودیِ هسته: متد، سرایند و بدنهٔ از‌پیش‌پارس‌شده. */
export type CoreRequest = Readonly<{ method: string; headers: HeaderBag; body?: unknown }>;

/** خروجیِ هسته. `setCookie` فهرست است (هر کوکی یک سرایندِ جدا). */
export type CoreResponse = Readonly<{
  status: number;
  headers: Readonly<Record<string, string>>;
  setCookie: readonly string[];
  body: Readonly<Record<string, unknown>>;
}>;

export type CoreAuthResult<P = unknown> = Readonly<{ ok: true; userId: string; principal: P } | { ok: false; response: CoreResponse }>;

/** پورتِ ساختاریِ هستهٔ HTTPِ هویت (خروجیِ `createIdentityHttp(...).value`). */
export type CoreHttp<P = unknown> = Readonly<{
  cookieName: string;
  requestOtp: (req: CoreRequest) => Promise<CoreResponse>;
  verifyOtp: (req: CoreRequest) => Promise<CoreResponse>;
  session: (req: CoreRequest, opts?: Readonly<{ tenantId?: unknown }>) => Promise<CoreResponse>;
  logout: (req: CoreRequest) => Promise<CoreResponse>;
  logoutEverywhere: (req: CoreRequest) => Promise<CoreResponse>;
  authenticateRequest: (req: CoreRequest, opts?: Readonly<{ tenantId?: unknown }>) => Promise<CoreAuthResult<P>>;
}>;

/** رویدادِ بسته و بی‌نشت: فقط نوع (بی‌مبدأ/بی‌سرایند/بی‌بدنه/بی‌متنِ استثنا). */
export type WebEvent = Readonly<{
  type: "web.body-too-large" | "web.body-unreadable" | "web.response-invalid" | "web.handler-failed" | "web.tenant-resolver-failed";
}>;

/** نتیجهٔ احرازِ `Request` برای مسیرهای دیگرِ API؛ ناکامی یک `Response`ِ آمادهٔ بازگشت است. */
export type WebAuthenticated<P = unknown> = Readonly<{ ok: true; userId: string; principal: P } | { ok: false; response: Response }>;

export type IdentityWebOptions<P = unknown> = Readonly<{
  /** هستهٔ HTTPِ ساخته‌شده (`createIdentityHttp`). */
  http: CoreHttp<P>;
  /** سقفِ بایتِ بدنهٔ JSON؛ عددِ صحیحِ ۱۲۸..۱۶۳۸۴ (پیش‌فرض ۱۰۲۴). */
  maxBodyBytes?: number;
  /**
   * انتخابِ مستأجر برای `session`/`authenticate` از `Request` (مثلاً از مسیر). نبود ⇒ بی‌مستأجر.
   * پرتابِ تابع ⇒ ۵۰۰ ثابت (شکست‌بسته؛ هرگز «بی‌مستأجر» ادامه نمی‌دهد).
   */
  tenantOf?: (request: Request) => unknown;
  onEvent?: (event: WebEvent) => void;
}>;

export type IdentityWeb<P = unknown> = Readonly<{
  /** POST `{phone}`. */
  requestOtp: (request: Request) => Promise<Response>;
  /** POST `{phone, code}`. */
  verifyOtp: (request: Request) => Promise<Response>;
  /** GET. */
  session: (request: Request) => Promise<Response>;
  /** POST (Origin + CSRF). */
  logout: (request: Request) => Promise<Response>;
  /** POST (Origin + CSRF). */
  logoutEverywhere: (request: Request) => Promise<Response>;
  /** برای مسیرهای دیگرِ API؛ هرگز نمی‌پرتابد. بدنه را **نمی‌خواند** (فقط سرایندها). */
  authenticate: (request: Request) => Promise<WebAuthenticated<P>>;
}>;

export type CreateWebResult<P = unknown> = Readonly<{ ok: true; value: IdentityWeb<P> } | { ok: false; issues: readonly string[] }>;

/** نتیجهٔ خواندنِ بدنه: `body` یا دلیلِ بستهٔ شکست. */
export type BodyRead = Readonly<{ ok: true; body: unknown }> | Readonly<{ ok: false; reason: "too-large" | "unreadable" | "malformed" }>;
