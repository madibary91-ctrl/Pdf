/** ابزار آزمونِ identity-web (از index صادر نمی‌شود). همهٔ مقدارها ساختگی‌اند. */
import { vi } from "vitest";
import { createIdentityWeb } from "./web";
import type { CoreResponse, CoreHttp, IdentityWeb, IdentityWebOptions, WebEvent } from "./types";

export const URL_OTP = "https://app.example.test/api/auth/otp";
export const ORIGIN = "https://app.example.test";
export const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** جریانِ بایتیِ بی‌پیش‌خوان (highWaterMark=0): فقط با `read()` واقعی `pull` می‌شود؛ `reads()` شمارِ pull است. */
export function countingStream(chunks: readonly (Uint8Array | string)[]): { stream: ReadableStream<Uint8Array>; reads: () => number; cancelled: () => boolean } {
  let i = 0;
  let pulls = 0;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(c) {
        pulls += 1;
        const next = chunks[i++];
        if (next === undefined) c.close();
        else c.enqueue(next as Uint8Array);
      },
      cancel() {
        cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, reads: () => pulls, cancelled: () => cancelled };
}

/** درخواستِ ساختگیِ سبک (برای Content-Length/جریان‌های سفارشی که `Request` واقعی نمی‌پذیرد). */
export const fakeRequest = (o: { method?: string; headers?: Record<string, string>; body?: ReadableStream<Uint8Array> | null }): Request =>
  ({ method: o.method ?? "POST", headers: new Headers(o.headers ?? {}), body: o.body ?? null }) as unknown as Request;

export const jsonHeaders = (extra: Record<string, string> = {}): Record<string, string> => ({ origin: ORIGIN, "content-type": "application/json", ...extra });

export const postJson = (body: string | Uint8Array, headers: Record<string, string> = jsonHeaders(), url = URL_OTP): Request =>
  new Request(url, { method: "POST", headers, body: body as BodyInit });

export const okResponse = (over: Partial<CoreResponse> = {}): CoreResponse => ({ status: 200, headers: { "content-type": "application/json; charset=utf-8" }, setCookie: [], body: { ok: true }, ...over });

export type CoreStub = { [K in keyof CoreHttp]: CoreHttp[K] extends (...a: never[]) => unknown ? ReturnType<typeof vi.fn> & CoreHttp[K] : CoreHttp[K] };

export function stubCore(): CoreStub {
  return {
    cookieName: "__Host-sid",
    requestOtp: vi.fn(async () => okResponse()),
    verifyOtp: vi.fn(async () => okResponse()),
    session: vi.fn(async () => okResponse()),
    logout: vi.fn(async () => okResponse()),
    logoutEverywhere: vi.fn(async () => okResponse()),
    authenticateRequest: vi.fn(async () => ({ ok: true as const, userId: "u_1", principal: null })),
  } as unknown as CoreStub;
}

export function rig(over: Partial<IdentityWebOptions> = {}, core: CoreStub = stubCore()): { web: IdentityWeb; core: CoreStub; events: WebEvent[] } {
  const events: WebEvent[] = [];
  const made = createIdentityWeb({ http: core as unknown as CoreHttp, onEvent: (e) => events.push(e), ...over });
  if (!made.ok) throw new Error(`rig: ${made.issues.join("|")}`);
  return { web: made.value, core, events };
}
