/** ابزار مشترکِ آزمون‌های rate-store-purge (از index صادر نمی‌شود). */
import type { PurgeableStore, PurgeLoopOptions, PurgeTimer } from "./types";

export const INTERVAL = 60_000;
export const DEADLINE = 10_000;
export const STORE_TIMEOUT = 2_000;
export const LIMIT = 100;
export const MAX_BATCHES = 3;
export const DRAIN = 250;
export const RETRY = 5_000;
export const MAX_RETRY = 40_000;

export type FakeTimerOptions = Readonly<{ throwOnAfter?: (ms: number, call: number) => boolean; leakyCancel?: boolean; throwOnCancel?: boolean }>;
type Entry = { at: number; fn: () => void; seq: number };

/** زمان‌سنجِ مجازی: `advance` رویدادها را به ترتیبِ زمان (و تازه‌ساخته‌ها را هم) اجرا می‌کند. */
export function fakeTimer(opts: FakeTimerOptions = {}) {
  let now = 0;
  let seq = 0;
  let calls = 0;
  const q = new Map<object, Entry>();
  const timer: PurgeTimer = {
    after(fn, ms) {
      calls += 1;
      if (opts.throwOnAfter?.(ms, calls)) throw new Error("secret-timer-failure");
      const h = { id: seq };
      q.set(h, { at: now + ms, fn, seq: seq++ });
      return h;
    },
    cancel(h) {
      if (opts.throwOnCancel) throw new Error("secret-cancel-failure");
      if (opts.leakyCancel) return;
      if (typeof h === "object" && h !== null) q.delete(h);
    },
  };
  const nextDue = (): [object, Entry] | null => {
    let best: [object, Entry] | null = null;
    for (const e of q) if (best === null || e[1].at < best[1].at || (e[1].at === best[1].at && e[1].seq < best[1].seq)) best = e;
    return best;
  };
  return {
    timer,
    now: (): number => now,
    pending: (): number => q.size,
    delays: (): number[] => [...q.values()].map((e) => e.at - now).sort((a, b) => a - b),
    afterCalls: (): number => calls,
    advance(ms: number): void {
      const end = now + ms;
      for (;;) {
        const e = nextDue();
        if (e === null || e[1].at > end) break;
        q.delete(e[0]);
        now = Math.max(now, e[1].at);
        e[1].fn();
      }
      now = end;
    },
    /** همهٔ زمان‌سنج‌های باقی‌مانده را (حتی اگر cancel نشت کرده باشد) فوراً اجرا می‌کند (برای آزمونِ تیک‌های کهنه). */
    fireAll(): void {
      for (const [h, e] of [...q]) {
        q.delete(h);
        e.fn();
      }
    },
  };
}

type Call = { id: number; limit: number | undefined; resolve: (v: unknown) => void; reject: (e: unknown) => void };

/** ذخیره‌ای که هر `purgeExpired` را یک وعدهٔ دستی می‌دهد. */
export function controlledStore() {
  const pending: Call[] = [];
  const limits: (number | undefined)[] = [];
  let calls = 0;
  let active = 0;
  let maxActive = 0;
  const store: PurgeableStore = {
    purgeExpired: (limit) =>
      new Promise<number>((resolve, reject) => {
        calls += 1;
        active += 1;
        maxActive = Math.max(maxActive, active);
        limits.push(limit);
        pending.push({
          id: calls,
          limit,
          resolve: (v) => {
            active -= 1;
            resolve(v as number);
          },
          reject: (e) => {
            active -= 1;
            reject(e);
          },
        });
      }),
  };
  return { store, pending, limits, calls: (): number => calls, maxActive: (): number => maxActive, last: (): Call => pending[pending.length - 1]! };
}

export const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** خطایی هم‌شکلِ `RatePgFailure` (فقط ساختار؛ بی‌import از ماژولِ دیگر). */
export const storeFailure = (code: string, pgCode?: string): Error & { error: { code: string; message: string; pgCode?: string } } =>
  Object.assign(new Error(code), { error: { code, message: "fixed", ...(pgCode !== undefined ? { pgCode } : {}) } });

export function goodOptions(store: PurgeableStore, timer: PurgeTimer, extra: Partial<Record<keyof PurgeLoopOptions, unknown>> = {}): PurgeLoopOptions {
  return {
    store,
    timer,
    intervalMs: INTERVAL,
    attemptDeadlineMs: DEADLINE,
    storeStatementTimeoutMs: STORE_TIMEOUT,
    batchLimit: LIMIT,
    maxBatchesPerRun: MAX_BATCHES,
    drainPauseMs: DRAIN,
    retryMs: RETRY,
    maxRetryMs: MAX_RETRY,
    ...extra,
  } as PurgeLoopOptions;
}

export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
