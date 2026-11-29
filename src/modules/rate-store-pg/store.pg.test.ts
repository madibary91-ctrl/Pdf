/**
 * ذخیرهٔ نرخ روی PostgreSQL واقعی (ADR-0099): قرارداد، هم‌زمانیِ واقعی، انقضا، نگهداشت، نگهبان‌ها و ماندگاری.
 * شِمای یک‌بارمصرف (test-kit.ts)؛ بدونِ پایگاه رد می‌شود (دروازهٔ CI صفر-رد را قرمز می‌کند).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { RatePgFailure } from "./errors";
import { dbDescribe, openPgRateStore, type TestRateStore } from "./test-kit";

const codeOf = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "no-throw";
  } catch (e) {
    return e instanceof RatePgFailure ? e.error.code : `foreign:${String(e)}`;
  }
};
let n = 0;
const fresh = (): string => `rl1|test|k${++n}`;

dbDescribe("rate-store-pg · قرارداد روی PG", () => {
  let h: TestRateStore;
  beforeAll(async () => {
    h = await openPgRateStore();
  });
  afterAll(async () => {
    await h.dispose();
  });

  it("read کلیدِ ناموجود ⇒ null", async () => {
    expect(await h.store.read(fresh())).toBeNull();
  });

  it("swap(null) می‌نویسد؛ read همان را می‌دهد؛ swap(null)ِ دوباره می‌بازد و مقدار را عوض نمی‌کند", async () => {
    const k = fresh();
    expect(await h.store.swap(k, null, 100, h.clock.now() + 1000)).toBe(true);
    expect(await h.store.read(k)).toBe(100);
    expect(await h.store.swap(k, null, 200, h.clock.now() + 1000)).toBe(false);
    expect(await h.store.read(k)).toBe(100);
  });

  it("swap(expected) فقط با مقدارِ برابر می‌برد؛ نابرابر و کلیدِ ناموجود می‌بازند", async () => {
    const k = fresh();
    await h.store.swap(k, null, 100, h.clock.now() + 1000);
    expect(await h.store.swap(k, 99, 150, h.clock.now() + 1000)).toBe(false);
    expect(await h.store.read(k)).toBe(100);
    expect(await h.store.swap(k, 100, 150, h.clock.now() + 1000)).toBe(true);
    expect(await h.store.read(k)).toBe(150);
    expect(await h.store.swap(fresh(), 5, 6, h.clock.now() + 1000)).toBe(false);
  });

  it("مقدارِ ۰ و MAX_SAFE_INTEGER دقیق ذخیره و خوانده می‌شود (بی‌گردکردن)", async () => {
    const a = fresh();
    const b = fresh();
    expect(await h.store.swap(a, null, 0, h.clock.now() + 1000)).toBe(true);
    expect(await h.store.read(a)).toBe(0);
    expect(await h.store.swap(a, 0, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(await h.store.read(a)).toBe(Number.MAX_SAFE_INTEGER);
    expect(await h.store.swap(b, null, Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(await h.store.swap(b, Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER - 2, Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(await h.store.read(b)).toBe(Number.MAX_SAFE_INTEGER - 2);
  });

  it("کلیدها جدا هستند؛ حساس به حروف؛ یونیکد و ۳۰۰ نویسه دقیق", async () => {
    const base = fresh();
    const keys = [base, base.toUpperCase(), `${base}x`, `${base}|۱`, `${base}😀`, "z".repeat(300)];
    for (const [i, k] of keys.entries()) expect(await h.store.swap(k, null, i + 1, h.clock.now() + 1000)).toBe(true);
    for (const [i, k] of keys.entries()) expect(await h.store.read(k)).toBe(i + 1);
  });

  it("انقضا: در لحظهٔ expiresAt مرده است (مرزِ ≤)؛ پیش از آن زنده", async () => {
    const k = fresh();
    const t0 = h.clock.now();
    await h.store.swap(k, null, 7, t0 + 100);
    h.clock.set(t0 + 99);
    expect(await h.store.read(k)).toBe(7);
    h.clock.set(t0 + 100);
    expect(await h.store.read(k)).toBeNull();
    h.clock.set(t0);
  });

  it("ردیفِ منقضی با swap(null) زنده می‌شود؛ با swap(expected) نه (مثلِ ذخیرهٔ حافظه)", async () => {
    const k = fresh();
    const t0 = h.clock.now();
    await h.store.swap(k, null, 7, t0 + 100);
    h.clock.set(t0 + 150);
    expect(await h.store.swap(k, 7, 8, t0 + 1000)).toBe(false); // منقضی ⇒ «نبود»
    expect(await h.store.swap(k, null, 9, t0 + 1000)).toBe(true);
    expect(await h.store.read(k)).toBe(9);
    h.clock.set(t0);
  });

  it("ردیفِ زنده با swap(null) هرگز بازنویسی نمی‌شود، حتی اگر مقدارش ۰ باشد", async () => {
    const k = fresh();
    await h.store.swap(k, null, 0, h.clock.now() + 1000);
    expect(await h.store.swap(k, null, 5, h.clock.now() + 1000)).toBe(false);
    expect(await h.store.read(k)).toBe(0);
  });

  it("۵۰ رقیبِ هم‌زمان روی کلیدِ نو: دقیقاً یک برنده", async () => {
    const k = fresh();
    const res = await Promise.all(Array.from({ length: 50 }, (_, i) => h.store.swap(k, null, i + 1, h.clock.now() + 10_000)));
    expect(res.filter((x) => x === true)).toHaveLength(1);
    expect(res.filter((x) => x === false)).toHaveLength(49);
    expect(await h.store.read(k)).toBe(res.indexOf(true) + 1);
  });

  it("۵۰ رقیبِ هم‌زمان روی یک مقدارِ موجود: دقیقاً یک برنده", async () => {
    const k = fresh();
    await h.store.swap(k, null, 1, h.clock.now() + 10_000);
    const res = await Promise.all(Array.from({ length: 50 }, (_, i) => h.store.swap(k, 1, i + 100, h.clock.now() + 10_000)));
    expect(res.filter((x) => x === true)).toHaveLength(1);
  });

  it("شمارندهٔ CAS زیرِ رقابتِ شدید هیچ افزایشی را گم نمی‌کند (۲۰ کارگر × ۱۰)", async () => {
    const k = fresh();
    await h.store.swap(k, null, 0, h.clock.now() + 100_000);
    const worker = async (): Promise<void> => {
      for (let done = 0; done < 10; ) {
        const cur = await h.store.read(k);
        if (cur === null) throw new Error("lost");
        if (await h.store.swap(k, cur, cur + 1, h.clock.now() + 100_000)) done++;
      }
    };
    await Promise.all(Array.from({ length: 20 }, worker));
    expect(await h.store.read(k)).toBe(200);
  });

  it("رقابتِ هم‌زمان روی ردیفِ منقضی: دقیقاً یک نفر آن را زنده می‌کند", async () => {
    const k = fresh();
    const t0 = h.clock.now();
    await h.store.swap(k, null, 1, t0 + 10);
    h.clock.set(t0 + 20);
    const res = await Promise.all(Array.from({ length: 30 }, (_, i) => h.store.swap(k, null, i + 10, t0 + 5000)));
    expect(res.filter((x) => x === true)).toHaveLength(1);
    h.clock.set(t0);
  });

  it("ورودیِ بد پیش از پایگاه رد می‌شود و ردیفی نمی‌سازد", async () => {
    expect(await codeOf(h.store.swap("", null, 1, 2))).toBe("INVALID_ARGUMENT");
    expect(await codeOf(h.store.swap("a\u0000b", null, 1, 2))).toBe("INVALID_ARGUMENT");
    expect(await codeOf(h.store.swap("k", null, -1, 2))).toBe("INVALID_ARGUMENT");
    expect(await codeOf(h.store.read("\ud800"))).toBe("INVALID_ARGUMENT");
  });

  it("قیدهای پایگاه (دفاع در عمق) دادهٔ بد از مسیرِ دیگر را رد می‌کنند", async () => {
    await expect(h.raw(`INSERT INTO {{s}}.rate_state VALUES ('', 1, 1)`)).rejects.toMatchObject({ code: "23514", constraint: "rate_state_key_ck" });
    await expect(h.raw(`INSERT INTO {{s}}.rate_state VALUES ('x', -1, 1)`)).rejects.toMatchObject({ code: "23514", constraint: "rate_state_value_ck" });
    await expect(h.raw(`INSERT INTO {{s}}.rate_state VALUES ('x', 1, -1)`)).rejects.toMatchObject({ code: "23514", constraint: "rate_state_expiry_ck" });
    await expect(h.raw(`INSERT INTO {{s}}.rate_state VALUES ('x', 1, 9007199254740992)`)).rejects.toMatchObject({ code: "23514", constraint: "rate_state_expiry_ck" });
    await expect(h.raw(`INSERT INTO {{s}}.rate_state VALUES ('${"a".repeat(301)}', 1, 1)`)).rejects.toMatchObject({ code: "23514", constraint: "rate_state_key_ck" });
  });

  it("TRUNCATE (حتی با مالکِ جدول) با تریگر رد می‌شود و ردیف‌ها می‌مانند", async () => {
    const k = fresh();
    await h.store.swap(k, null, 3, h.clock.now() + 1000);
    await expect(h.raw(`TRUNCATE {{s}}.rate_state`)).rejects.toMatchObject({ code: "23000" });
    expect(await h.store.read(k)).toBe(3);
  });
});

dbDescribe("rate-store-pg · نگهداشت (purgeExpired)", () => {
  let h: TestRateStore;
  beforeEach(async () => {
    h = await openPgRateStore();
  });
  afterAll(async () => {
    /* هر آزمون خودش پاک می‌کند */
  });
  const count = async (): Promise<number> => Number((await h.raw(`SELECT count(*)::int AS c FROM {{s}}.rate_state`))[0]?.["c"]);

  it("فقط منقضی‌ها پاک می‌شوند؛ زنده‌ها و مرزِ ≤ دقیق", async () => {
    try {
      const t0 = h.clock.now();
      await h.store.swap("a", null, 1, t0 + 10);
      await h.store.swap("b", null, 1, t0 + 20);
      await h.store.swap("c", null, 1, t0 + 1000);
      h.clock.set(t0 + 20);
      expect(await h.store.purgeExpired()).toBe(2); // a و b (b دقیقاً در مرز)
      expect(await count()).toBe(1);
      expect(await h.store.read("c")).toBe(1);
      expect(await h.store.purgeExpired()).toBe(0);
    } finally {
      await h.dispose();
    }
  });

  it("سقفِ limit رعایت می‌شود و با تکرار همه پاک می‌شود", async () => {
    try {
      for (let i = 0; i < 25; i++) await h.store.swap(`k${i}`, null, 1, 10);
      expect(await h.store.purgeExpired(10)).toBe(10);
      expect(await count()).toBe(15);
      expect(await h.store.purgeExpired(10)).toBe(10);
      expect(await h.store.purgeExpired(10)).toBe(5);
      expect(await count()).toBe(0);
    } finally {
      await h.dispose();
    }
  });

  it("ردیفی که هم‌زمان زنده می‌شود پاک نمی‌شود و نوشتنِ زنده مسدود نمی‌ماند", async () => {
    try {
      const t0 = h.clock.now();
      for (let i = 0; i < 200; i++) await h.store.swap(`k${i}`, null, 1, t0 + 10);
      h.clock.set(t0 + 50);
      const revive = Promise.all(Array.from({ length: 200 }, (_, i) => h.store.swap(`k${i}`, null, 9, t0 + 100_000)));
      const purge = Promise.all([h.store.purgeExpired(100), h.store.purgeExpired(100), h.store.purgeExpired(100)]);
      const [revived] = await Promise.all([revive, purge]);
      // هر کلید یا زنده شده (و مقدارش ۹ است) یا پاک و بعد زنده شده؛ هیچ زنده‌ای گم نشده
      expect(revived.every((x) => x === true)).toBe(true);
      for (let i = 0; i < 200; i++) expect(await h.store.read(`k${i}`)).toBe(9);
    } finally {
      await h.dispose();
    }
  });

  it("ردیفِ قفل‌شده توسطِ تراکنشِ دیگر را رد می‌کند و منتظر نمی‌ماند (SKIP LOCKED)", async () => {
    try {
      const t0 = h.clock.now();
      await h.store.swap("locked", null, 1, t0 + 10);
      await h.store.swap("free", null, 1, t0 + 10);
      h.clock.set(t0 + 50);
      const holder = await h.pool.connect();
      try {
        await holder.query("BEGIN");
        await holder.query(`SELECT 1 FROM "${h.schema}".rate_state WHERE key = 'locked' FOR UPDATE`);
        const started = Date.now();
        expect(await h.store.purgeExpired()).toBe(1); // فقط «free»؛ بی‌SKIP LOCKED تا مهلتِ قفل منتظر می‌ماند و می‌پرتابد
        expect(Date.now() - started).toBeLessThan(1000);
        expect(await count()).toBe(1);
      } finally {
        await holder.query("ROLLBACK");
        holder.release();
      }
      expect(await h.store.purgeExpired()).toBe(1);
      expect(await count()).toBe(0);
    } finally {
      await h.dispose();
    }
  });

  it("purge روی ذخیرهٔ بی‌حق/نامهاجرت‌شده به‌جای بی‌صدا موفق‌شدن می‌پرتابد", async () => {
    const bare = await openPgRateStore({ migrate: false });
    try {
      expect(await codeOf(bare.store.purgeExpired())).toBe("NOT_MIGRATED");
    } finally {
      await bare.dispose();
      await h.dispose();
    }
  });
});

dbDescribe("rate-store-pg · مهاجرت، وضعیت و نگهبان‌ها", () => {
  it("بدونِ مهاجرت: همهٔ عملیات NOT_MIGRATED می‌پرتابند و status ready=false", async () => {
    const h = await openPgRateStore({ migrate: false });
    try {
      expect(await codeOf(h.store.read("k"))).toBe("NOT_MIGRATED");
      expect(await codeOf(h.store.swap("k", null, 1, 2))).toBe("NOT_MIGRATED");
      const st = await h.store.status();
      expect(st).toMatchObject({ ok: true, value: { schemaExists: true, ready: false, pending: ["0001_init"] } });
    } finally {
      await h.dispose();
    }
  });

  it("شِمای ناموجود: NOT_MIGRATED، و migrate شِما **نمی‌سازد**", async () => {
    const h = await openPgRateStore({ migrate: false, create: false });
    try {
      expect(await codeOf(h.store.read("k"))).toBe("NOT_MIGRATED");
      expect(await h.store.migrate()).toMatchObject({ ok: false, error: { code: "NOT_MIGRATED" } });
      expect(await h.store.status()).toMatchObject({ ok: true, value: { schemaExists: false, ready: false } });
      expect(await h.raw(`SELECT 1 FROM pg_namespace WHERE nspname = '${h.schema}'`)).toHaveLength(0);
    } finally {
      await h.dispose();
    }
  });

  it("migrate idempotent است و دومی چیزی اعمال نمی‌کند؛ status آماده", async () => {
    const h = await openPgRateStore();
    try {
      expect(await h.store.migrate()).toEqual({ ok: true, value: { applied: [], alreadyApplied: ["0001_init"] } });
      expect(await h.store.status()).toEqual({ ok: true, value: { schemaExists: true, applied: ["0001_init"], pending: [], problems: [], ready: true } });
    } finally {
      await h.dispose();
    }
  });

  it("migrateِ هم‌زمانِ ۸ فرایند امن است: دقیقاً یکی اعمال می‌کند، بقیه می‌بینند", async () => {
    const h = await openPgRateStore({ migrate: false });
    try {
      const res = await Promise.all(Array.from({ length: 8 }, () => h.store.migrate()));
      expect(res.every((r) => r.ok)).toBe(true);
      expect(res.filter((r) => r.ok && r.value.applied.length === 1)).toHaveLength(1);
      expect((await h.raw(`SELECT count(*)::int AS c FROM {{s}}.rate_migration_ledger`))[0]?.["c"]).toBe(1);
    } finally {
      await h.dispose();
    }
  });

  it("دفترِ دست‌کاری‌شده ⇒ MIGRATION_TAMPERED در همهٔ مسیرها", async () => {
    const h = await openPgRateStore();
    try {
      await h.raw(`UPDATE {{s}}.rate_migration_ledger SET checksum = 'x'`);
      const fresh2 = await h.reopen();
      expect(await codeOf(fresh2.store.read("k"))).toBe("MIGRATION_TAMPERED");
      expect(await h.store.migrate()).toMatchObject({ ok: false, error: { code: "MIGRATION_TAMPERED" } });
      expect(await fresh2.store.status()).toMatchObject({ ok: false, error: { code: "MIGRATION_TAMPERED" } });
      await fresh2.close();
    } finally {
      await h.dispose();
    }
  });

  it("پایگاهِ «از آینده» ⇒ MIGRATION_UNKNOWN", async () => {
    const h = await openPgRateStore();
    try {
      await h.raw(`INSERT INTO {{s}}.rate_migration_ledger (name, checksum) VALUES ('0009_future', 'x')`);
      const s2 = await h.reopen();
      expect(await codeOf(s2.store.read("k"))).toBe("MIGRATION_UNKNOWN");
      await s2.close();
    } finally {
      await h.dispose();
    }
  });

  it("تریگرِ ضدِ TRUNCATE خاموش/حذف ⇒ UNSAFE_SESSION و status مشکل می‌گوید؛ migrate برنمی‌گرداند", async () => {
    const h = await openPgRateStore();
    try {
      await h.raw(`ALTER TABLE {{s}}.rate_state DISABLE TRIGGER rate_state_no_truncate`);
      const s2 = await h.reopen();
      expect(await codeOf(s2.store.swap("k", null, 1, 2))).toBe("UNSAFE_SESSION");
      expect(await codeOf(s2.store.read("k"))).toBe("UNSAFE_SESSION"); // آمادگی در خواندن هم لازم است
      const st = await s2.store.status();
      expect(st).toMatchObject({ ok: true, value: { ready: false } });
      expect(st.ok && st.value.problems.join(" ")).toContain("rate_state_no_truncate");
      expect(await h.store.migrate()).toMatchObject({ ok: false, error: { code: "UNSAFE_SESSION" } });
      await s2.close();
    } finally {
      await h.dispose();
    }
  });

  it("قیدِ حذف‌شده ⇒ UNSAFE_SESSION", async () => {
    const h = await openPgRateStore();
    try {
      await h.raw(`ALTER TABLE {{s}}.rate_state DROP CONSTRAINT rate_state_value_ck`);
      const s2 = await h.reopen();
      expect(await codeOf(s2.store.swap("k", null, 1, 2))).toBe("UNSAFE_SESSION");
      await s2.close();
    } finally {
      await h.dispose();
    }
  });

  it("جلسهٔ session_replication_role=replica (تریگرها خاموش): نوشتن بسته است", async () => {
    const h = await openPgRateStore();
    try {
      // نقشِ جلسه را فقط روی یک اتصال عوض می‌کنیم و ذخیره را روی همان اتصال می‌سازیم.
      const client = await h.pool.connect();
      try {
        await client.query("SET session_replication_role = replica");
        const { drizzle } = await import("drizzle-orm/node-postgres");
        const { createPgRateStore } = await import("./store");
        const one = createPgRateStore(drizzle(client), { clock: h.clock, schema: h.schema });
        if (!one.ok) throw new Error("setup");
        expect(await codeOf(one.value.swap("k", null, 1, 2))).toBe("UNSAFE_SESSION");
      } finally {
        await client.query("RESET session_replication_role").catch(() => undefined);
        client.release();
      }
    } finally {
      await h.dispose();
    }
  });

  it("مهلتِ پایگاه: قفلِ نگه‌داشته‌شده ⇒ شکستِ ثابت (نه آویزان) و بی‌نشتِ IP", async () => {
    const h = await openPgRateStore({ store: { statementTimeoutMs: 300 } });
    try {
      const ip = "198.51.100.9";
      await h.store.swap(`rl1|x|${ip}`, null, 1, h.clock.now() + 10_000);
      const holder = await h.pool.connect();
      try {
        await holder.query("BEGIN");
        await holder.query(`SELECT 1 FROM "${h.schema}".rate_state FOR UPDATE`);
        const t = Date.now();
        const e = await h.store.swap(`rl1|x|${ip}`, 1, 2, h.clock.now() + 10_000).catch((x: unknown) => x);
        expect(Date.now() - t).toBeLessThan(5000);
        expect(e).toBeInstanceOf(RatePgFailure);
        expect(JSON.stringify((e as RatePgFailure).error)).not.toContain(ip);
        expect((e as RatePgFailure).error.code).toBe("DB_ERROR");
      } finally {
        await holder.query("ROLLBACK");
        holder.release();
      }
      expect(await h.store.read(`rl1|x|${ip}`)).toBe(1);
    } finally {
      await h.dispose();
    }
  });

  it("پایگاهِ قطع‌شده ⇒ DB_ERROR ثابت؛ و پس از وصل‌شدنِ دوباره کار می‌کند", async () => {
    const h = await openPgRateStore({ poolSize: 2 });
    try {
      await h.store.swap("k", null, 1, h.clock.now() + 1000);
      const other = await h.reopen();
      await other.close();
      const e = await other.store.read("k").catch((x: unknown) => x);
      expect(e).toBeInstanceOf(RatePgFailure);
      expect((e as RatePgFailure).error.code).toBe("DB_ERROR");
      expect(await h.store.read("k")).toBe(1);
    } finally {
      await h.dispose();
    }
  });
});

dbDescribe("rate-store-pg · ماندگاری و چند نمونه", () => {
  it("وضعیت از ری‌استارتِ فرایند (استخرِ تازه) جان به در می‌برد", async () => {
    const h = await openPgRateStore();
    try {
      const k = fresh();
      await h.store.swap(k, null, 123, h.clock.now() + 10_000);
      const again = await h.reopen();
      expect(await again.store.read(k)).toBe(123);
      expect(await again.store.swap(k, 123, 124, h.clock.now() + 10_000)).toBe(true);
      expect(await h.store.read(k)).toBe(124);
      await again.close();
    } finally {
      await h.dispose();
    }
  });

  it("دو نمونهٔ سرور رقابتِ هم‌زمان می‌کنند: دقیقاً یک برنده", async () => {
    const h = await openPgRateStore();
    try {
      const a = await h.reopen();
      const b = await h.reopen();
      const k = fresh();
      const res = await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? a : b).store.swap(k, null, i + 1, h.clock.now() + 10_000)));
      expect(res.filter((x) => x === true)).toHaveLength(1);
      await a.close();
      await b.close();
    } finally {
      await h.dispose();
    }
  });
});
