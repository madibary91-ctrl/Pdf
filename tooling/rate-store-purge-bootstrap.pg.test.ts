/**
 * rate-store-purge-bootstrap روی PostgreSQL واقعی (ADR-0105): بوتِ حلقه با env، ذخیرهٔ `createPgRateStore`ی واقعی و زمان‌سنجِ واقعیِ Node
 *  (۱) پسماندِ منقضی را پاک می‌کند و ردیفِ زنده را هرگز؛ `stop()` اجاره را `release` می‌کند و **استخر را نمی‌بندد**؛
 *  (۲) شِمای مهاجرت‌نشده بلعیده نمی‌شود (`NOT_MIGRATED` در وضعیت) و پس از مهاجرت با همان حلقه خوب می‌شود؛
 *  (۳) نامِ شِمای نامعتبر پیش از هر اتصال رد می‌شود؛
 *  (۴) از گلوی واقعیِ `registerRatePurge` (استخرِ `@/db`، ساعتِ واقعی، سیگنالِ process) می‌گذرد و شنونده‌های process را برمی‌گرداند؛
 *  (۵) پیش‌فرضِ خاموش با ماژولِ واقعی هیچ حلقه و اتصالی نمی‌سازد.
 * شِمای یک‌بارمصرف؛ بدونِ پایگاه، دروازهٔ صفر-ردِ CI قرمز می‌شود.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { registerRatePurge } from "../src/instrumentation-rate-purge";
import { getRatePurge, RATE_PURGE_STORE_KEY, startRatePurgeBootstrap } from "../src/modules/rate-store-purge-bootstrap";
import type { PurgeBootstrapOutcome, RatePurgeHandle } from "../src/modules/rate-store-purge-bootstrap";
import { dbDescribe, openPgRateStore, type TestRateStore } from "../src/modules/rate-store-pg/test-kit";
import { createNodeTimer } from "../src/modules/settlement-runtime";

const BASE = { RATE_PURGE_LOOP: "on", RATE_PURGE_INTERVAL_MS: "60000", RATE_PURGE_ATTEMPT_DEADLINE_MS: "10000", RATE_PURGE_STORE_STATEMENT_TIMEOUT_MS: "2000" } as const;

const until = async (cond: () => boolean | Promise<boolean>, what: string, ms = 8_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error(`timeout: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};
const startedOf = (o: PurgeBootstrapOutcome): RatePurgeHandle => {
  if (o.status !== "started") throw new Error(`expected started: ${o.status}${o.status === "failed" ? ` ${o.code} ${o.issues.join("|")}` : ""}`);
  return o.handle;
};
const count = async (h: TestRateStore): Promise<number> => Number((await h.raw(`SELECT count(*)::text AS n FROM {{s}}.rate_state`))[0]?.["n"]);

async function seed(h: TestRateStore, expired: number, live: number, liveExpiresAt: number): Promise<void> {
  const t0 = h.clock.now();
  for (let i = 0; i < expired; i++) await h.store.swap(`rl1|x|e${i}`, null, 1, t0 + 10);
  for (let i = 0; i < live; i++) await h.store.swap(`rl1|x|l${i}`, null, 1, liveExpiresAt);
  h.clock.set(t0 + 20); // ردیف‌های e* منقضی شدند
}

dbDescribe("rate-store-purge-bootstrap · بوت با PG واقعی", () => {
  let h: TestRateStore;
  beforeAll(async () => {
    h = await openPgRateStore();
  });
  afterAll(async () => {
    await h.dispose();
  });

  it("پسماندِ منقضی را (دسته‌دسته، با زمان‌سنجِ واقعی) می‌برد و زنده را نه؛ stop اجاره را release می‌کند و استخر را نمی‌بندد", async () => {
    await h.raw(`DELETE FROM {{s}}.rate_state`);
    await seed(h, 12, 4, h.clock.now() + 10_000_000);
    let released = 0;
    let closed = 0;
    const store: Record<symbol, unknown> = {};
    const handle = startedOf(
      await startRatePurgeBootstrap({
        env: { ...BASE, RATE_PURGE_SCHEMA: h.schema, RATE_PURGE_BATCH_LIMIT: "5", RATE_PURGE_MAX_BATCHES_PER_RUN: "10", RATE_PURGE_DRAIN_PAUSE_MS: "1" },
        store,
        openDatabase: () => ({ db: h.db, close: () => void (closed += 1), release: () => void (released += 1) }),
        timer: createNodeTimer(),
        clock: h.clock,
        signals: false,
      }),
    );
    await until(() => handle.status().loop?.totalPurged === 12, "۱۲ ردیف پاک شود");
    expect(handle.status().loop).toMatchObject({ lastOutcome: "ok", saturated: false, batches: 3, lastFailure: null });
    expect(await count(h)).toBe(4);
    const liveKeys = (await h.raw(`SELECT key FROM {{s}}.rate_state ORDER BY key`)).map((r) => r["key"]);
    expect(liveKeys).toEqual(["rl1|x|l0", "rl1|x|l1", "rl1|x|l2", "rl1|x|l3"]);
    const r = await handle.stop();
    expect(r).toEqual({ stopped: true, abandonedInFlight: false, released: true });
    expect([released, closed]).toEqual([1, 0]);
    expect(await h.raw(`SELECT 1 AS ok`)).toEqual([{ ok: 1 }]); // استخر هنوز زنده است
    expect(store[RATE_PURGE_STORE_KEY]).toBeUndefined();
  });

  it("شِمای مهاجرت‌نشده بلعیده نمی‌شود (NOT_MIGRATED بی‌متنِ pg)؛ پس از مهاجرت همان حلقه بدونِ دست‌کاری خوب می‌شود", async () => {
    const fresh = await openPgRateStore({ migrate: false });
    try {
      const store: Record<symbol, unknown> = {};
      const handle = startedOf(
        await startRatePurgeBootstrap({
          env: { ...BASE, RATE_PURGE_SCHEMA: fresh.schema, RATE_PURGE_RETRY_MS: "100", RATE_PURGE_MAX_RETRY_MS: "100" },
          store,
          openDatabase: () => ({ db: fresh.db, release: () => undefined }),
          timer: createNodeTimer(),
          clock: fresh.clock,
          signals: false,
        }),
      );
      await until(() => handle.status().loop?.lastFailure === "NOT_MIGRATED", "NOT_MIGRATED دیده شود");
      expect(handle.status().state).toBe("running"); // حلقه نمرده؛ شکست در وضعیت است
      expect(JSON.stringify(handle.status())).not.toMatch(/relation|does not exist|rate_state|SELECT/i);
      const m = await fresh.store.migrate();
      expect(m.ok).toBe(true);
      await until(() => handle.status().loop?.lastFailure === null && handle.status().loop?.lastOutcome === "ok", "پس از مهاجرت خوب شود");
      expect(handle.status().loop?.consecutiveFailures).toBe(0);
      await handle.stop();
    } finally {
      await fresh.dispose();
    }
  });

  it("نامِ شِمای نامعتبر ⇒ INVALID_CONFIG پیش از هر اتصال", async () => {
    let opens = 0;
    const out = await startRatePurgeBootstrap({
      env: { ...BASE, RATE_PURGE_SCHEMA: "Bad-Name; DROP" },
      store: {},
      openDatabase: () => {
        opens += 1;
        return { db: h.db, release: () => undefined };
      },
      timer: createNodeTimer(),
      clock: h.clock,
    });
    expect(out).toMatchObject({ status: "failed", code: "INVALID_CONFIG" });
    expect(JSON.stringify(out)).not.toContain("DROP");
    expect(opens).toBe(0);
  });
});

dbDescribe("rate-store-purge-bootstrap · گلوی واقعیِ registerRatePurge", () => {
  let h: TestRateStore;
  beforeAll(async () => {
    h = await openPgRateStore({ clock: undefined });
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await getRatePurge(globalThis)?.stop();
  });
  afterAll(async () => {
    await h.dispose();
    const { pool } = await import("../src/db");
    await pool.end();
  });

  it("پیش‌فرضِ خاموش با ماژولِ واقعی: هیچ دستگیره‌ای روی globalThis و هیچ شنونده‌ای روی process نیست", async () => {
    vi.stubEnv("RATE_PURGE_LOOP", "");
    const before = [process.listenerCount("SIGTERM"), process.listenerCount("SIGINT")];
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await registerRatePurge();
    expect(getRatePurge(globalThis)).toBeNull();
    expect([process.listenerCount("SIGTERM"), process.listenerCount("SIGINT")]).toEqual(before);
    expect(log.mock.calls.map((c) => JSON.parse(String(c[0])))).toEqual([{ scope: "rate-purge", type: "purge.disabled" }]);
    log.mockRestore();
  });

  it("روشن: استخرِ @/db، ساعتِ واقعی و سیگنالِ process؛ ردیفِ منقضی می‌رود، زنده می‌ماند؛ stop شنونده‌ها را برمی‌گرداند و استخرِ برنامه را نمی‌بندد", async () => {
    await h.raw(`DELETE FROM {{s}}.rate_state`);
    const now = Date.now();
    for (let i = 0; i < 6; i++) await h.store.swap(`rl1|g|e${i}`, null, 1, 1_000_100); // نسبت به ساعتِ واقعی همه منقضی‌اند (۱۹۷۰)
    for (let i = 0; i < 2; i++) await h.store.swap(`rl1|g|l${i}`, null, 1, now + 10_000_000);
    // ساعتِ آزمونِ h برای seed است؛ حلقه با ساعتِ واقعیِ گلو می‌خواند ⇒ ۶ ردیفِ ۱۹۷۰ منقضی و ۲ زنده.
    for (const [k, v] of Object.entries({ ...BASE, RATE_PURGE_SCHEMA: h.schema })) vi.stubEnv(k, v);
    const before = [process.listenerCount("SIGTERM"), process.listenerCount("SIGINT")];
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await registerRatePurge();
    const handle = getRatePurge(globalThis);
    expect(handle).not.toBeNull();
    expect([process.listenerCount("SIGTERM"), process.listenerCount("SIGINT")]).toEqual([before[0]! + 1, before[1]! + 1]);
    await until(() => handle?.status().loop?.totalPurged === 6, "۶ ردیف پاک شود");
    expect(await count(h)).toBe(2);
    await handle?.stop();
    expect([process.listenerCount("SIGTERM"), process.listenerCount("SIGINT")]).toEqual(before);
    const { db } = await import("../src/db");
    const { sql } = await import("drizzle-orm");
    await expect(db.execute(sql`select 1 as ok`)).resolves.toBeDefined(); // استخرِ برنامه هنوز باز است
    const events = log.mock.calls.map((c) => JSON.parse(String(c[0])) as { scope: string; type: string });
    expect(events.every((e) => e.scope === "rate-purge")).toBe(true);
    expect(events.map((e) => e.type)).toEqual(["purge.started", "purge.stopped"]);
    log.mockRestore();
  });
});
