/**
 * هستهٔ خالصِ چالشِ یک‌بارمصرف (OTP). حالت یک مقدارِ تغییرناپذیر است؛ اتمی‌بودنِ «ثبتِ تلاش» با `version` و
 * `swapChallenge` در لایهٔ ذخیره تأمین می‌شود. هیچ I/O، ساعت یا تصادفِ محیطی اینجا نیست.
 */
import { toAsciiDigits } from "./phone";
import { drawBytes, ownRecord, toHex } from "./hex";
import type { ChallengeRecord, CryptoPort, IdentityConfig } from "./types";

/** ۲۵۰ بر ۱۰ بخش‌پذیر است ⇒ نمونه‌گیریِ ردی بدونِ سوگیریِ modulo. */
const UNBIASED_BELOW = 250;
const MAX_ROUNDS = 64;

export function generateCode(randomBytes: (n: number) => Uint8Array, length: number): string {
  let out = "";
  for (let round = 0; round < MAX_ROUNDS && out.length < length; round += 1) {
    const bytes = drawBytes(randomBytes, 2 * length);
    for (const b of bytes) {
      if (b < UNBIASED_BELOW && out.length < length) out += String(b % 10);
    }
  }
  if (out.length !== length) throw new Error("random-exhausted");
  return out;
}

/** کلیدِ نام‌مستعارِ شماره (برای جست‌وجو/نرخ‌گیری بدونِ ذخیرهٔ شمارهٔ خام در جدولِ چالش). */
export const derivePhoneKey = (c: CryptoPort, secret: string, phone: string): string => c.hmacSha256Hex(secret, `phone.v1|${phone}`);

/** MAC به شناسهٔ چالش و کلیدِ شماره گره می‌خورد؛ کدِ یک چالش برای چالش/شمارهٔ دیگر معتبر نیست. */
export const deriveCodeMac = (c: CryptoPort, secret: string, challengeId: string, phoneKey: string, code: string): string =>
  c.hmacSha256Hex(secret, `otp.v1|${challengeId}|${phoneKey}|${code}`);

export type Issued = Readonly<{ challenge: ChallengeRecord; code: string }>;

export function issueChallenge(a: Readonly<{ crypto: CryptoPort; config: IdentityConfig; phone: string; now: number }>): Issued {
  const id = toHex(drawBytes(a.crypto.randomBytes, 16));
  const code = generateCode(a.crypto.randomBytes, a.config.otpLength);
  const phoneKey = derivePhoneKey(a.crypto, a.config.secret, a.phone);
  const challenge: ChallengeRecord = Object.freeze({
    id,
    phoneKey,
    codeMac: deriveCodeMac(a.crypto, a.config.secret, id, phoneKey, code),
    codeLength: a.config.otpLength,
    createdAt: a.now,
    expiresAt: a.now + a.config.otpTtlMs,
    attempts: 0,
    maxAttempts: a.config.maxAttempts,
    status: "active" as const,
    version: 1,
  });
  return { challenge, code };
}

export type RateDecision = Readonly<{ allowed: true }> | Readonly<{ allowed: false; retryAfterMs: number; reason: "cooldown" | "window" }>;

/**
 * سقفِ صدور برای یک شماره. زمانِ نامعتبر/آینده (ساعتِ برگشته) محافظه‌کارانه «اکنون» حساب می‌شود.
 * همهٔ صدورها (از جمله پیامکِ ناموفق) شمرده می‌شوند ⇒ سوءاستفادهٔ هزینه‌ساز از پیامک سقف دارد.
 */
export function evaluateIssueRate(
  issuedAt: readonly number[],
  now: number,
  cfg: Pick<IdentityConfig, "resendCooldownMs" | "issueWindowMs" | "maxIssuesPerWindow">,
): RateDecision {
  const times = issuedAt
    .map((t) => (typeof t === "number" && Number.isFinite(t) && t <= now ? t : now))
    .filter((t) => t > now - cfg.issueWindowMs)
    .sort((x, y) => x - y);
  const last = times[times.length - 1];
  let retry = 0;
  let reason: "cooldown" | "window" = "cooldown";
  if (last !== undefined && last + cfg.resendCooldownMs > now) retry = last + cfg.resendCooldownMs - now;
  if (times.length >= cfg.maxIssuesPerWindow) {
    const pivot = times[times.length - cfg.maxIssuesPerWindow] as number;
    const wait = pivot + cfg.issueWindowMs - now;
    if (wait > retry) {
      retry = wait;
      reason = "window";
    }
  }
  return retry > 0 ? { allowed: false, retryAfterMs: retry, reason } : { allowed: true };
}

export type VerifyOutcome = "accepted" | "wrong" | "locked" | "expired" | "consumed" | "void";
export type Verification = Readonly<{ outcome: VerifyOutcome; next: ChallengeRecord; remainingAttempts: number; changed: boolean }>;

const isCodeShape = (s: string, len: number): boolean => s.length === len && /^\d+$/.test(s);

/**
 * یک تلاشِ تأیید. `changed=false` ⇒ ذخیره نباید نوشته شود. ترتیب: وضعیت‌های بسته ← انقضا ← شکلِ کد ← MAC.
 * کدِ بدشکل یک تلاشِ نادرست حساب می‌شود (بدونِ پیامِ جدا ⇒ بدونِ اوراکل).
 */
export function verifyChallenge(a: Readonly<{ crypto: CryptoPort; secret: string; challenge: ChallengeRecord; submitted: unknown; now: number }>): Verification {
  const c = a.challenge;
  const left = Math.max(0, c.maxAttempts - c.attempts);
  const same = (outcome: VerifyOutcome): Verification => ({ outcome, next: c, remainingAttempts: left, changed: false });
  if (c.status === "consumed") return same("consumed");
  if (c.status === "void") return same("void");
  if (c.status === "locked" || c.attempts >= c.maxAttempts) return same("locked");
  if (a.now >= c.expiresAt) return same("expired");

  const code = typeof a.submitted === "string" && a.submitted.length <= 32 ? toAsciiDigits(a.submitted).trim() : "";
  const shaped = isCodeShape(code, c.codeLength);
  const expected = deriveCodeMac(a.crypto, a.secret, c.id, c.phoneKey, shaped ? code : "x".repeat(c.codeLength));
  const match = a.crypto.equalHex(expected, c.codeMac) && shaped;
  if (match) {
    return { outcome: "accepted", next: Object.freeze({ ...c, status: "consumed" as const, version: c.version + 1 }), remainingAttempts: left, changed: true };
  }
  const attempts = c.attempts + 1;
  const exhausted = attempts >= c.maxAttempts;
  const next: ChallengeRecord = Object.freeze({ ...c, attempts, status: exhausted ? ("locked" as const) : c.status, version: c.version + 1 });
  return { outcome: exhausted ? "locked" : "wrong", next, remainingAttempts: Math.max(0, c.maxAttempts - attempts), changed: true };
}

/** مرزبانیِ رکوردِ خوانده‌شده از ذخیره؛ هر ناهمخوانی ⇒ null (فراخوان شکست‌بسته می‌کند). */
export function parseChallenge(raw: unknown): ChallengeRecord | null {
  const r = ownRecord(raw);
  if (r === null) return null;
  const str = (k: string): string | null => (typeof r[k] === "string" && (r[k] as string).length > 0 && (r[k] as string).length <= 128 ? (r[k] as string) : null);
  const int = (k: string): number | null => (typeof r[k] === "number" && Number.isSafeInteger(r[k]) && (r[k] as number) >= 0 ? (r[k] as number) : null);
  const id = str("id");
  const phoneKey = str("phoneKey");
  const codeMac = str("codeMac");
  const codeLength = int("codeLength");
  const createdAt = int("createdAt");
  const expiresAt = int("expiresAt");
  const attempts = int("attempts");
  const maxAttempts = int("maxAttempts");
  const version = int("version");
  const status = r["status"];
  if (id === null || phoneKey === null || codeMac === null || codeLength === null || createdAt === null || expiresAt === null || attempts === null || maxAttempts === null || version === null) return null;
  if (status !== "active" && status !== "consumed" && status !== "locked" && status !== "void") return null;
  if (!/^[0-9a-f]{64}$/.test(codeMac) || codeLength < 1 || maxAttempts < 1) return null;
  return Object.freeze({ id, phoneKey, codeMac, codeLength, createdAt, expiresAt, attempts, maxAttempts, status, version });
}
