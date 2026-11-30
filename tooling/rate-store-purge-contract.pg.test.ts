/**
 * rate-store-purge × rate-store-pg روی PostgreSQL واقعی (ADR-0104): حلقهٔ نگهداشت با ذخیرهٔ واقعی
 *  (۱) پسماندِ منقضی را دسته‌دسته و کران‌دار پاک می‌کند و ردیفِ زنده را هرگز؛ سقفِ دورِ پُر ⇒ `saturated`، دورِ بعد باقی را می‌برد؛
 *  (۲) شکستِ واقعیِ زیرساخت را با کدِ بسته گزارش می‌کند و بازیابی می‌کند (NOT_MIGRATED ← مهاجرت؛ نبودِ حقِ DELETE ⇒ `42501` ← GRANT)؛
 *  (۳) دو «نمونهٔ سرور» هم‌زمان روی یک جدول: هر ردیف دقیقاً یک بار شمرده می‌شود (SKIP LOCKED)؛
 *  (۴) با زمان‌سنجِ واقعیِ Node (`createNodeTimer`) و ساعتِ واقعی کار می‌کند و `stop()` قطعی است.
 * شِمای یک‌بارمصرف (نه `public`/`rate_limit`)؛ بدونِ پایگاه، دروازهٔ صفر-ردِ CI قرمز می‌شود.
 */
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRatePurgeLoop } from "../src/modules/rate-store-purge";
import type { PurgeLoopOptions, RatePurgeLoop } from "../src/modules/rate-store-purge";
import { createPgRateStore } from "../src/modules/rate-store-pg";
import type { PgRateStore, RatePgDatabase } from "../src/modules/rate-store-pg";
import { createNodeTimer } from "../src/modules/settlement-runtime";
import { dbDescribe, openPgRateStore, type TestRateStore } from "../src/modules/rate-store-pg/test-kit";
import { fakeTimer } from "../src/modules/rate-store-purge/test-kit";

const BASE = { intervalMs: 60_000, attemptDeadlineMs: 10_000, storeStatementTimeoutMs: 2_000 } as const;
const opts = (store: PgRateStore, timer: PurgeLoopOptions["timer"], extra: Partial<PurgeLoopOptions> = {}): PurgeLoopOptions => ({ store, timer, ...BASE, ...extra });
const build = (o: PurgeLoopOptions): RatePurgeLoop => {
  const r = createRatePurgeLoop(o);
  if (!r.ok) throw new Error(`config: ${r.error.issues.join(",")}`);
  return r.value;
};
/** تا پایانِ دستهٔ در جریان (I/O واقعی) صبر می‌کند. */
const settled = async (loop: RatePurgeLoop, ms = 5_000): Promise<void> => {
  const end = Date.now() + ms;
  while (loop.status().inFlight) {
    if (Date.now() > end) throw new Error("دسته تمام نشد");
    await new Promise((r) => setTimeout(r, 5));
  }
};
const count = async (h: TestRateStore): Promise<number> => Number((await h.raw(`SELECT count(*)::text AS n FROM {{s}}.rate_state`))[0]?.["n"]);

async function seed(h: TestRateStore, expired: number, live: number): Promise<void> {
  const t0 = h.clock.now();
  for (let i = 0; i < expired; i++) await h.store.swap(`rl1|x|e${i}`, null, 1, t0 + 10);
  for (let i = 0; i < live; i++) await h.store.swap(`rl1|x|l${i}`, null, 1, t0 + 10_000_000);
  h.clock.set(t0 + 20); // ردیف‌های e* منقضی شدند
}

dbDescribe("rate-store-purge · حلقه با ذخیرهٔ PG واقعی", () => {
  let h: TestRateStore;
  beforeAll(async () => {
    h = await openPgRateStore();
  });
  afterAll(async () => {
    await h.dispose();
  });

  it("دسته‌دسته و کران‌دار پاک می‌کند: سقفِ دور ⇒ saturated؛ دورِ بعد باقی را می‌برد؛ زنده‌ها هرگز", async () => {
    await h.raw(`DELETE FROM {{s}}.rate_state`);
    await seed(h, 25, 5);
    const t = fakeTimer();
    const loop = build(opts(h.store, t.timer, { batchLimit: 10, maxBatchesPerRun: 2, drainPauseMs: 0 }));
    loop.start();
    await settled(loop);
    t.advance(0); // مکثِ ۰ ⇒ دستهٔ دوم
    await settled(loop);
    expect(loop.status()).toMatchObject({ runs: 1, batches: 2, totalPurged: 20, lastRunPurged: 20, saturated: true, lastOutcome: "ok" });
    expect(await count(h)).toBe(10); // ۵ منقضی + ۵ زنده
    t.advance(BASE.intervalMs); // دورِ دوم: ۵ منقضیِ مانده، دسته‌ای غیرپُر
    await settled(loop);
    expect(loop.status()).toMatchObject({ runs: 2, totalPurged: 25, lastRunPurged: 5, saturated: false });
    expect(await count(h)).toBe(5);
    const live = await h.raw(`SELECT key FROM {{s}}.rate_state ORDER BY key`);
    expect(live.map((r) => r["key"])).toEqual(["rl1|x|l0", "rl1|x|l1", "rl1|x|l2", "rl1|x|l3", "rl1|x|l4"]);
    await loop.stop();
  });

  it("جدولِ تهی و دورِ بیهوده: ۰ ردیف، موفق، بی‌خطا", async () => {
    await h.raw(`DELETE FROM {{s}}.rate_state`);
    const t = fakeTimer();
    const loop = build(opts(h.store, t.timer));
    loop.start();
    await settled(loop);
    expect(loop.status()).toMatchObject({ runs: 1, totalPurged: 0, lastOutcome: "ok", saturated: false, consecutiveFailures: 0 });
    await loop.stop();
  });

  it("شِمای مهاجرت‌نشده ⇒ NOT_MIGRATED (کدِ بسته، بی‌متنِ pg)؛ پس از مهاجرت، تلاشِ بعدی بدونِ دست‌کاریِ حلقه خوب می‌شود", async () => {
    const fresh = await openPgRateStore({ migrate: false });
    try {
      const t = fakeTimer();
      const loop = build(opts(fresh.store, t.timer, { retryMs: 5_000 }));
      loop.start();
      await settled(loop);
      const s = loop.status();
      expect(s).toMatchObject({ lastOutcome: "failed", lastFailure: "NOT_MIGRATED", consecutiveFailures: 1 });
      expect(JSON.stringify(s)).not.toMatch(/relation|does not exist|rate_state|SELECT/i);
      expect(t.delays()).toEqual([5_000]);
      const m = await fresh.store.migrate();
      expect(m.ok).toBe(true);
      t.advance(5_000);
      await settled(loop);
      expect(loop.status()).toMatchObject({ lastOutcome: "ok", lastFailure: null, consecutiveFailures: 0, runs: 2 });
      await loop.stop();
    } finally {
      await fresh.dispose();
    }
  });

  it("نبودِ حقِ DELETE (نقشِ ناقص) ⇒ DB_ERROR با lastPgCode=42501 و پس‌رو؛ پس از GRANT خوب می‌شود", async () => {
    const hh = await openPgRateStore();
    const role = `rate_purge_${randomBytes(4).toString("hex")}`;
    try {
      await hh.pool.query(`CREATE ROLE "${role}" NOLOGIN`);
      const q = (s: string): Promise<unknown> => hh.pool.query(s.split("{{s}}").join(`"${hh.schema}"`).split("{{r}}").join(`"${role}"`));
      await q(`GRANT USAGE ON SCHEMA {{s}} TO {{r}}`);
      await q(`GRANT SELECT ON {{s}}.rate_migration_ledger TO {{r}}`);
      await q(`GRANT SELECT, INSERT ON {{s}}.rate_state TO {{r}}`); // عمداً بی‌DELETE
      await q(`GRANT UPDATE (tat_ms, expires_at_ms) ON {{s}}.rate_state TO {{r}}`);
      const asApp: RatePgDatabase = {
        execute: (x) => hh.db.execute(x),
        transaction: (fn, cfg) =>
          hh.db.transaction(async (tx) => {
            await tx.execute(sql`SELECT set_config('role', ${role}, true)`);
            return fn(tx);
          }, cfg),
      };
      const made = createPgRateStore(asApp, { clock: hh.clock, schema: hh.schema });
      if (!made.ok) throw new Error("setup");
      await seed(hh, 3, 0);
      const t = fakeTimer();
      const loop = build(opts(made.value, t.timer));
      loop.start();
      await settled(loop);
      expect(loop.status()).toMatchObject({ lastOutcome: "failed", lastFailure: "DB_ERROR", lastPgCode: "42501", consecutiveFailures: 1, totalPurged: 0 });
      expect(await count(hh)).toBe(3);
      t.advance(5_000);
      await settled(loop);
      expect(loop.status()).toMatchObject({ consecutiveFailures: 2 });
      expect(t.delays()).toEqual([10_000]); // پس‌روی نمایی
      await q(`GRANT DELETE ON {{s}}.rate_state TO {{r}}`);
      t.advance(10_000);
      await settled(loop);
      expect(loop.status()).toMatchObject({ lastOutcome: "ok", lastPgCode: null, consecutiveFailures: 0, totalPurged: 3 });
      expect(await count(hh)).toBe(0);
      await loop.stop();
    } finally {
      try {
        await hh.pool.query(`DROP OWNED BY "${role}"`);
        await hh.pool.query(`DROP ROLE IF EXISTS "${role}"`);
      } finally {
        await hh.dispose();
      }
    }
  });

  it("دو نمونهٔ هم‌زمان روی یک جدول: جمعِ شمارش‌ها دقیقاً برابرِ ردیف‌های منقضی؛ هیچ ردیفِ زنده‌ای حذف نمی‌شود", async () => {
    await h.raw(`DELETE FROM {{s}}.rate_state`);
    await seed(h, 300, 20);
    const other = await h.reopen();
    try {
      const t1 = fakeTimer();
      const t2 = fakeTimer();
      const a = build(opts(h.store, t1.timer, { batchLimit: 25, maxBatchesPerRun: 40, drainPauseMs: 0 }));
      const b = build(opts(other.store, t2.timer, { batchLimit: 25, maxBatchesPerRun: 40, drainPauseMs: 0 }));
      a.start();
      b.start();
      for (let i = 0; i < 40 && (a.status().inFlight || b.status().inFlight || i === 0 || (await count(h)) > 20); i++) {
        await settled(a);
        await settled(b);
        t1.advance(0);
        t2.advance(0);
      }
      await settled(a);
      await settled(b);
      expect(a.status().totalPurged + b.status().totalPurged).toBe(300);
      expect(await count(h)).toBe(20);
      expect(a.status().consecutiveFailures + b.status().consecutiveFailures).toBe(0);
      await Promise.all([a.stop(), b.stop()]);
    } finally {
      await other.close();
    }
  });

  it("زمان‌سنجِ واقعیِ Node و ساعتِ واقعی: پسماند در دورِ نخست پاک می‌شود و stop قطعی است (هیچ دستهٔ بعدی نمی‌آید)", async () => {
    const rt = await openPgRateStore({ clock: { now: () => Date.now(), set: () => undefined, advance: () => undefined } });
    try {
      const nowMs = Date.now();
      for (let i = 0; i < 6; i++) await rt.store.swap(`rl1|r|${i}`, null, 1, nowMs + 1);
      await new Promise((r) => setTimeout(r, 15)); // منقضی شدند
      await rt.store.swap("rl1|r|live", null, 1, nowMs + 3_600_000);
      const loop = build(opts(rt.store, createNodeTimer({ unref: true }), { intervalMs: 1_000 }));
      expect(loop.start()).toEqual({ started: true });
      await settled(loop);
      expect(loop.status()).toMatchObject({ totalPurged: 6, lastOutcome: "ok", runs: 1 });
      const res = await loop.stop();
      expect(res).toEqual({ stopped: true, abandonedInFlight: false });
      const batches = loop.status().batches;
      await new Promise((r) => setTimeout(r, 1_300)); // بیش از intervalMs
      expect(loop.status().batches).toBe(batches);
      expect(await count(rt)).toBe(1);
    } finally {
      await rt.dispose();
    }
  });
});
