/** نوع‌ها و پورت‌های ماژول هویت (ADR-0092). هیچ I/O ای اینجا نیست؛ همه‌چیز تزریق می‌شود. */

export type IdentityErrorCode =
  | "INVALID_CONFIG"
  | "INVALID_PHONE"
  | "INVALID_CODE"
  | "CODE_EXPIRED"
  | "TOO_MANY_ATTEMPTS"
  | "RATE_LIMITED"
  | "SMS_UNAVAILABLE"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "CONFLICT"
  | "INTERNAL_ERROR";

export type IdentityError = Readonly<{
  code: IdentityErrorCode;
  /** پیام فارسیِ ثابت و بی‌نشتی: هرگز شماره، کد، توکن یا متنِ استثنا را بازتاب نمی‌دهد. */
  message: string;
  retryable: boolean;
  retryAfterMs?: number;
  remainingAttempts?: number;
  /** فقط برای INVALID_CONFIG: نامِ کلید، هرگز مقدار. */
  issues?: readonly string[];
}>;

export type IdentityResult<T> = Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; error: IdentityError }>;

/** زمانِ میلی‌ثانیهٔ epoch. ساعتِ سیستم فقط در `system.ts` است. */
export type Clock = Readonly<{ now: () => number }>;

/** پایه‌های رمزنگاری. `randomBytes` باید CSPRNG باشد؛ پیاده‌سازیِ Node در `system.ts`. */
export type CryptoPort = Readonly<{
  randomBytes: (n: number) => Uint8Array;
  hmacSha256Hex: (key: string, message: string) => string;
  sha256Hex: (message: string) => string;
  /** مقایسهٔ زمان‌ثابتِ دو رشتهٔ هگز؛ طول‌های نابرابر ⇒ false. */
  equalHex: (a: string, b: string) => boolean;
}>;

/** فرستندهٔ پیامک. متنِ پیام و ارائه‌دهنده کارِ آداپتور است؛ ماژول هرگز کد را لاگ نمی‌کند. */
export type SmsSender = Readonly<{
  sendOtp: (input: Readonly<{ phone: string; code: string; ttlSeconds: number }>) => Promise<Readonly<{ ok: boolean }>>;
}>;

export type ChallengeStatus = "active" | "consumed" | "locked" | "void";

/** رکوردِ چالشِ یک‌بارمصرف؛ شماره و کد به‌صورتِ خام ذخیره نمی‌شوند. `version` برای CAS است. */
export type ChallengeRecord = Readonly<{
  id: string;
  phoneKey: string;
  codeMac: string;
  codeLength: number;
  createdAt: number;
  expiresAt: number;
  attempts: number;
  maxAttempts: number;
  status: ChallengeStatus;
  version: number;
}>;

/** فقط هشِ توکن نگه داشته می‌شود؛ توکنِ خام فقط یک‌بار به فراخواننده می‌رسد. */
export type SessionRecord = Readonly<{
  tokenHash: string;
  userId: string;
  createdAt: number;
  lastSeenAt: number;
  absoluteExpiresAt: number;
  revokedAt: number | null;
}>;

export type UserRecord = Readonly<{ id: string; phone: string; createdAt: number }>;

/** `role` عمداً `string` است: مقدارِ ناشناخته از پایگاه در مرز رد می‌شود (authz.ts). */
export type MembershipRecord = Readonly<{ userId: string; tenantId: string; role: string; active: boolean }>;

/**
 * قراردادِ ذخیره. خوانش‌ها `unknown` برمی‌گردانند و ماژول خودش مرزبانی می‌کند.
 * `swapChallenge` باید اتمی باشد (مقایسه‌وتعویض روی id+version)؛ همین است که از پذیرفته‌شدنِ دوبارهٔ یک کد جلوگیری می‌کند.
 * آزمونِ قرارداد (`runStoreContract` در test-kit.ts) برای هر آداپتورِ واقعی (PG) الزامی است.
 */
export type IdentityStore = Readonly<{
  findUserByPhone: (phone: string) => Promise<unknown>;
  /** اگر شماره از قبل هست، رکوردِ موجود را برمی‌گرداند (رقابتِ دو ثبت‌نام یک کاربر می‌سازد). */
  insertUserIfAbsent: (user: UserRecord) => Promise<unknown>;
  /** زمانِ ساختِ چالش‌های `createdAt > sinceMs` (همهٔ وضعیت‌ها، از جمله void). */
  listChallengeTimes: (phoneKey: string, sinceMs: number) => Promise<readonly number[]>;
  insertChallenge: (challenge: ChallengeRecord) => Promise<void>;
  findLatestChallenge: (phoneKey: string) => Promise<unknown>;
  swapChallenge: (expectedVersion: number, next: ChallengeRecord) => Promise<boolean>;
  insertSession: (session: SessionRecord) => Promise<void>;
  findSession: (tokenHash: string) => Promise<unknown>;
  touchSession: (tokenHash: string, lastSeenAt: number) => Promise<void>;
  revokeSession: (tokenHash: string, at: number) => Promise<void>;
  revokeAllSessions: (userId: string, at: number) => Promise<number>;
  findMembership: (userId: string, tenantId: string) => Promise<unknown>;
}>;

export type IdentityEvent = Readonly<{
  type:
    | "otp.issued"
    | "otp.rate-limited"
    | "otp.sms-failed"
    | "otp.verified"
    | "otp.wrong"
    | "otp.locked"
    | "otp.expired"
    | "otp.rejected"
    | "session.created"
    | "session.rejected"
    | "session.revoked"
    | "store.error";
  /** دلیلِ کوتاهِ بسته (بدونِ شماره/کد/توکن). */
  reason?: string;
}>;

export type IdentityConfig = Readonly<{
  secret: string;
  otpLength: number;
  otpTtlMs: number;
  maxAttempts: number;
  resendCooldownMs: number;
  issueWindowMs: number;
  maxIssuesPerWindow: number;
  sessionIdleTtlMs: number;
  sessionAbsoluteTtlMs: number;
  touchIntervalMs: number;
}>;
