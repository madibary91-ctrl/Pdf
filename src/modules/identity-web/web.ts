/**
 * آداپتورِ `Request`/`Response` وب برای هستهٔ HTTPِ هویت (ADR-0097). فقط ترجمه می‌کند: هیچ تصمیمِ امنیتی (کوکی، Origin، CSRF،
 * شکلِ بدنه، نگاشتِ خطا) اینجا نیست و هستهٔ HTTPِ هویت (ADR-0096) تنها مرجع است. کارِ این لایه:
 *  - سقفِ **بایتِ واقعی** بدنه (۴۱۳) و پارسِ JSON فقط برای دو مسیرِ بدنه‌دار (`requestOtp`/`verifyOtp`)؛
 *  - بدنه فقط وقتی خوانده می‌شود که متد دقیقاً `POST` و هر دو سرایندِ `Origin` و `Content-Type` موجود باشند؛ وگرنه
 *    هسته خودش با ۴۰۵/۴۰۳/۴۱۵ رد می‌کند و **ترتیبِ بررسیِ ADR-0096 دست‌نخورده** می‌ماند (جعلیِ بی‌Origin هرگز خوانده نمی‌شود)؛
 *  - بدنهٔ ناخوانا/ناپارس‌پذیر ⇒ `body: undefined` ⇒ همان ۴۰۰ِ هسته (پیامِ یکسان)؛
 *  - هرگز نمی‌پرتابد: هر استثنا ⇒ ۵۰۰ ثابت.
 */
import { readJsonBody } from "./body";
import { toWebResponse, webError } from "./response";
import type { CoreRequest, CoreResponse, CreateWebResult, IdentityWeb, IdentityWebOptions, WebAuthenticated, WebEvent } from "./types";

export const BODY_LIMITS = Object.freeze({ min: 128, max: 16_384, default: 1_024 });

const KEYS: ReadonlySet<string> = new Set(["http", "maxBodyBytes", "tenantOf", "onEvent"]);
const HTTP_FNS = ["requestOtp", "verifyOtp", "session", "logout", "logoutEverywhere", "authenticateRequest"] as const;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const readHeader = (request: Request, name: string): string | null => {
  try {
    const v = request.headers.get(name);
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
};

const isRequestLike = (r: unknown): r is Request =>
  isRecord(r) && typeof r["method"] === "string" && isRecord(r["headers"]) && typeof (r["headers"] as { get?: unknown }).get === "function";

export function createIdentityWeb<P = unknown>(raw: IdentityWebOptions<P>): CreateWebResult<P> {
  if (!isRecord(raw)) return { ok: false, issues: Object.freeze(["گزینه‌ها باید شیء باشند."]) };
  const issues: string[] = [];
  for (const k of Object.keys(raw)) if (!KEYS.has(k)) issues.push(`کلید ناشناخته: ${JSON.stringify(k.slice(0, 40))}.`);
  const http = raw["http"];
  if (!isRecord(http) || !HTTP_FNS.every((n) => typeof http[n] === "function") || typeof http["cookieName"] !== "string") issues.push("http باید خروجیِ createIdentityHttp باشد.");
  const max = raw.maxBodyBytes === undefined ? BODY_LIMITS.default : raw.maxBodyBytes;
  if (!Number.isSafeInteger(max) || max < BODY_LIMITS.min || max > BODY_LIMITS.max) issues.push(`maxBodyBytes باید عددِ صحیحِ ${BODY_LIMITS.min} تا ${BODY_LIMITS.max} باشد.`);
  if (raw.tenantOf !== undefined && typeof raw.tenantOf !== "function") issues.push("tenantOf باید تابع باشد.");
  if (raw.onEvent !== undefined && typeof raw.onEvent !== "function") issues.push("onEvent باید تابع باشد.");
  if (issues.length > 0) return { ok: false, issues: Object.freeze(issues.slice(0, 20)) };

  const core = raw.http;
  const maxBodyBytes = max as number;
  const { tenantOf, onEvent } = raw;
  const emit = (type: WebEvent["type"]): void => {
    if (onEvent === undefined) return;
    try {
      onEvent(Object.freeze({ type }));
    } catch {
      /* ناظرِ پرتاب‌کننده نباید پاسخ را بشکند */
    }
  };
  const send = (res: CoreResponse): Response => {
    const r = toWebResponse(res);
    if (!r.ok) emit("web.response-invalid");
    return r.response;
  };

  type Tenant = Readonly<{ ok: true; opts: Readonly<{ tenantId?: unknown }> | undefined }> | Readonly<{ ok: false }>;
  const tenantFor = (request: Request): Tenant => {
    if (tenantOf === undefined) return { ok: true, opts: undefined };
    try {
      const t = tenantOf(request);
      return { ok: true, opts: t === undefined ? undefined : { tenantId: t } };
    } catch {
      emit("web.tenant-resolver-failed");
      return { ok: false };
    }
  };

  const plain = (request: Request): CoreRequest => ({ method: request.method, headers: request.headers });

  const bodyRoute = (call: (req: CoreRequest) => Promise<CoreResponse>) => async (request: Request): Promise<Response> => {
    try {
      if (!isRequestLike(request)) return webError("INVALID_REQUEST");
      const input = plain(request);
      if (request.method !== "POST" || readHeader(request, "origin") === null || readHeader(request, "content-type") === null) return send(await call(input));
      const b = await readJsonBody(request, maxBodyBytes);
      if (!b.ok && b.reason === "too-large") {
        emit("web.body-too-large");
        return webError("PAYLOAD_TOO_LARGE");
      }
      if (!b.ok && b.reason === "unreadable") emit("web.body-unreadable");
      return send(await call(b.ok ? { ...input, body: b.body } : input));
    } catch {
      emit("web.handler-failed");
      return webError("INTERNAL_ERROR");
    }
  };

  const headerRoute = (call: (req: CoreRequest, opts: Readonly<{ tenantId?: unknown }> | undefined) => Promise<CoreResponse>, tenant: boolean) =>
    async (request: Request): Promise<Response> => {
      try {
        if (!isRequestLike(request)) return webError("INVALID_REQUEST");
        const t = tenant ? tenantFor(request) : ({ ok: true, opts: undefined } as const);
        if (!t.ok) return webError("INTERNAL_ERROR");
        return send(await call(plain(request), t.opts));
      } catch {
        emit("web.handler-failed");
        return webError("INTERNAL_ERROR");
      }
    };

  const authenticate = async (request: Request): Promise<WebAuthenticated<P>> => {
    const fail = (r: Response): WebAuthenticated<P> => ({ ok: false, response: r });
    try {
      if (!isRequestLike(request)) return fail(webError("INVALID_REQUEST"));
      const t = tenantFor(request);
      if (!t.ok) return fail(webError("INTERNAL_ERROR"));
      const a = await core.authenticateRequest(plain(request), t.opts);
      if (!a.ok) return fail(send(a.response));
      return { ok: true, userId: a.userId, principal: a.principal };
    } catch {
      emit("web.handler-failed");
      return fail(webError("INTERNAL_ERROR"));
    }
  };

  const value: IdentityWeb<P> = Object.freeze({
    requestOtp: bodyRoute((r) => core.requestOtp(r)),
    verifyOtp: bodyRoute((r) => core.verifyOtp(r)),
    session: headerRoute((r, o) => core.session(r, o), true),
    logout: headerRoute((r) => core.logout(r), false),
    logoutEverywhere: headerRoute((r) => core.logoutEverywhere(r), false),
    authenticate,
  });
  return { ok: true, value };
}
