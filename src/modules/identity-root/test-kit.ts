/** ابزار آزمونِ identity-root (از index صادر نمی‌شود). همه‌چیز ساختگی است؛ هیچ رازِ واقعی‌ای نیست. */
import { createIdentityRoot } from "./root";
import type { RootTimers, WebPort } from "./types";

export type Calls = { readEnv: number; resolveEnv: number; openStore: number; identity: number; http: number; web: number; sms: number };

export type FakeTimers = RootTimers & { fire: () => void; pending: () => number; cleared: () => number };

export function fakeTimers(): FakeTimers {
  let fn: (() => void) | null = null;
  let cleared = 0;
  return {
    set: (f) => {
      fn = f;
      return { id: 1 };
    },
    clear: () => {
      cleared++;
      fn = null;
    },
    fire: () => fn?.(),
    pending: () => (fn ? 1 : 0),
    cleared: () => cleared,
  };
}

export const json = (status: number, body: unknown = { ok: true }): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export function fakeWeb(tag = "web"): WebPort {
  return {
    requestOtp: async () => json(200, { tag, fn: "requestOtp" }),
    verifyOtp: async () => json(200, { tag, fn: "verifyOtp" }),
    session: async () => json(200, { tag, fn: "session" }),
    logout: async () => json(200, { tag, fn: "logout" }),
    logoutEverywhere: async () => json(200, { tag, fn: "logoutEverywhere" }),
    authenticate: async () => ({ ok: true, userId: "u1", principal: { tag } }),
  };
}

export type Over = Partial<{
  readEnv: () => unknown;
  resolveEnv: (e: unknown) => unknown;
  openStore: () => unknown;
  identity: (o: unknown) => unknown;
  http: (o: unknown) => unknown;
  web: (o: unknown) => unknown;
  now: () => number;
  failureTtlMs: number;
  buildTimeoutMs: number;
  onEvent: (e: unknown) => void;
  onDownstreamEvent: (s: unknown, e: unknown) => void;
  timers: RootTimers;
}>;

/** ریشه‌ای کاملاً ساختگی؛ `over` هر پورت را عوض می‌کند. */
export function makeRoot(over: Over = {}) {
  const calls: Calls = { readEnv: 0, resolveEnv: 0, openStore: 0, identity: 0, http: 0, web: 0, sms: 0 };
  const seen: { identityOpts?: unknown; httpOpts?: unknown; webOpts?: unknown; env?: unknown } = {};
  const clockState = { t: 1_000_000 };
  const timers = fakeTimers();
  const events: unknown[] = [];
  const web = fakeWeb();
  const r = createIdentityRoot({
    readEnv: () => {
      calls.readEnv++;
      return over.readEnv ? over.readEnv() : { NODE_ENV: "test" };
    },
    resolveEnv: (e: unknown) => {
      calls.resolveEnv++;
      seen.env = e;
      return (over.resolveEnv ? over.resolveEnv(e) : { ok: true, value: { identity: { secret: "S" }, http: { csrfSecret: "C" }, clientIp: { kind: "header", name: "x-real-ip" } } }) as never;
    },
    openStore: async () => {
      calls.openStore++;
      return (over.openStore ? over.openStore() : { store: true }) as never;
    },
    sms: { sendOtp: async () => (calls.sms++, { ok: false }) },
    crypto: { c: true },
    clock: { now: over.now ?? (() => clockState.t) },
    factories: {
      identity: (o) => {
        calls.identity++;
        seen.identityOpts = o;
        return (over.identity ? over.identity(o) : { ok: true, value: { svc: true } }) as never;
      },
      http: (o) => {
        calls.http++;
        seen.httpOpts = o;
        return (over.http ? over.http(o) : { ok: true, value: { core: true } }) as never;
      },
      web: (o) => {
        calls.web++;
        seen.webOpts = o;
        return (over.web ? over.web(o) : { ok: true, value: web }) as never;
      },
    },
    onEvent: (e) => {
      events.push(e);
      over.onEvent?.(e);
    },
    ...(over.onDownstreamEvent ? { onDownstreamEvent: over.onDownstreamEvent as never } : {}),
    ...(over.failureTtlMs !== undefined ? { failureTtlMs: over.failureTtlMs } : {}),
    ...(over.buildTimeoutMs !== undefined ? { buildTimeoutMs: over.buildTimeoutMs } : {}),
    timers: over.timers ?? timers,
  });
  if (!r.ok) throw new Error("makeRoot: " + r.issues.join("|"));
  return { root: r.value, calls, seen, clockState, timers, events, web };
}

export const req = (method = "POST", headers: Record<string, string> = {}): Request => new Request("https://app.example.ir/api/auth/x", { method, headers });
