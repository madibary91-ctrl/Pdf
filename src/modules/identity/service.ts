/**
 * سرویسِ هویت: ورود با پیامکِ یک‌بارمصرف ← نشست ← اصالت‌سنجیِ درخواست با مستأجر.
 * هرگز نمی‌پرتابد (استثنای ذخیره/پیامک ⇒ `INTERNAL_ERROR`/`SMS_UNAVAILABLE` با پیامِ ثابت) و هیچ‌چیزِ حساس لاگ/بازتاب نمی‌کند.
 */
import { buildPrincipal, ID_RE, type Principal } from "./authz";
import { resolveIdentityConfig } from "./config";
import { drawBytes, toHex } from "./hex";
import { evaluateIssueRate, issueChallenge, derivePhoneKey, parseChallenge, verifyChallenge } from "./otp";
import { normalizePhone } from "./phone";
import { evaluateSession, hashSessionToken, issueSession, parseSession, SESSION_TOKEN_RE } from "./session";
import type { Clock, CryptoPort, IdentityConfig, IdentityError, IdentityErrorCode, IdentityEvent, IdentityResult, IdentityStore, SmsSender, UserRecord } from "./types";

const MESSAGES: Readonly<Record<IdentityErrorCode, string>> = Object.freeze({
  INVALID_CONFIG: "پیکربندیِ هویت نامعتبر است.",
  INVALID_PHONE: "شمارهٔ موبایل نامعتبر است.",
  INVALID_CODE: "کد نادرست است.",
  CODE_EXPIRED: "کد منقضی شده است؛ کدِ تازه بخواهید.",
  TOO_MANY_ATTEMPTS: "تلاش‌های ناموفق بیش از حد بود؛ کدِ تازه بخواهید.",
  RATE_LIMITED: "درخواستِ کد بیش از حد است؛ بعداً دوباره تلاش کنید.",
  SMS_UNAVAILABLE: "ارسالِ پیامک ممکن نشد؛ بعداً دوباره تلاش کنید.",
  UNAUTHENTICATED: "ورود لازم است.",
  FORBIDDEN: "دسترسی مجاز نیست.",
  CONFLICT: "درخواست هم‌زمان با درخواستِ دیگر برخورد کرد؛ دوباره تلاش کنید.",
  INTERNAL_ERROR: "خطای داخلی؛ بعداً دوباره تلاش کنید.",
});
const RETRYABLE: ReadonlySet<IdentityErrorCode> = new Set(["RATE_LIMITED", "SMS_UNAVAILABLE", "CONFLICT", "INTERNAL_ERROR"]);

export const identityError = (code: IdentityErrorCode, extra?: Readonly<{ retryAfterMs?: number; remainingAttempts?: number }>): IdentityError =>
  Object.freeze({ code, message: MESSAGES[code], retryable: RETRYABLE.has(code), ...(extra ?? {}) });
const fail = (code: IdentityErrorCode, extra?: Readonly<{ retryAfterMs?: number; remainingAttempts?: number }>): IdentityResult<never> => ({ ok: false, error: identityError(code, extra) });

export type IdentityServiceOptions = Readonly<{
  config: unknown;
  store: IdentityStore;
  sms: SmsSender;
  crypto: CryptoPort;
  clock: Clock;
  onEvent?: (event: IdentityEvent) => void;
}>;

export type OtpRequested = Readonly<{ expiresAt: number; resendAfterMs: number }>;
export type LoginResult = Readonly<{ token: string; userId: string; isNewUser: boolean; expiresAt: number }>;
export type Authenticated = Readonly<{ userId: string; principal: Principal | null }>;

export type IdentityService = Readonly<{
  requestOtp: (phone: unknown) => Promise<IdentityResult<OtpRequested>>;
  verifyOtp: (phone: unknown, code: unknown) => Promise<IdentityResult<LoginResult>>;
  authenticate: (token: unknown, opts?: Readonly<{ tenantId?: unknown }>) => Promise<IdentityResult<Authenticated>>;
  logout: (token: unknown) => Promise<IdentityResult<true>>;
  logoutEverywhere: (userId: unknown) => Promise<IdentityResult<number>>;
}>;

const KEYS: ReadonlySet<string> = new Set(["config", "store", "sms", "crypto", "clock", "onEvent"]);
const STORE_FNS = ["findUserByPhone", "insertUserIfAbsent", "listChallengeTimes", "insertChallenge", "findLatestChallenge", "swapChallenge", "insertSession", "findSession", "touchSession", "revokeSession", "revokeAllSessions", "findMembership"] as const;
const CRYPTO_FNS = ["randomBytes", "hmacSha256Hex", "sha256Hex", "equalHex"] as const;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const hasFns = (o: unknown, names: readonly string[]): boolean => isRecord(o) && names.every((n) => typeof o[n] === "function");

export function createIdentityService(raw: IdentityServiceOptions): IdentityResult<IdentityService> {
  const issues: string[] = [];
  if (!isRecord(raw)) return { ok: false, error: Object.freeze({ ...identityError("INVALID_CONFIG"), issues: Object.freeze(["گزینه‌ها باید شیء باشند."]) }) };
  for (const k of Object.keys(raw)) if (!KEYS.has(k)) issues.push(`کلید ناشناخته: ${JSON.stringify(k.slice(0, 40))}.`);
  if (!hasFns(raw.store, STORE_FNS)) issues.push("store ناقص است.");
  if (!hasFns(raw.sms, ["sendOtp"])) issues.push("sms باید sendOtp داشته باشد.");
  if (!hasFns(raw.crypto, CRYPTO_FNS)) issues.push("crypto ناقص است.");
  if (!hasFns(raw.clock, ["now"])) issues.push("clock باید now داشته باشد.");
  if (raw.onEvent !== undefined && typeof raw.onEvent !== "function") issues.push("onEvent باید تابع باشد.");
  const cfg = resolveIdentityConfig(raw.config);
  if (!cfg.ok) issues.push(...(cfg.error.issues ?? []));
  if (issues.length > 0 || !cfg.ok) return { ok: false, error: Object.freeze({ ...identityError("INVALID_CONFIG"), issues: Object.freeze(issues.slice(0, 20)) }) };

  const config: IdentityConfig = cfg.value;
  const store = raw.store;
  const sms = raw.sms;
  const crypto = raw.crypto;
  const clock = raw.clock;
  const onEvent = raw.onEvent;
  const emit = (type: IdentityEvent["type"], reason?: string): void => {
    if (onEvent === undefined) return;
    try {
      onEvent(Object.freeze(reason === undefined ? { type } : { type, reason }));
    } catch {
      /* ناظرِ پرتاب‌کننده نباید جریانِ ورود را بشکند */
    }
  };
  const now = (): number | null => {
    try {
      const t = clock.now();
      return Number.isSafeInteger(t) && t >= 0 ? t : null;
    } catch {
      return null;
    }
  };
  const internal = (): IdentityResult<never> => {
    emit("store.error");
    return fail("INTERNAL_ERROR");
  };

  async function requestOtp(rawPhone: unknown): Promise<IdentityResult<OtpRequested>> {
    const p = normalizePhone(rawPhone);
    if (!p.ok) return p;
    const t = now();
    if (t === null) return internal();
    try {
      const phoneKey = derivePhoneKey(crypto, config.secret, p.value);
      const times = await store.listChallengeTimes(phoneKey, t - config.issueWindowMs);
      const rate = evaluateIssueRate(Array.isArray(times) ? times : [], t, config);
      if (!rate.allowed) {
        emit("otp.rate-limited", rate.reason);
        return fail("RATE_LIMITED", { retryAfterMs: rate.retryAfterMs });
      }
      const { challenge, code } = issueChallenge({ crypto, config, phone: p.value, now: t });
      await store.insertChallenge(challenge);
      let sent = false;
      try {
        const r = await sms.sendOtp({ phone: p.value, code, ttlSeconds: Math.floor(config.otpTtlMs / 1000) });
        sent = isRecord(r) && r["ok"] === true;
      } catch {
        sent = false;
      }
      if (!sent) {
        // چالشی که کدش به کاربر نرسیده نباید زنده بماند؛ شمارشِ نرخ می‌ماند.
        await store.swapChallenge(challenge.version, Object.freeze({ ...challenge, status: "void" as const, version: challenge.version + 1 }));
        emit("otp.sms-failed");
        return fail("SMS_UNAVAILABLE");
      }
      emit("otp.issued");
      return { ok: true, value: Object.freeze({ expiresAt: challenge.expiresAt, resendAfterMs: config.resendCooldownMs }) };
    } catch {
      return internal();
    }
  }

  async function verifyOtp(rawPhone: unknown, rawCode: unknown): Promise<IdentityResult<LoginResult>> {
    const p = normalizePhone(rawPhone);
    if (!p.ok) return p;
    const t = now();
    if (t === null) return internal();
    try {
      const phoneKey = derivePhoneKey(crypto, config.secret, p.value);
      const found = await store.findLatestChallenge(phoneKey);
      if (found === null || found === undefined) {
        emit("otp.rejected", "no-challenge");
        return fail("INVALID_CODE");
      }
      const challenge = parseChallenge(found);
      if (challenge === null || challenge.phoneKey !== phoneKey) return internal();
      const v = verifyChallenge({ crypto, secret: config.secret, challenge, submitted: rawCode, now: t });
      if (v.changed) {
        const swapped = await store.swapChallenge(challenge.version, v.next);
        if (!swapped) return fail("CONFLICT");
      }
      switch (v.outcome) {
        case "accepted":
          break;
        case "wrong":
          emit("otp.wrong");
          return fail("INVALID_CODE", { remainingAttempts: v.remainingAttempts });
        case "locked":
          emit("otp.locked");
          return fail("TOO_MANY_ATTEMPTS", { remainingAttempts: 0 });
        case "expired":
          emit("otp.expired");
          return fail("CODE_EXPIRED");
        default:
          emit("otp.rejected", v.outcome);
          return fail("INVALID_CODE");
      }
      const existing = await store.findUserByPhone(p.value);
      let user = parseUser(existing);
      let isNewUser = false;
      if (user === null) {
        if (existing !== null && existing !== undefined) return internal();
        const fresh: UserRecord = Object.freeze({ id: `u_${toHex(drawBytes(crypto.randomBytes, 16))}`, phone: p.value, createdAt: t });
        const stored = parseUser(await store.insertUserIfAbsent(fresh));
        if (stored === null) return internal();
        user = stored;
        isNewUser = stored.id === fresh.id;
      }
      const s = issueSession({ crypto, config, userId: user.id, now: t });
      await store.insertSession(s.record);
      emit("otp.verified");
      emit("session.created");
      return { ok: true, value: Object.freeze({ token: s.token, userId: user.id, isNewUser, expiresAt: s.record.absoluteExpiresAt }) };
    } catch {
      return internal();
    }
  }

  async function authenticate(token: unknown, opts?: Readonly<{ tenantId?: unknown }>): Promise<IdentityResult<Authenticated>> {
    if (typeof token !== "string" || !SESSION_TOKEN_RE.test(token)) {
      emit("session.rejected", "malformed");
      return fail("UNAUTHENTICATED");
    }
    const t = now();
    if (t === null) return internal();
    try {
      const tokenHash = hashSessionToken(crypto, token);
      const session = parseSession(await store.findSession(tokenHash));
      if (session === null || !crypto.equalHex(session.tokenHash, tokenHash)) {
        emit("session.rejected", "unknown");
        return fail("UNAUTHENTICATED");
      }
      const ev = evaluateSession(session, t, config);
      if (ev.state !== "valid") {
        emit("session.rejected", ev.state);
        return fail("UNAUTHENTICATED");
      }
      if (ev.touch) {
        try {
          await store.touchSession(tokenHash, t);
        } catch {
          emit("store.error", "touch");
        }
      }
      const wanted = opts?.tenantId;
      if (wanted === undefined) return { ok: true, value: Object.freeze({ userId: session.userId, principal: null }) };
      if (typeof wanted !== "string" || !ID_RE.test(wanted)) return fail("FORBIDDEN");
      const principal = buildPrincipal(session.userId, wanted, await store.findMembership(session.userId, wanted));
      if (!principal.ok) return principal;
      return { ok: true, value: Object.freeze({ userId: session.userId, principal: principal.value }) };
    } catch {
      return internal();
    }
  }

  async function logout(token: unknown): Promise<IdentityResult<true>> {
    if (typeof token !== "string" || !SESSION_TOKEN_RE.test(token)) return fail("UNAUTHENTICATED");
    const t = now();
    if (t === null) return internal();
    try {
      await store.revokeSession(hashSessionToken(crypto, token), t);
      emit("session.revoked");
      return { ok: true, value: true };
    } catch {
      return internal();
    }
  }

  async function logoutEverywhere(userId: unknown): Promise<IdentityResult<number>> {
    if (typeof userId !== "string" || !ID_RE.test(userId)) return fail("UNAUTHENTICATED");
    const t = now();
    if (t === null) return internal();
    try {
      const n = await store.revokeAllSessions(userId, t);
      emit("session.revoked", "all");
      return { ok: true, value: Number.isSafeInteger(n) && n >= 0 ? n : 0 };
    } catch {
      return internal();
    }
  }

  return { ok: true, value: Object.freeze({ requestOtp, verifyOtp, authenticate, logout, logoutEverywhere }) };
}

function parseUser(raw: unknown): UserRecord | null {
  if (!isRecord(raw)) return null;
  const { id, phone, createdAt } = raw;
  if (typeof id !== "string" || !ID_RE.test(id) || typeof phone !== "string" || typeof createdAt !== "number" || !Number.isSafeInteger(createdAt)) return null;
  return Object.freeze({ id, phone, createdAt });
}
