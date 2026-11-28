/**
 * شنوندهٔ کلاینتِ اجاره‌شدهٔ استخرِ اختصاصیِ میزبانِ سیاست (ADR-0085). درایورِ ساختگی؛ با PostgreSQL و فرایندِ واقعی:
 * `tooling/tool-policy-dedicated-pool-clients.pg.test.ts`. آزمون‌های ADR-0083 (`instrumentation-policy-db.test.ts`) دست‌نخورده‌اند.
 */
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  POLICY_DATABASE_URL_ENV,
  nodePostgresDriver,
  selectPolicyDatabaseOpener,
  type PolicyPoolDriver,
  type PolicyPoolEvent,
  type PolicyPoolLike,
} from "./instrumentation-policy-db";

const URL_OK = "postgresql://runtime_user:s3cr3t-pw@db.internal:5432/app?sslmode=require";
const ENV = { [POLICY_DATABASE_URL_ENV]: URL_OK };

/** استخرِ ساختگیِ واقعاً EventEmitter؛ `watchClients` همان قرارداد را دارد که درایورِ واقعی دارد. */
function rig(opts: { watch?: PolicyPoolDriver["watchClients"] | "none"; endFails?: boolean } = {}) {
  const events: PolicyPoolEvent[] = [];
  const emitter = new EventEmitter();
  const end = vi.fn(async (): Promise<unknown> => {
    if (opts.endFails) throw new Error("end failed host=db.internal password=s3cr3t-pw");
    return undefined;
  });
  const pool: PolicyPoolLike = { end, on: (e, l) => emitter.on(e, l) };
  const watchSpy = vi.fn();
  const watchClients: PolicyPoolDriver["watchClients"] =
    opts.watch === undefined
      ? (p, onError) => {
          watchSpy(p);
          emitter.on("connect", (client: EventEmitter) => client.on("error", onError));
        }
      : opts.watch === "none"
        ? undefined
        : opts.watch;
  const driver = async (): Promise<PolicyPoolDriver> => ({
    createPool: () => pool,
    wrap: (p) => ({ tag: "dedicated", pool: p }),
    ...(watchClients === undefined ? {} : { watchClients }),
  });
  const shared = vi.fn(async () => ({ db: { tag: "shared" }, close: async () => undefined, release: () => undefined }));
  const open = selectPolicyDatabaseOpener({ env: ENV, shared, log: (e) => void events.push(e), driver });
  const lease = (): EventEmitter => {
    const client = new EventEmitter();
    emitter.emit("connect", client);
    return client;
  };
  return { open, events, emitter, end, pool, watchSpy, lease, shared };
}

const errors = (events: PolicyPoolEvent[]) => events.filter((e) => e.type === "pool.error");

describe("استخرِ اختصاصی · خطای کلاینتِ اجاره‌شده (ADR-0085)", () => {
  it("watchClients دقیقاً یک‌بار و با خودِ استخر صدا زده می‌شود، پیش از بازگشتِ بازکننده", async () => {
    const r = rig();
    expect(r.watchSpy).not.toHaveBeenCalled();
    await r.open();
    expect(r.watchSpy).toHaveBeenCalledTimes(1);
    expect(r.watchSpy.mock.calls[0]?.[0]).toBe(r.pool);
  });

  it("خطای کلاینتِ اجاره‌شده ⇒ همان رویدادِ pool.error فقط با کد (بی‌message)", async () => {
    const r = rig();
    await r.open();
    const client = r.lease();
    expect(() => client.emit("error", Object.assign(new Error("terminating connection password=s3cr3t-pw host=db.internal"), { code: "57P01" }))).not.toThrow();
    expect(errors(r.events)).toEqual([{ type: "pool.error", code: "57P01" }]);
    expect(JSON.stringify(r.events)).not.toContain("s3cr3t");
    expect(JSON.stringify(r.events)).not.toContain("db.internal");
  });

  it("کنترلِ منفی: بدونِ شنوندهٔ کلاینت، emit('error') روی کلاینت می‌پرتابد (همان که فرایند را می‌اندازد)", () => {
    const bare = new EventEmitter();
    expect(() => bare.emit("error", new Error("x"))).toThrow("x");
  });

  it("همان شیءِ خطا که به شنوندهٔ استخر و کلاینت می‌رسد فقط یک‌بار لاگ می‌شود (دو ترتیب)", async () => {
    for (const poolFirst of [true, false]) {
      const r = rig();
      await r.open();
      const client = r.lease();
      const e = Object.assign(new Error("x"), { code: "57P01" });
      if (poolFirst) {
        r.emitter.emit("error", e);
        client.emit("error", e);
      } else {
        client.emit("error", e);
        r.emitter.emit("error", e);
      }
      expect(errors(r.events), String(poolFirst)).toEqual([{ type: "pool.error", code: "57P01" }]);
    }
  });

  it("دو خطای مجزا (حتی هم‌کد) جدا لاگ می‌شوند؛ خطای دومِ بی‌کد UNKNOWN است (رفتارِ واقعیِ pg)", async () => {
    const r = rig();
    await r.open();
    const client = r.lease();
    client.emit("error", Object.assign(new Error("a"), { code: "57P01" }));
    client.emit("error", new Error("Connection terminated unexpectedly"));
    client.emit("error", Object.assign(new Error("b"), { code: "57P01" }));
    expect(errors(r.events)).toEqual([
      { type: "pool.error", code: "57P01" },
      { type: "pool.error", code: "UNKNOWN" },
      { type: "pool.error", code: "57P01" },
    ]);
  });

  it("مقدارِ غیرشیء (null/رشته) حذفِ‌تکرار نمی‌شود و فرایند را نمی‌اندازد", async () => {
    const r = rig();
    await r.open();
    const client = r.lease();
    client.emit("error", null);
    client.emit("error", "boom s3cr3t-pw");
    client.emit("error", null);
    expect(errors(r.events)).toEqual([1, 2, 3].map(() => ({ type: "pool.error", code: "UNKNOWN" })));
    expect(JSON.stringify(r.events)).not.toContain("s3cr3t");
  });

  it("هر کلاینتِ تازه شنوندهٔ خودش را می‌گیرد؛ شنوندهٔ دائمی است (چند خطا روی یک کلاینت)", async () => {
    const r = rig();
    await r.open();
    const a = r.lease();
    const b = r.lease();
    expect(a.listenerCount("error")).toBe(1);
    expect(b.listenerCount("error")).toBe(1);
    a.emit("error", new Error("1"));
    a.emit("error", new Error("2"));
    b.emit("error", new Error("3"));
    expect(errors(r.events)).toHaveLength(3);
  });

  it("لاگِ پرتاب‌کننده/ردکننده شنوندهٔ کلاینت را به رویدادِ کنترل‌نشده تبدیل نمی‌کند", async () => {
    for (const log of [
      () => {
        throw new Error("log down");
      },
      () => Promise.reject(new Error("log down")),
    ]) {
      const emitter = new EventEmitter();
      const pool: PolicyPoolLike = { end: async () => undefined, on: (e, l) => emitter.on(e, l) };
      const open = selectPolicyDatabaseOpener({
        env: ENV,
        shared: vi.fn() as never,
        log,
        driver: async () => ({
          createPool: () => pool,
          wrap: () => ({}),
          watchClients: (_p, onError) => void emitter.on("connect", (c: EventEmitter) => c.on("error", onError)),
        }),
      });
      await open();
      const client = new EventEmitter();
      emitter.emit("connect", client);
      expect(() => client.emit("error", Object.assign(new Error("x"), { code: "57P01" }))).not.toThrow();
      await new Promise((res) => setTimeout(res, 0));
    }
  });

  it("درایورِ بدونِ watchClients (آزمونِ ADR-0083) همچنان کار می‌کند و فقط مسیرِ بی‌کار را دارد", async () => {
    const r = rig({ watch: "none" });
    const o = await r.open();
    expect(o.db).toMatchObject({ tag: "dedicated" });
    r.emitter.emit("error", Object.assign(new Error("x"), { code: "57P01" }));
    expect(errors(r.events)).toEqual([{ type: "pool.error", code: "57P01" }]);
  });

  it("شکست‌بسته: watchClients بپرتابد ⇒ بازکننده می‌پرتابد، استخر دقیقاً یک‌بار بسته می‌شود، db ساخته نمی‌شود", async () => {
    const wrap = vi.fn(() => ({}));
    const pool: PolicyPoolLike = { end: vi.fn(async () => undefined), on: () => undefined };
    const open = selectPolicyDatabaseOpener({
      env: ENV,
      shared: vi.fn() as never,
      log: () => undefined,
      driver: async () => ({
        createPool: () => pool,
        wrap,
        watchClients: () => {
          throw new Error("watch failed");
        },
      }),
    });
    await expect(open()).rejects.toThrow("watch failed");
    await new Promise((res) => setTimeout(res, 0));
    expect(pool.end).toHaveBeenCalledTimes(1);
    expect(wrap).not.toHaveBeenCalled();
  });

  it("شکست‌بسته: بستنِ استخرِ خراب هم رد‌شدنِ کنترل‌نشده نمی‌سازد و خطای اصلی حفظ می‌شود", async () => {
    const pool: PolicyPoolLike = {
      end: async () => {
        throw new Error("end failed");
      },
      on: () => undefined,
    };
    const open = selectPolicyDatabaseOpener({
      env: ENV,
      shared: vi.fn() as never,
      log: () => undefined,
      driver: async () => ({
        createPool: () => pool,
        wrap: () => ({}),
        watchClients: () => {
          throw new Error("watch failed");
        },
      }),
    });
    await expect(open()).rejects.toThrow("watch failed");
    await new Promise((res) => setTimeout(res, 0));
  });

  it("مسیرِ مشترک (متغیر نبود): درایور و watchClients اصلاً صدا زده نمی‌شوند", () => {
    const driver = vi.fn();
    const shared = vi.fn() as never;
    const open = selectPolicyDatabaseOpener({ env: {}, shared, log: () => undefined, driver });
    expect(open).toBe(shared);
    expect(driver).not.toHaveBeenCalled();
  });
});

describe("nodePostgresDriver.watchClients · درایورِ واقعی", () => {
  it("درایور watchClients دارد و با pg.Pool واقعی (بی‌اتصال) رویدادِ connect را می‌شنود", async () => {
    const driver = await nodePostgresDriver();
    expect(typeof driver.watchClients).toBe("function");
    const pool = driver.createPool({ connectionString: "postgresql://u:p@127.0.0.1:1/x", max: 1, connectionTimeoutMillis: 100, application_name: "t" });
    try {
      const onError = vi.fn();
      driver.watchClients?.(pool, onError);
      const emitter = pool as unknown as EventEmitter;
      expect(emitter.listenerCount("connect")).toBe(1);
      const client = new EventEmitter();
      emitter.emit("connect", client);
      expect(client.listenerCount("error")).toBe(1);
      const e = new Error("x");
      client.emit("error", e);
      expect(onError).toHaveBeenCalledExactlyOnceWith(e);
    } finally {
      await pool.end();
    }
  });

  it("کلاینتِ بی‌شنونده/غیرشیء در connect فرایند را نمی‌اندازد", async () => {
    const driver = await nodePostgresDriver();
    const pool = driver.createPool({ connectionString: "postgresql://u:p@127.0.0.1:1/x", max: 1, connectionTimeoutMillis: 100, application_name: "t" });
    try {
      driver.watchClients?.(pool, () => undefined);
      const emitter = pool as unknown as EventEmitter;
      for (const bad of [null, undefined, 42, "x", {}, { on: 1 }]) expect(() => emitter.emit("connect", bad)).not.toThrow();
    } finally {
      await pool.end();
    }
  });
});
