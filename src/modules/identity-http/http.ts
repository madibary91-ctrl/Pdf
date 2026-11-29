/**
 * هستهٔ HTTPِ هویت (ADR-0096): کوکیِ نشست + Origin + CSRF + بدنهٔ سختِ JSON روی `IdentityService`.
 * فریم‌ورک‌-مستقل؛ هرگز نمی‌پرتابد (هر استثنا ⇒ ۵۰۰ ثابت) و هیچ I/O‌ای ندارد؛ ساعت، رمزنگاری و سرویس همه تزریقی‌اند.
 * ترتیبِ بررسی در متدِ ناامن: متد ← Origin ← Content-Type ← شکلِ بدنه ← (نشست) کوکی ← CSRF ← سرویس؛
 * یعنی درخواستِ جعلی پیش از هر خواندنِ ذخیره رد می‌شود.
 */
import { resolveHttpConfig } from "./config";
import { cookieNameFor, readSessionCookie, serializeClearCookie, serializeSessionCookie, TOKEN_RE } from "./cookie";
import { CSRF_HEADER, deriveCsrfToken, verifyCsrfToken } from "./csrf";
import { checkOrigin, isJsonContentType, isSafeMethod } from "./origin";
import { fromIdentityError, ownError, ownField, respond } from "./response";
import type { Authenticated, AuthenticatedRequest, HeaderBag, HttpConfig, HttpEvent, HttpRequestInput, HttpResponse, IdentityHttp, IdentityHttpOptions } from "./types";

export type CreateResult = Readonly<{ ok: true; value: IdentityHttp }> | Readonly<{ ok: false; issues: readonly string[] }>;

const KEYS: ReadonlySet<string> = new Set(["config", "identity", "crypto", "clock", "onEvent"]);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const hasFns = (o: unknown, names: readonly string[]): boolean => isRecord(o) && names.every((n) => typeof o[n] === "function");
const IDENTITY_FNS = ["requestOtp", "verifyOtp", "authenticate", "logout", "logoutEverywhere"] as const;
const CRYPTO_FNS = ["randomBytes", "hmacSha256Hex", "sha256Hex", "equalHex"] as const;

const LIMIT = Object.freeze({ phone: 64, code: 16 });

/** هدرِ تکی؛ خطا/نوعِ نادرست ⇒ null (در هر مصرف‌کننده‌ای «نبود» همان مسیرِ رد/ناشناس است). */
function header(h: HeaderBag, name: string): string | null {
  try {
    const v = h.get(name);
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v) as unknown;
  return p === Object.prototype || p === null;
};

/** بدنه باید شیءِ ساده با **دقیقاً** همین کلیدها و مقدارِ رشته‌ایِ کران‌دار باشد؛ وگرنه null. */
function strictBody(body: unknown, spec: Readonly<Record<string, number>>): Record<string, string> | null {
  if (!isPlainObject(body)) return null;
  const keys = Object.keys(body);
  const want = Object.keys(spec);
  if (keys.length !== want.length || !want.every((k) => keys.includes(k))) return null;
  const out: Record<string, string> = {};
  for (const k of want) {
    const v = body[k];
    if (typeof v !== "string" || v.length === 0 || v.length > (spec[k] as number)) return null;
    out[k] = v;
  }
  return out;
}

export function createIdentityHttp(raw: IdentityHttpOptions): CreateResult {
  if (!isRecord(raw)) return { ok: false, issues: Object.freeze(["گزینه‌ها باید شیء باشند."]) };
  const issues: string[] = [];
  for (const k of Object.keys(raw)) if (!KEYS.has(k)) issues.push(`کلید ناشناخته: ${JSON.stringify(k.slice(0, 40))}.`);
  if (!hasFns(raw.identity, IDENTITY_FNS)) issues.push("identity ناقص است.");
  if (!hasFns(raw.crypto, CRYPTO_FNS)) issues.push("crypto ناقص است.");
  if (!hasFns(raw.clock, ["now"])) issues.push("clock باید now داشته باشد.");
  if (raw.onEvent !== undefined && typeof raw.onEvent !== "function") issues.push("onEvent باید تابع باشد.");
  const cfg = resolveHttpConfig(raw.config);
  if (!cfg.ok) issues.push(...cfg.issues);
  if (issues.length > 0 || !cfg.ok) return { ok: false, issues: Object.freeze(issues.slice(0, 20)) };

  const config: HttpConfig = cfg.value;
  const { identity, crypto, clock, onEvent } = raw;
  const name = cookieNameFor(config.secure);
  const cookieAttrs = Object.freeze({ secure: config.secure, sameSite: config.sameSite });
  const clear = (): readonly string[] => [serializeClearCookie(cookieAttrs)];

  const emit = (type: HttpEvent["type"], reason?: string): void => {
    if (onEvent === undefined) return;
    try {
      onEvent(Object.freeze(reason === undefined ? { type } : { type, reason }));
    } catch {
      /* ناظرِ پرتاب‌کننده نباید پاسخ را بشکند */
    }
  };

  /** متد ← Origin (برای متدهای ناامن). null = ادامه. */
  const gate = (req: HttpRequestInput, method: "GET" | "POST", needJson: boolean): HttpResponse | null => {
    if (typeof req.method !== "string" || req.method !== method) return ownError("METHOD_NOT_ALLOWED", { headers: { allow: method } });
    const o = checkOrigin({ method: req.method, origin: header(req.headers, "origin"), secFetchSite: header(req.headers, "sec-fetch-site"), allowed: config.allowedOrigins });
    if (!o.ok) {
      emit("http.origin-rejected", o.reason);
      return ownError("ORIGIN_REJECTED");
    }
    if (needJson && !isJsonContentType(header(req.headers, "content-type"))) return ownError("UNSUPPORTED_MEDIA_TYPE");
    return null;
  };

  type Session = Readonly<{ ok: true; token: string; userId: string; principal: Authenticated["principal"] }> | Readonly<{ ok: false; response: HttpResponse }>;

  /** کوکی ← (CSRF) ← authenticate. نشستِ مرده/بدشکل ⇒ ۴۰۱ + پاک‌کردنِ کوکی؛ ناکامیِ دیگر (FORBIDDEN/INTERNAL) کوکی را نگه می‌دارد. */
  const resolveSession = async (req: HttpRequestInput, opts: Readonly<{ tenantId?: unknown }> | undefined, needCsrf: boolean): Promise<Session> => {
    const c = readSessionCookie(header(req.headers, "cookie"), name);
    if (c.state === "absent") return { ok: false, response: fromIdentityError({ code: "UNAUTHENTICATED", message: "ورود لازم است.", retryable: false }) };
    if (c.state === "invalid") {
      emit("http.cookie-invalid", c.reason);
      return { ok: false, response: fromIdentityError({ code: "UNAUTHENTICATED", message: "ورود لازم است.", retryable: false }, { setCookie: clear() }) };
    }
    if (needCsrf && !verifyCsrfToken(crypto, config.csrfSecret, c.token, header(req.headers, CSRF_HEADER))) {
      emit("http.csrf-rejected");
      return { ok: false, response: ownError("CSRF_REJECTED") };
    }
    const a = await identity.authenticate(c.token, opts?.tenantId === undefined ? undefined : { tenantId: opts.tenantId });
    if (!a.ok) {
      const dead = ownField(a.error, "code") === "UNAUTHENTICATED";
      return { ok: false, response: fromIdentityError(a.error, dead ? { setCookie: clear() } : undefined) };
    }
    return { ok: true, token: c.token, userId: a.value.userId, principal: a.value.principal };
  };

  const guarded = (fn: (req: HttpRequestInput) => Promise<HttpResponse>) => async (req: HttpRequestInput): Promise<HttpResponse> => {
    try {
      if (!isRecord(req) || !isRecord(req.headers) || typeof (req.headers as { get?: unknown }).get !== "function") return ownError("INVALID_REQUEST");
      return await fn(req);
    } catch {
      return ownError("INTERNAL_ERROR");
    }
  };

  const requestOtp = guarded(async (req) => {
    const g = gate(req, "POST", true);
    if (g !== null) return g;
    const b = strictBody(req.body, { phone: LIMIT.phone });
    if (b === null) {
      emit("http.bad-request", "body");
      return ownError("INVALID_REQUEST");
    }
    const r = await identity.requestOtp(b["phone"]);
    if (!r.ok) return fromIdentityError(r.error);
    return respond(200, { ok: true, expiresAt: r.value.expiresAt, resendAfterMs: r.value.resendAfterMs });
  });

  const verifyOtp = guarded(async (req) => {
    const g = gate(req, "POST", true);
    if (g !== null) return g;
    const b = strictBody(req.body, { phone: LIMIT.phone, code: LIMIT.code });
    if (b === null) {
      emit("http.bad-request", "body");
      return ownError("INVALID_REQUEST");
    }
    const old = readSessionCookie(header(req.headers, "cookie"), name);
    const v = await identity.verifyOtp(b["phone"], b["code"]);
    if (!v.ok) return fromIdentityError(v.error);
    const t = clock.now();
    const token = v.value.token;
    const csrfToken = typeof token === "string" ? deriveCsrfToken(crypto, config.csrfSecret, token) : null;
    const maxAge = Number.isSafeInteger(t) && Number.isSafeInteger(v.value.expiresAt) ? Math.floor((v.value.expiresAt - t) / 1000) : 0;
    const cookie = typeof token === "string" ? serializeSessionCookie({ ...cookieAttrs, token, maxAgeSeconds: Math.min(maxAge, 31 * 24 * 3600) }) : null;
    // کوکی یا نشانه ساخته نشد ⇒ بسته شکست؛ نشستِ تازه بی‌کوکی بی‌استفاده می‌ماند و خودش منقضی می‌شود.
    if (cookie === null || csrfToken === null) return ownError("INTERNAL_ERROR");
    if (old.state === "ok" && old.token !== token && TOKEN_RE.test(old.token)) {
      // چرخشِ نشست: نشستِ پیشینِ همین مرورگر ابطال می‌شود (بهترین‌تلاش؛ نتیجه‌اش پاسخ را عوض نمی‌کند).
      try {
        await identity.logout(old.token);
        emit("http.login-rotated");
      } catch {
        /* ابطالِ نشستِ قدیمی شکست خورد؛ ورودِ تازه معتبر می‌ماند */
      }
    }
    return respond(200, { ok: true, userId: v.value.userId, isNewUser: v.value.isNewUser, expiresAt: v.value.expiresAt, csrfToken }, { setCookie: [cookie] });
  });

  const session = async (req: HttpRequestInput, opts?: Readonly<{ tenantId?: unknown }>): Promise<HttpResponse> => {
    try {
      if (!isRecord(req) || !isRecord(req.headers) || typeof (req.headers as { get?: unknown }).get !== "function") return ownError("INVALID_REQUEST");
      const g = gate(req, "GET", false);
      if (g !== null) return g;
      const s = await resolveSession(req, opts, false);
      if (!s.ok) return s.response;
      const csrfToken = deriveCsrfToken(crypto, config.csrfSecret, s.token);
      if (csrfToken === null) return ownError("INTERNAL_ERROR");
      return respond(200, { ok: true, userId: s.userId, principal: s.principal, csrfToken });
    } catch {
      return ownError("INTERNAL_ERROR");
    }
  };

  const logout = guarded(async (req) => {
    const g = gate(req, "POST", false);
    if (g !== null) return g;
    const c = readSessionCookie(header(req.headers, "cookie"), name);
    // بی‌نشستِ معتبر: ابطالی لازم نیست؛ کوکیِ بدشکل/تکراری هم پاک می‌شود (idempotent).
    if (c.state !== "ok") return respond(200, { ok: true }, { setCookie: clear() });
    if (!verifyCsrfToken(crypto, config.csrfSecret, c.token, header(req.headers, CSRF_HEADER))) {
      emit("http.csrf-rejected");
      return ownError("CSRF_REJECTED");
    }
    const r = await identity.logout(c.token);
    if (!r.ok) {
      // نشستِ ازپیش‌مرده = هدفِ logout برآورده است؛ خطای داخلی ⇒ کوکی می‌ماند تا کاربر دوباره تلاش کند.
      return ownField(r.error, "code") === "UNAUTHENTICATED" ? respond(200, { ok: true }, { setCookie: clear() }) : fromIdentityError(r.error);
    }
    return respond(200, { ok: true }, { setCookie: clear() });
  });

  const logoutEverywhere = guarded(async (req) => {
    const g = gate(req, "POST", false);
    if (g !== null) return g;
    const s = await resolveSession(req, undefined, true);
    if (!s.ok) return s.response;
    const r = await identity.logoutEverywhere(s.userId);
    if (!r.ok) return fromIdentityError(r.error);
    return respond(200, { ok: true, revoked: r.value }, { setCookie: clear() });
  });

  const authenticateRequest = async (req: HttpRequestInput, opts?: Readonly<{ tenantId?: unknown }>): Promise<AuthenticatedRequest> => {
    try {
      if (!isRecord(req) || !isRecord(req.headers) || typeof (req.headers as { get?: unknown }).get !== "function" || typeof req.method !== "string") return { ok: false, response: ownError("INVALID_REQUEST") };
      const unsafe = !isSafeMethod(req.method);
      if (unsafe) {
        const o = checkOrigin({ method: req.method, origin: header(req.headers, "origin"), secFetchSite: header(req.headers, "sec-fetch-site"), allowed: config.allowedOrigins });
        if (!o.ok) {
          emit("http.origin-rejected", o.reason);
          return { ok: false, response: ownError("ORIGIN_REJECTED") };
        }
      }
      const s = await resolveSession(req, opts, unsafe);
      if (!s.ok) return { ok: false, response: s.response };
      return { ok: true, userId: s.userId, principal: s.principal };
    } catch {
      return { ok: false, response: ownError("INTERNAL_ERROR") };
    }
  };

  return { ok: true, value: Object.freeze({ cookieName: name, requestOtp, verifyOtp, session, logout, logoutEverywhere, authenticateRequest }) };
}
