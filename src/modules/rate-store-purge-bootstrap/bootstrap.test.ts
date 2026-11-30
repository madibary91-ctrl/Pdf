import { describe, expect, it } from "vitest";
import { getRatePurge, RATE_PURGE_STORE_KEY, startRatePurgeBootstrap } from "./index";
import type { PurgeBootstrapOutcome, RatePurgeHandle } from "./index";
import { fakeDatabase, flush, GOOD_ENV, makeKit } from "./test-kit";

const started = (o: PurgeBootstrapOutcome): Extract<PurgeBootstrapOutcome, { status: "started" }> => {
  if (o.status !== "started") throw new Error(`expected started, got ${o.status}${o.status === "failed" ? ` ${o.code} ${o.issues.join("|")}` : ""}`);
  return o;
};
const failedOf = (o: PurgeBootstrapOutcome): Extract<PurgeBootstrapOutcome, { status: "failed" }> => {
  if (o.status !== "failed") throw new Error(`expected failed, got ${o.status}`);
  return o;
};
const slotOf = (store: Record<symbol, unknown>): unknown => store[RATE_PURGE_STORE_KEY];
const never = (): Promise<number> => new Promise(() => undefined);

describe("rate-store-purge-bootstrap · خاموش و شکست‌بسته", () => {
  it("پیش‌فرض خاموش: نه پایگاه، نه ذخیره، نه زمان‌سنج، نه ظرف؛ فقط یک رویداد", async () => {
    const k = makeKit({ env: {} });
    const out = await startRatePurgeBootstrap(k.config);
    expect(out).toEqual({ status: "disabled" });
    expect(k.database.opens()).toBe(0);
    expect(k.fake.options()).toBeNull();
    expect(k.timer.pending()).toBe(0);
    expect(Object.getOwnPropertySymbols(k.store)).toEqual([]);
    expect(k.rec.events).toEqual([{ type: "purge.disabled" }]);
  });

  it("خاموش ⇒ حتی ظرفِ نامعتبر و openDatabase ی نامعتبر لمس نمی‌شوند", async () => {
    const out = await startRatePurgeBootstrap({ env: {}, store: null, openDatabase: 5 } as never);
    expect(out).toEqual({ status: "disabled" });
  });

  it("env نامعتبر ⇒ INVALID_ENV، بی‌پایگاه و بی‌ظرف، با رویدادِ failed", async () => {
    const k = makeKit({ env: { RATE_PURGE_LOOP: "true" } });
    const out = failedOf(await startRatePurgeBootstrap(k.config));
    expect(out.code).toBe("INVALID_ENV");
    expect(k.database.opens()).toBe(0);
    expect(Object.getOwnPropertySymbols(k.store)).toEqual([]);
    expect(k.rec.events).toEqual([{ type: "purge.failed", code: "INVALID_ENV", issues: out.issues }]);
  });

  it("روشن ولی سه عددِ الزامی نیست ⇒ INVALID_ENV (بی‌پیش‌فرضِ حدسی)", async () => {
    const k = makeKit({ env: { RATE_PURGE_LOOP: "on" } });
    expect(failedOf(await startRatePurgeBootstrap(k.config)).issues).toHaveLength(3);
    expect(k.database.opens()).toBe(0);
  });

  it("رابطهٔ 3×statementTimeout ≤ attemptDeadline نقض ⇒ INVALID_CONFIG با نامِ متغیر؛ هیچ اتصالی نگرفته می‌شود", async () => {
    const k = makeKit({ env: { ...GOOD_ENV, RATE_PURGE_ATTEMPT_DEADLINE_MS: "5000" } });
    const out = failedOf(await startRatePurgeBootstrap(k.config));
    expect(out.code).toBe("INVALID_CONFIG");
    expect(out.issues.join("|")).toContain("relation:3*storeStatementTimeoutMs<=attemptDeadlineMs");
    expect(k.database.opens()).toBe(0);
    expect(Object.getOwnPropertySymbols(k.store)).toEqual([]);
  });

  it("عددِ خارج از بازهٔ حلقه ⇒ نامِ متغیرِ env (نه نامِ گزینه) گزارش می‌شود", async () => {
    const k = makeKit({ env: { ...GOOD_ENV, RATE_PURGE_BATCH_LIMIT: "9999999" } });
    const out = failedOf(await startRatePurgeBootstrap(k.config));
    expect(out.code).toBe("INVALID_CONFIG");
    expect(out.issues).toContain("RATE_PURGE_BATCH_LIMIT");
  });

  it("لرزش بی‌random ⇒ INVALID_CONFIG؛ با random ⇒ شروع می‌شود", async () => {
    const env = { ...GOOD_ENV, RATE_PURGE_JITTER_PERCENT: "20" };
    const k1 = makeKit({ env });
    expect(failedOf(await startRatePurgeBootstrap(k1.config)).issues).toContain("random");
    const k2 = makeKit({ env });
    started(await startRatePurgeBootstrap({ ...k2.config, random: () => 0.5 }));
  });

  it("ذخیرهٔ آزمایشی رد کند ⇒ INVALID_CONFIG فقط با کدِ بسته؛ متنِ خطا نمی‌آید و پایگاه باز نمی‌شود", async () => {
    const k = makeKit();
    const out = failedOf(
      await startRatePurgeBootstrap({ ...k.config, createStore: () => ({ ok: false, error: { code: "INVALID_INPUT", message: "LEAK-CANARY-msg" } }) }),
    );
    expect(out.code).toBe("INVALID_CONFIG");
    expect(out.issues.join("|")).toContain("rate-store:INVALID_INPUT");
    expect(JSON.stringify(k.rec.events)).not.toContain("LEAK-CANARY");
    expect(k.database.opens()).toBe(0);
  });

  it("timer نامعتبر ⇒ INVALID_CONFIG؛ openDatabase غیرتابع ⇒ INVALID_CONFIG", async () => {
    const k = makeKit();
    expect(failedOf(await startRatePurgeBootstrap({ ...k.config, timer: null } as never)).code).toBe("INVALID_CONFIG");
    expect(failedOf(await startRatePurgeBootstrap({ ...k.config, openDatabase: "x" } as never)).code).toBe("INVALID_CONFIG");
    expect(Object.getOwnPropertySymbols(k.store)).toEqual([]);
  });

  it("config غیرشیء / getterِ پرتاب‌کننده ⇒ شکستِ بسته، هرگز پرتاب", async () => {
    expect(failedOf(await startRatePurgeBootstrap(null as never)).code).toBe("INVALID_CONFIG");
    const evil = {
      get env(): never {
        throw new Error("boom");
      },
    };
    expect(failedOf(await startRatePurgeBootstrap(evil as never)).code).toBe("START_FAILED");
  });

  it("ظرفِ نامعتبر/قفل‌شده ⇒ STORE_INVALID و پایگاه باز نمی‌شود", async () => {
    const k = makeKit();
    expect(failedOf(await startRatePurgeBootstrap({ ...k.config, store: null })).code).toBe("STORE_INVALID");
    expect(failedOf(await startRatePurgeBootstrap({ ...k.config, store: Object.freeze({}) })).code).toBe("STORE_INVALID");
    expect(k.database.opens()).toBe(0);
  });

  it("مقدارِ بیگانه زیرِ کلید بازنویسی نمی‌شود", async () => {
    const foreign = { x: 1 };
    const k = makeKit({ store: { [RATE_PURGE_STORE_KEY]: foreign } });
    expect(failedOf(await startRatePurgeBootstrap(k.config)).code).toBe("STORE_INVALID");
    expect(slotOf(k.store)).toBe(foreign);
    expect(k.database.opens()).toBe(0);
    expect(getRatePurge(k.store)).toBeNull();
  });
});

describe("rate-store-purge-bootstrap · بوتِ موفق", () => {
  it("یک پایگاه، یک ذخیره با گزینه‌های درست، حلقه می‌دود و نخستین دسته بی‌درنگ می‌آید", async () => {
    const k = makeKit({ env: { ...GOOD_ENV, RATE_PURGE_SCHEMA: "rate_limit", RATE_PURGE_BATCH_LIMIT: "500" } });
    const out = started(await startRatePurgeBootstrap(k.config));
    expect(out.created).toBe(true);
    expect(k.database.opens()).toBe(1);
    expect(k.fake.options()).toMatchObject({ statementTimeoutMs: 2000, schema: "rate_limit" });
    await flush();
    expect(k.fake.calls()).toBe(1);
    expect(k.fake.limits()).toEqual([500]);
    const st = out.handle.status();
    expect(st.state).toBe("running");
    expect(st.loop).toMatchObject({ state: "running", batches: 1 });
    expect(getRatePurge(k.store)).toBe(out.handle);
    expect(k.timer.pending()).toBe(1); // دورِ بعد زمان‌بندی شد
    expect(k.rec.events).toEqual([{ type: "purge.started", created: true, signalsAttached: true }]);
    expect(Object.isFrozen(out)).toBe(true);
    expect(Object.isFrozen(out.handle)).toBe(true);
    await out.handle.stop();
  });

  it("دورِ بعد با گذشتِ intervalMs اجرا می‌شود (زمان‌سنجِ تزریقی)", async () => {
    const k = makeKit();
    const out = started(await startRatePurgeBootstrap(k.config));
    await flush();
    k.timer.advance(60_000);
    await flush();
    expect(k.fake.calls()).toBe(2);
    await out.handle.stop();
  });

  it("شکستِ ذخیره بلعیده نمی‌شود: وضعیتِ حلقه کدِ بسته دارد و متنِ خطا هیچ‌جا نیست", async () => {
    const k = makeKit({ purge: () => Promise.reject(Object.assign(new Error("LEAK-CANARY-sql"), { code: "42501" })) });
    const out = started(await startRatePurgeBootstrap(k.config));
    await flush();
    const loop = out.handle.status().loop;
    expect(loop).toMatchObject({ consecutiveFailures: 1, lastOutcome: "failed" });
    expect(loop?.lastFailure).toBe("PURGE_THREW");
    expect(JSON.stringify(out.handle.status())).not.toContain("LEAK-CANARY");
    expect(JSON.stringify(k.rec.events)).not.toContain("LEAK-CANARY");
    await out.handle.stop();
  });

  it("بوتِ دوباره ⇒ همان دستگیره، created:false، بی‌پایگاهِ تازه", async () => {
    const k = makeKit();
    const a = started(await startRatePurgeBootstrap(k.config));
    const b = started(await startRatePurgeBootstrap(k.config));
    expect(b.created).toBe(false);
    expect(b.handle).toBe(a.handle);
    expect(k.database.opens()).toBe(1);
    await flush();
    expect(k.fake.calls()).toBe(1);
    await a.handle.stop();
  });

  it("دو بوتِ هم‌زمان (پایگاهِ کُند): دقیقاً یک پایگاه و یک حلقه", async () => {
    let open!: () => void;
    const delay = new Promise<void>((r) => (open = r));
    const k = makeKit({ databaseOpts: { delay } });
    const p1 = startRatePurgeBootstrap(k.config);
    const p2 = startRatePurgeBootstrap(k.config);
    open();
    const [a, b] = [started(await p1), started(await p2)];
    expect(a.handle).toBe(b.handle);
    expect([a.created, b.created].sort()).toEqual([false, true]);
    expect(k.database.opens()).toBe(1);
    await flush();
    expect(k.fake.calls()).toBe(1);
    await a.handle.stop();
  });

  it("وضعیتِ در حالِ بوت از همان لحظه روی ظرف دیده می‌شود (state:starting، loop:null)", async () => {
    let open!: () => void;
    const delay = new Promise<void>((r) => (open = r));
    const k = makeKit({ databaseOpts: { delay } });
    const p = startRatePurgeBootstrap(k.config);
    const h = getRatePurge(k.store);
    expect(h?.status()).toEqual({ state: "starting", loop: null });
    open();
    started(await p);
    expect(h?.status().state).toBe("running");
    await h?.stop();
  });

  it("خروجیِ log پرتاب‌کننده یا وعدهٔ ردشده بوت را نمی‌شکند", async () => {
    const k = makeKit();
    const out1 = started(await startRatePurgeBootstrap({ ...k.config, log: () => { throw new Error("log down"); } }));
    await out1.handle.stop();
    const k2 = makeKit();
    const out2 = started(await startRatePurgeBootstrap({ ...k2.config, log: () => Promise.reject(new Error("log async down")) }));
    await out2.handle.stop();
    await flush();
  });
});

describe("rate-store-purge-bootstrap · شکستِ بوت پاک‌سازی می‌کند", () => {
  it("openDatabase بپرتابد ⇒ DATABASE_UNAVAILABLE؛ ظرف پاک می‌شود؛ متن/رشتهٔ اتصال بیرون نمی‌رود؛ بوتِ بعدی کار می‌کند", async () => {
    const k = makeKit({ databaseOpts: { rejectOpen: true } });
    const out = failedOf(await startRatePurgeBootstrap(k.config));
    expect(out.code).toBe("DATABASE_UNAVAILABLE");
    expect(JSON.stringify(out) + JSON.stringify(k.rec.events)).not.toContain("LEAK-CANARY");
    expect(slotOf(k.store)).toBeUndefined();
    expect(getRatePurge(k.store)).toBeNull();
    const db2 = fakeDatabase();
    const again = started(await startRatePurgeBootstrap({ ...k.config, openDatabase: db2.open }));
    expect(again.created).toBe(true);
    await again.handle.stop();
  });

  it("db تهی ⇒ DATABASE_UNAVAILABLE و اجارهٔ گرفته‌شده پس داده می‌شود (نه نشت)", async () => {
    const k = makeKit({ databaseOpts: { db: null } });
    expect(failedOf(await startRatePurgeBootstrap(k.config)).code).toBe("DATABASE_UNAVAILABLE");
    expect(k.database.releases()).toBe(1);
    expect(k.database.closes()).toBe(0);
    expect(slotOf(k.store)).toBeUndefined();
  });

  it("نتیجهٔ بی‌release ⇒ DATABASE_UNAVAILABLE", async () => {
    const k = makeKit();
    const out = failedOf(await startRatePurgeBootstrap({ ...k.config, openDatabase: () => ({ db: {} }) } as never));
    expect(out.code).toBe("DATABASE_UNAVAILABLE");
    expect(slotOf(k.store)).toBeUndefined();
  });

  it("ذخیرهٔ واقعی ساخته نشود (پس از آزمایشی) ⇒ اجاره پس داده می‌شود و ظرف پاک", async () => {
    const k = makeKit();
    let n = 0;
    const out = failedOf(
      await startRatePurgeBootstrap({
        ...k.config,
        createStore: (db, o) => (++n === 1 ? k.fake.createStore(db, o) : { ok: false, error: { code: "INVALID_INPUT", message: "m" } }),
      }),
    );
    expect(out.code).toBe("DATABASE_UNAVAILABLE");
    expect(k.database.releases()).toBe(1);
    expect(slotOf(k.store)).toBeUndefined();
  });

  it("timer.after بپرتابد ⇒ START_FAILED با دلیلِ بسته؛ اجاره پس داده؛ ظرف پاک؛ بی‌متنِ خطا", async () => {
    const k = makeKit({ timerOpts: { throwOnAfter: true } });
    const out = failedOf(await startRatePurgeBootstrap(k.config));
    expect(out.code).toBe("START_FAILED");
    expect(out.issues).toEqual(["SCHEDULE_FAILED"]);
    expect(k.database.releases()).toBe(1);
    expect(slotOf(k.store)).toBeUndefined();
    expect(JSON.stringify(k.rec.events)).not.toContain("secret-timer-failure");
    expect(k.signals.count("SIGTERM")).toBe(0);
  });
});

describe("rate-store-purge-bootstrap · خاموشیِ مرتب", () => {
  it("stop دستی: حلقه می‌ایستد، اجاره release (نه close) می‌شود، سیگنال‌ها برداشته و ظرف پاک می‌شود", async () => {
    const k = makeKit();
    const out = started(await startRatePurgeBootstrap(k.config));
    await flush();
    expect(k.signals.count("SIGTERM")).toBe(1);
    expect(k.signals.count("SIGINT")).toBe(1);
    const r = await out.handle.stop();
    expect(r).toEqual({ stopped: true, abandonedInFlight: false, released: true });
    expect(k.database.releases()).toBe(1);
    expect(k.database.closes()).toBe(0);
    expect(out.handle.status()).toMatchObject({ state: "stopped" });
    expect(k.signals.count("SIGTERM")).toBe(0);
    expect(k.signals.count("SIGINT")).toBe(0);
    expect(slotOf(k.store)).toBeUndefined();
    expect(k.timer.pending()).toBe(0);
    k.timer.advance(10 * 60_000);
    await flush();
    expect(k.fake.calls()).toBe(1); // پس از stop هیچ دسته‌ای نیامد
    expect(k.rec.events.at(-1)).toEqual({ type: "purge.stopped", trigger: "manual", abandonedInFlight: false, released: true });
  });

  it("stop idempotent و هم‌زمان‌ها یک وعده‌اند؛ release دقیقاً یک بار", async () => {
    const k = makeKit();
    const out = started(await startRatePurgeBootstrap(k.config));
    const [a, b] = await Promise.all([out.handle.stop(), out.handle.stop()]);
    const c = await out.handle.stop();
    expect(a).toEqual(b);
    expect(c).toEqual(a);
    expect(k.database.releases()).toBe(1);
    expect(k.rec.events.filter((e) => e.type === "purge.stopped")).toHaveLength(1);
  });

  it("دستهٔ بی‌پاسخ: stop تا attemptDeadlineMs صبر می‌کند و abandonedInFlight را گزارش می‌دهد؛ اجاره باز هم پس داده می‌شود", async () => {
    const k = makeKit({ purge: never });
    const out = started(await startRatePurgeBootstrap(k.config));
    await flush();
    const p = out.handle.stop();
    await flush();
    expect(out.handle.status().state).toBe("stopping");
    expect(k.database.releases()).toBe(0); // هنوز منتظرِ دسته
    k.timer.advance(10_000);
    const r = await p;
    expect(r).toEqual({ stopped: true, abandonedInFlight: true, released: true });
    expect(k.database.releases()).toBe(1);
  });

  it("release بپرتابد ⇒ stop باز هم تمام می‌شود (released:false) و ظرف پاک است؛ متنِ خطا نمی‌آید", async () => {
    const k = makeKit({ databaseOpts: { releaseThrows: true } });
    const out = started(await startRatePurgeBootstrap(k.config));
    const r = await out.handle.stop();
    expect(r).toEqual({ stopped: true, abandonedInFlight: false, released: false });
    expect(slotOf(k.store)).toBeUndefined();
    expect(JSON.stringify(k.rec.events)).not.toContain("LEAK-CANARY");
  });

  it("SIGTERM ⇒ خاموشیِ مرتب با trigger:signal (ماژول هرگز exit نمی‌زند)", async () => {
    const k = makeKit();
    const out = started(await startRatePurgeBootstrap(k.config));
    k.signals.emit("SIGTERM");
    await flush(20);
    expect(out.handle.status().state).toBe("stopped");
    expect(k.database.releases()).toBe(1);
    expect(k.rec.events.at(-1)).toMatchObject({ type: "purge.stopped", trigger: "signal" });
    k.signals.emit("SIGINT"); // شنونده برداشته شده
    await flush();
    expect(k.rec.events.filter((e) => e.type === "purge.stopped")).toHaveLength(1);
  });

  it("SIGINT هم همین‌طور؛ و دو سیگنالِ پیاپی فقط یک خاموشی", async () => {
    const k = makeKit();
    const out = started(await startRatePurgeBootstrap(k.config));
    k.signals.emit("SIGINT");
    k.signals.emit("SIGINT");
    await flush(20);
    expect(out.handle.status().state).toBe("stopped");
    expect(k.database.releases()).toBe(1);
  });

  it("منبعِ سیگنال نباشد/false باشد ⇒ بی‌شنونده ولی شروع می‌شود (signalsAttached:false)", async () => {
    const k = makeKit();
    const out = started(await startRatePurgeBootstrap({ ...k.config, signals: false }));
    expect(k.rec.events).toEqual([{ type: "purge.started", created: true, signalsAttached: false }]);
    await out.handle.stop();
  });

  it("نصبِ نیمه‌کارهٔ شنونده (دومی بپرتابد) ⇒ اولی برداشته می‌شود و نشتی نیست", async () => {
    const k = makeKit();
    const { fakeSignals } = await import("./test-kit");
    const sig = fakeSignals({ throwOnOn: true });
    const out = started(await startRatePurgeBootstrap({ ...k.config, signals: sig.source }));
    expect(sig.count("SIGTERM")).toBe(0);
    expect(sig.count("SIGINT")).toBe(0);
    expect(k.rec.events[0]).toEqual({ type: "purge.started", created: true, signalsAttached: false });
    await out.handle.stop();
  });

  it("stop در حینِ بوت: بوت با START_FAILED/stopped-during-start تمام می‌شود، هیچ دسته‌ای نمی‌آید، اجاره پس داده می‌شود", async () => {
    let open!: () => void;
    const delay = new Promise<void>((r) => (open = r));
    const k = makeKit({ databaseOpts: { delay } });
    const p = startRatePurgeBootstrap(k.config);
    const h = getRatePurge(k.store) as RatePurgeHandle;
    const stopP = h.stop();
    open();
    const out = failedOf(await p);
    expect(out).toMatchObject({ code: "START_FAILED", issues: ["stopped-during-start"] });
    expect(await stopP).toEqual({ stopped: true, abandonedInFlight: false, released: true });
    expect(k.fake.calls()).toBe(0);
    expect(k.database.releases()).toBe(1);
    expect(slotOf(k.store)).toBeUndefined();
    expect(h.status().state).toBe("stopped");
  });

  it("پس از stop می‌شود دوباره بوت کرد (دستگیرهٔ تازه)", async () => {
    const k = makeKit();
    const a = started(await startRatePurgeBootstrap(k.config));
    await a.handle.stop();
    const b = started(await startRatePurgeBootstrap(k.config));
    expect(b.created).toBe(true);
    expect(b.handle).not.toBe(a.handle);
    expect(k.database.opens()).toBe(2);
    await b.handle.stop();
  });

  it("stop قدیمی روی دستگیرهٔ جدید اثر ندارد (releaseSlot فقط دستگیرهٔ خودی را پاک می‌کند)", async () => {
    const k = makeKit();
    const a = started(await startRatePurgeBootstrap(k.config));
    await a.handle.stop();
    const b = started(await startRatePurgeBootstrap(k.config));
    await a.handle.stop();
    expect(getRatePurge(k.store)).toBe(b.handle);
    await b.handle.stop();
  });
});

describe("rate-store-purge-bootstrap · getRatePurge", () => {
  it.each([[null], [undefined], [5], ["x"], [{}], [{ [RATE_PURGE_STORE_KEY]: 5 }]])("%j ⇒ null", (s) => {
    expect(getRatePurge(s)).toBeNull();
  });

  it("ظرفِ با getterِ پرتاب‌کننده ⇒ null (بی‌پرتاب)", () => {
    const s = new Proxy(
      {},
      {
        get() {
          throw new Error("boom");
        },
      },
    );
    expect(getRatePurge(s)).toBeNull();
  });
});
