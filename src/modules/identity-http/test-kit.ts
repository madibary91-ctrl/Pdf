/** ابزار آزمونِ identity-http (از index صادر نمی‌شود). همهٔ مقدارها ساختگی‌اند؛ هیچ رازِ واقعی نیست. */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { vi } from "vitest";
import { createIdentityHttp } from "./http";
import type { Authenticated, Clock, CryptoPort, HttpEvent, HttpRequestInput, IdentityHttp, IdentityResult, IdentityService, LoginResult, OtpRequested } from "./types";

export const ORIGIN = "https://app.example.test";
export const CSRF_SECRET = "csrf-test-only-secret-0123456789abcdef-xyz";
export const TOKEN = "A".repeat(43);
export const TOKEN_2 = "B".repeat(43);
export const NOW = 1_700_000_000_000;
export const DAY = 86_400_000;

export const nodeCrypto: CryptoPort = Object.freeze({
  randomBytes: (n: number) => new Uint8Array(n).fill(7),
  hmacSha256Hex: (key: string, message: string) => createHmac("sha256", key).update(message).digest("hex"),
  sha256Hex: (message: string) => createHash("sha256").update(message).digest("hex"),
  equalHex: (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex")),
});

export const cookieOf = (token: string, name = "__Host-sid"): string => `${name}=${token}`;

export type ReqOpts = Readonly<{
  method?: string;
  origin?: string | null;
  cookie?: string | null;
  csrf?: string | null;
  contentType?: string | null;
  fetchSite?: string | null;
  body?: unknown;
}>;

/** سرایندها بی‌حساس به حروف؛ `null` یعنی سرایند نیست. پیش‌فرض: Origin مجاز و JSON. */
export function mkReq(o: ReqOpts = {}): HttpRequestInput {
  const m = new Map<string, string>();
  const put = (k: string, v: string | null | undefined): void => void (v === null || v === undefined ? m.delete(k) : m.set(k, v));
  put("origin", o.origin === undefined ? ORIGIN : o.origin);
  put("content-type", o.contentType === undefined ? "application/json" : o.contentType);
  put("cookie", o.cookie);
  put("x-csrf-token", o.csrf);
  put("sec-fetch-site", o.fetchSite);
  return { method: o.method ?? "POST", headers: { get: (n: string) => m.get(n.toLowerCase()) ?? null }, body: o.body };
}

export const ok = <T>(value: T): IdentityResult<T> => ({ ok: true, value });
export const err = (code: string, extra: Record<string, unknown> = {}): IdentityResult<never> =>
  ({ ok: false, error: { code, message: `پیامِ ثابتِ ${code}`, retryable: false, ...extra } }) as unknown as IdentityResult<never>;

export type Stub = { [K in keyof IdentityService]: ReturnType<typeof vi.fn> & IdentityService[K] };

export function stubIdentity(): Stub {
  const loginValue: LoginResult = { token: TOKEN, userId: "u_1", isNewUser: false, expiresAt: NOW + 14 * DAY };
  const authValue: Authenticated = { userId: "u_1", principal: null };
  const otp: OtpRequested = { expiresAt: NOW + 120_000, resendAfterMs: 60_000 };
  return {
    requestOtp: vi.fn(async () => ok(otp)),
    verifyOtp: vi.fn(async () => ok(loginValue)),
    authenticate: vi.fn(async () => ok(authValue)),
    logout: vi.fn(async () => ok(true as const)),
    logoutEverywhere: vi.fn(async () => ok(3)),
  } as unknown as Stub;
}

export type Rig = Readonly<{ http: IdentityHttp; identity: Stub; events: HttpEvent[]; clock: { t: number } }>;

export function rig(over: Readonly<{ config?: Record<string, unknown>; identity?: Stub }> = {}): Rig {
  const identity = over.identity ?? stubIdentity();
  const events: HttpEvent[] = [];
  const clock = { t: NOW };
  const c: Clock = { now: () => clock.t };
  const made = createIdentityHttp({
    config: { csrfSecret: CSRF_SECRET, allowedOrigins: [ORIGIN], ...(over.config ?? {}) },
    identity,
    crypto: nodeCrypto,
    clock: c,
    onEvent: (e) => events.push(e),
  });
  if (!made.ok) throw new Error(`rig: ${made.issues.join("|")}`);
  return { http: made.value, identity, events, clock };
}
