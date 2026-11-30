/** ابزار مشترکِ آزمون‌های rate-store-purge-bootstrap (از index صادر نمی‌شود). هیچ ماژولِ دیگری import نمی‌شود جز رابط‌های عمومی. */
import type { PgRateStore, RatePgResult, RatePgStoreOptions } from "@/modules/rate-store-pg";
import type { PurgeBootstrapConfig, PurgeBootstrapEvent, PurgeOpenedDatabase, PurgeSignal, PurgeSignalSource } from "./types";

export const GOOD_ENV: Readonly<Record<string, string>> = Object.freeze({
  RATE_PURGE_LOOP: "on",
  RATE_PURGE_INTERVAL_MS: "60000",
  RATE_PURGE_ATTEMPT_DEADLINE_MS: "10000",
  RATE_PURGE_STORE_STATEMENT_TIMEOUT_MS: "2000",
});

type Entry = { at: number; fn: () => void; seq: number };
export type FakeTimerOptions = Readonly<{ throwOnAfter?: boolean }>;

/** زمان‌سنجِ مجازیِ کوچک (نمونهٔ ساختاریِ `PurgeTimer`). */
export function fakeTimer(opts: FakeTimerOptions = {}) {
  let now = 0;
  let seq = 0;
  const q = new Map<object, Entry>();
  return {
    timer: {
      after(fn: () => void, ms: number): unknown {
        if (opts.throwOnAfter) throw new Error("secret-timer-failure");
        const h = { id: seq };
        q.set(h, { at: now + ms, fn, seq: seq++ });
        return h;
      },
      cancel(h: unknown): void {
        if (typeof h === "object" && h !== null) q.delete(h);
      },
    },
    pending: (): number => q.size,
    advance(ms: number): void {
      const end = now + ms;
      for (;;) {
        let best: [object, Entry] | null = null;
        for (const e of q) if (best === null || e[1].at < best[1].at || (e[1].at === best[1].at && e[1].seq < best[1].seq)) best = e;
        if (best === null || best[1].at > end) break;
        q.delete(best[0]);
        now = Math.max(now, best[1].at);
        best[1].fn();
      }
      now = end;
    },
  };
}

export type FakeStore = Readonly<{ store: PgRateStore; calls: () => number; limits: () => readonly (number | undefined)[]; options: () => RatePgStoreOptions | null }>;

/** ذخیرهٔ ساختگی با سازندهٔ تزریقی (`createStore`)؛ `purge` نتیجهٔ هر فراخوانی را تعیین می‌کند. */
export function fakeStoreFactory(purge: () => Promise<number> = () => Promise.resolve(0)) {
  let calls = 0;
  const limits: (number | undefined)[] = [];
  let lastOptions: RatePgStoreOptions | null = null;
  const createStore = (_db: unknown, options: RatePgStoreOptions): RatePgResult<PgRateStore> => {
    lastOptions = options;
    const store = {
      schema: options.schema ?? "rate_limit",
      read: () => Promise.resolve(null),
      swap: () => Promise.resolve(false),
      purgeExpired: (limit?: number): Promise<number> => {
        calls += 1;
        limits.push(limit);
        return purge();
      },
      migrate: () => Promise.reject(new Error("unused")),
      status: () => Promise.reject(new Error("unused")),
    } as unknown as PgRateStore;
    return { ok: true, value: store };
  };
  return { createStore, calls: (): number => calls, limits: (): readonly (number | undefined)[] => limits, options: (): RatePgStoreOptions | null => lastOptions };
}

export type FakeDatabase = Readonly<{
  open: () => Promise<PurgeOpenedDatabase>;
  opens: () => number;
  releases: () => number;
  closes: () => number;
}>;

export function fakeDatabase(opts: Readonly<{ rejectOpen?: boolean; releaseThrows?: boolean; delay?: Promise<void>; db?: unknown }> = {}): FakeDatabase {
  let opens = 0;
  let releases = 0;
  let closes = 0;
  return {
    open: async () => {
      opens += 1;
      if (opts.delay) await opts.delay;
      if (opts.rejectOpen) throw new Error(["postgres:", "//user:LEAK-CANARY-pw@host/db"].join(""));
      return {
        db: "db" in opts ? opts.db : {},
        close: () => {
          closes += 1;
        },
        release: () => {
          releases += 1;
          if (opts.releaseThrows) throw new Error("LEAK-CANARY-release");
        },
      };
    },
    opens: () => opens,
    releases: () => releases,
    closes: () => closes,
  };
}

export type FakeSignals = Readonly<{ source: PurgeSignalSource; emit: (s: PurgeSignal) => void; count: (s: PurgeSignal) => number }>;
export function fakeSignals(opts: Readonly<{ throwOnOn?: boolean }> = {}): FakeSignals {
  const l: Record<PurgeSignal, Set<() => void>> = { SIGTERM: new Set(), SIGINT: new Set() };
  return {
    source: {
      on: (s, fn) => {
        if (opts.throwOnOn && s === "SIGINT") throw new Error("no-signals");
        l[s].add(fn);
      },
      off: (s, fn) => {
        l[s].delete(fn);
      },
    },
    emit: (s) => {
      for (const fn of [...l[s]]) fn();
    },
    count: (s) => l[s].size,
  };
}

export function recordingLog() {
  const events: PurgeBootstrapEvent[] = [];
  return { log: (e: PurgeBootstrapEvent): void => void events.push(e), events };
}

export type Kit = Readonly<{
  config: PurgeBootstrapConfig;
  store: Record<symbol, unknown>;
  timer: ReturnType<typeof fakeTimer>;
  fake: ReturnType<typeof fakeStoreFactory>;
  database: FakeDatabase;
  signals: FakeSignals;
  rec: ReturnType<typeof recordingLog>;
}>;

/** پیکربندیِ کامل با پیش‌فرض‌های سالم؛ `over` هر بخش را بازنویسی می‌کند. */
export function makeKit(over: Partial<{ env: Record<string, string | undefined>; purge: () => Promise<number>; timerOpts: FakeTimerOptions; databaseOpts: Parameters<typeof fakeDatabase>[0]; store: Record<symbol, unknown> }> = {}): Kit {
  const timer = fakeTimer(over.timerOpts);
  const fake = fakeStoreFactory(over.purge);
  const database = fakeDatabase(over.databaseOpts);
  const signals = fakeSignals();
  const rec = recordingLog();
  const store = over.store ?? {};
  const config: PurgeBootstrapConfig = {
    env: over.env ?? { ...GOOD_ENV },
    store,
    openDatabase: database.open,
    timer: timer.timer,
    clock: { now: () => 1_000_000 },
    signals: signals.source,
    log: rec.log,
    createStore: fake.createStore,
  };
  return { config, store, timer, fake, database, signals, rec };
}

export const flush = async (n = 8): Promise<void> => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};
