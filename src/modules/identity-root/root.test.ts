import { describe, expect, it, vi } from "vitest";
import { createIdentityRoot, createUnavailableSms, ROOT_LIMITS, UNAVAILABLE_BODY, unavailableResponse } from "./index";
import { fakeTimers, fakeWeb, json, makeRoot, req } from "./test-kit";

const CANARY = "LEAK-CANARY-xyz-9";

describe("identity-root · ساخت و اعتبارسنجیِ گزینه‌ها", () => {
  const base = () => {
    const kit = makeRoot();
    return kit;
  };
  it("گزینه‌های معتبر ⇒ ok و ریشهٔ فریزشده", () => {
    const { root } = base();
    expect(Object.isFrozen(root)).toBe(true);
    expect(Object.isFrozen(root.handlers)).toBe(true);
  });
  const good = {
    readEnv: () => ({}),
    resolveEnv: () => ({ ok: false as const, issues: [] }),
    openStore: () => 1,
    sms: createUnavailableSms(),
    crypto: {},
    clock: { now: () => 1 },
    factories: { identity: () => ({ ok: false as const }), http: () => ({ ok: false as const }), web: () => ({ ok: false as const }) },
  };
  const mk = (over: Record<string, unknown>) => createIdentityRoot({ ...good, ...over } as never);
  it("سازندهٔ سالم ok می‌دهد", () => expect(mk({}).ok).toBe(true));
  it.each([
    ["غیرشیء", null],
    ["رشته", "x"],
    ["آرایه", []],
    ["عدد", 3],
  ])("گزینهٔ %s رد", (_n, v) => {
    const r = createIdentityRoot(v as never);
    expect(r.ok).toBe(false);
  });
  it.each(["readEnv", "resolveEnv", "openStore", "sms", "crypto", "clock", "factories"])("نبودِ %s رد (بی‌پیش‌فرضِ ضمنی)", (k) => {
    const o: Record<string, unknown> = { ...good };
    delete o[k];
    const r = createIdentityRoot(o as never);
    expect(r.ok).toBe(false);
  });
  it.each(["readEnv", "resolveEnv", "openStore"])("%s غیرتابع رد", (k) => expect(mk({ [k]: 1 }).ok).toBe(false));
  it("sms بدونِ sendOtp رد", () => expect(mk({ sms: {} }).ok).toBe(false));
  it("clock بدونِ now رد", () => expect(mk({ clock: {} }).ok).toBe(false));
  it.each(["identity", "http", "web"])("factories.%s ناقص رد", (k) => expect(mk({ factories: { ...good.factories, [k]: undefined } }).ok).toBe(false));
  it("factories با کلیدِ اضافه رد", () => expect(mk({ factories: { ...good.factories, extra: () => 1 } }).ok).toBe(false));
  it("کلیدِ ناشناخته رد (غلطِ املایی بی‌صدا نادیده نمی‌شود)", () => {
    const r = mk({ failureTtlMS: 5000 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.join()).toContain("failureTtlMS");
  });
  it("کلیدِ ناشناختهٔ بلند در پیام بریده می‌شود", () => {
    const r = mk({ ["k".repeat(500)]: 1 });
    expect(r.ok === false && r.issues.join().length < 200).toBe(true);
  });
  it.each([
    ["failureTtlMs", ROOT_LIMITS.failureTtlMs.min - 1],
    ["failureTtlMs", ROOT_LIMITS.failureTtlMs.max + 1],
    ["failureTtlMs", 1500.5],
    ["failureTtlMs", "5000"],
    ["failureTtlMs", Number.NaN],
    ["buildTimeoutMs", ROOT_LIMITS.buildTimeoutMs.min - 1],
    ["buildTimeoutMs", ROOT_LIMITS.buildTimeoutMs.max + 1],
    ["buildTimeoutMs", Infinity],
    ["buildTimeoutMs", null],
  ])("%s=%s رد", (k, v) => expect(mk({ [k]: v }).ok).toBe(false));
  it.each([
    ["failureTtlMs", ROOT_LIMITS.failureTtlMs.min],
    ["failureTtlMs", ROOT_LIMITS.failureTtlMs.max],
    ["buildTimeoutMs", ROOT_LIMITS.buildTimeoutMs.min],
    ["buildTimeoutMs", ROOT_LIMITS.buildTimeoutMs.max],
  ])("مرزِ %s=%s پذیرفته", (k, v) => expect(mk({ [k]: v }).ok).toBe(true));
  it("onEvent/onDownstreamEvent غیرتابع رد", () => {
    expect(mk({ onEvent: 1 }).ok).toBe(false);
    expect(mk({ onDownstreamEvent: "x" }).ok).toBe(false);
  });
  it("timers ناقص رد", () => expect(mk({ timers: { set: () => 1 } }).ok).toBe(false));
  it("پیامِ خطا هرگز مقدارِ گزینه را بازتاب نمی‌دهد", () => {
    const r = mk({ failureTtlMs: CANARY, readEnv: CANARY });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(JSON.stringify(r.issues)).not.toContain(CANARY);
  });
});

describe("identity-root · ساختِ موفق", () => {
  it("ورودیِ هر سازنده همان است که باید: پیکربندیِ env، ذخیره، پیامک، رمزنگاری، ساعت، و خروجیِ مرحلهٔ قبل", async () => {
    const { root, seen, calls } = makeRoot();
    const r = await root.get();
    expect(r.ok).toBe(true);
    expect(seen.identityOpts).toMatchObject({ config: { secret: "S" }, store: { store: true }, crypto: { c: true } });
    expect(seen.httpOpts).toMatchObject({ config: { csrfSecret: "C" }, identity: { svc: true }, crypto: { c: true } });
    expect((seen.webOpts as { http: unknown }).http).toEqual({ core: true });
    expect(calls).toMatchObject({ readEnv: 1, resolveEnv: 1, openStore: 1, identity: 1, http: 1, web: 1 });
  });
  it("خروجی فقط {web, clientIp} است و فریزشده؛ رازها (identity/http) در آن نیست", async () => {
    const { root } = makeRoot();
    const r = await root.get();
    expect(r.ok && Object.keys(r.value).sort()).toEqual(["clientIp", "web"]);
    expect(Object.isFrozen(r)).toBe(true);
    expect(JSON.stringify(r)).not.toContain('"S"');
    expect(JSON.stringify(r)).not.toContain('"C"');
    expect(r.ok && r.value.clientIp).toEqual({ kind: "header", name: "x-real-ip" });
  });
  it("موفقیت ماندگار است: بارِ دوم هیچ سازنده‌ای دوباره صدا نمی‌خورد و همان شیء برمی‌گردد", async () => {
    const { root, calls } = makeRoot();
    const a = await root.get();
    const b = await root.get();
    expect(b).toBe(a);
    expect(calls.readEnv).toBe(1);
    expect(calls.openStore).toBe(1);
  });
  it("پس از موفقیت، گذشتنِ زمان و دستکاریِ env هیچ بازسازی‌ای نمی‌کند", async () => {
    const { root, calls, clockState } = makeRoot({ failureTtlMs: 1000 });
    await root.get();
    clockState.t += 10 ** 9;
    await root.get();
    expect(calls.readEnv).toBe(1);
  });
  it("چندین فراخوانیِ هم‌زمان یک ساخت را شریک‌اند (single-flight)", async () => {
    const { root, calls } = makeRoot();
    const rs = await Promise.all(Array.from({ length: 50 }, () => root.get()));
    expect(new Set(rs).size).toBe(1);
    expect(calls.openStore).toBe(1);
    expect(calls.identity).toBe(1);
  });
  it("وضعیت: idle ← building ← ready؛ status ساخت را آغاز نمی‌کند", async () => {
    const { root, calls } = makeRoot();
    expect(root.status()).toEqual({ state: "idle" });
    expect(root.status()).toEqual({ state: "idle" });
    expect(calls.readEnv).toBe(0);
    const p = root.get();
    expect(root.status().state).toBe("building");
    await p;
    expect(root.status()).toEqual({ state: "ready" });
  });
  it("رویدادِ root.built دقیقاً یک‌بار", async () => {
    const { root, events } = makeRoot();
    await Promise.all([root.get(), root.get()]);
    await root.get();
    expect(events).toEqual([{ type: "root.built" }]);
  });
  it("ساخت به‌صورت تنبل است: createIdentityRoot هیچ سازنده‌ای صدا نمی‌زند", () => {
    const { calls } = makeRoot();
    expect(Object.values(calls).every((n) => n === 0)).toBe(true);
  });
  it("رویدادهای پایین‌دست با نامِ منبع منتقل می‌شوند و پرتابِ شنونده بی‌اثر است", async () => {
    const got: [unknown, unknown][] = [];
    const { root, seen } = makeRoot({ onDownstreamEvent: (s, e) => { got.push([s, e]); throw new Error(CANARY); } });
    await root.get();
    (seen.identityOpts as { onEvent: (e: unknown) => void }).onEvent({ type: "a" });
    (seen.httpOpts as { onEvent: (e: unknown) => void }).onEvent({ type: "b" });
    (seen.webOpts as { onEvent: (e: unknown) => void }).onEvent({ type: "c" });
    expect(got).toEqual([["identity", { type: "a" }], ["http", { type: "b" }], ["web", { type: "c" }]]);
  });
  it("پرتابِ onEvent ریشه ساخت را نمی‌شکند", async () => {
    const { root } = makeRoot({ onEvent: () => { throw new Error(CANARY); } });
    expect((await root.get()).ok).toBe(true);
  });
});

describe("identity-root · شکست‌بسته در هر مرحله", () => {
  const okEnv = { ok: true, value: { identity: { secret: "S" }, http: { csrfSecret: "C" }, clientIp: { kind: "header", name: "h" } } };
  type Case = [string, Parameters<typeof makeRoot>[0], string];
  const cases: Case[] = [
    ["readEnv می‌پرتابد", { readEnv: () => { throw new Error(CANARY); } }, "env"],
    ["resolveEnv می‌پرتابد", { resolveEnv: () => { throw new Error(CANARY); } }, "env"],
    ["resolveEnv غیرشیء", { resolveEnv: () => "ok" }, "env"],
    ["resolveEnv null", { resolveEnv: () => null }, "env"],
    ["resolveEnv بدونِ ok", { resolveEnv: () => ({ value: {} }) }, "env"],
    ["resolveEnv ok=\"true\"", { resolveEnv: () => ({ ok: "true", value: okEnv.value }) }, "env"],
    ["resolveEnv ok بدونِ value", { resolveEnv: () => ({ ok: true }) }, "env"],
    ["resolveEnv value بدونِ clientIp", { resolveEnv: () => ({ ok: true, value: { identity: 1, http: 1 } }) }, "env"],
    ["resolveEnv value بدونِ http", { resolveEnv: () => ({ ok: true, value: { identity: 1, clientIp: 1 } }) }, "env"],
    ["resolveEnv value بدونِ identity", { resolveEnv: () => ({ ok: true, value: { http: 1, clientIp: 1 } }) }, "env"],
    ["resolveEnv value آرایه", { resolveEnv: () => ({ ok: true, value: [] }) }, "env"],
    ["resolveEnv رد", { resolveEnv: () => ({ ok: false, issues: ["AUTH_X: مقدار لازم است."] }) }, "env"],
    ["openStore می‌پرتابد", { openStore: () => { throw new Error(CANARY); } }, "store"],
    ["openStore رد می‌شود", { openStore: () => Promise.reject(new Error(CANARY)) }, "store"],
    ["openStore null", { openStore: () => null }, "store"],
    ["openStore undefined", { openStore: () => undefined }, "store"],
    ["identity می‌پرتابد", { identity: () => { throw new Error(CANARY); } }, "identity"],
    ["identity ok:false", { identity: () => ({ ok: false, error: { code: CANARY } }) }, "identity"],
    ["identity ok:true بدونِ value", { identity: () => ({ ok: true }) }, "identity"],
    ["identity null", { identity: () => null }, "identity"],
    ["identity value=null", { identity: () => ({ ok: true, value: null }) }, "identity"],
    ["http می‌پرتابد", { http: () => { throw new Error(CANARY); } }, "http"],
    ["http ok:false", { http: () => ({ ok: false, issues: [CANARY] }) }, "http"],
    ["http value=undefined", { http: () => ({ ok: true, value: undefined }) }, "http"],
    ["web می‌پرتابد", { web: () => { throw new Error(CANARY); } }, "web"],
    ["web ok:false", { web: () => ({ ok: false, issues: [CANARY] }) }, "web"],
    ["web ناقص (بدونِ authenticate)", { web: () => ({ ok: true, value: { ...fakeWeb(), authenticate: undefined } }) }, "web"],
    ["web ناقص (logout غیرتابع)", { web: () => ({ ok: true, value: { ...fakeWeb(), logout: "x" } }) }, "web"],
    ["web ok با value غیرشیء", { web: () => ({ ok: true, value: 5 }) }, "web"],
  ];
  it.each(cases)("%s ⇒ مرحلهٔ %s و بی‌نشت", async (_n, over, stage) => {
    const { root } = makeRoot(over);
    const r = await root.get();
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.stage).toBe(stage);
    expect(r.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(r)).not.toContain(CANARY);
    expect(Object.isFrozen(r)).toBe(true);
    expect(root.status()).toEqual({ state: "failed", stage });
  });
  it.each(cases.filter((c) => c[2] !== "env"))("%s ⇒ مرحله‌های بعدی هرگز صدا نمی‌خورند", async (_n, over, stage) => {
    const { root, calls } = makeRoot(over);
    await root.get();
    const order = ["identity", "http", "web"] as const;
    const idx = stage === "store" ? -1 : order.indexOf(stage as never);
    order.forEach((s, i) => { if (i > idx) expect(calls[s], s).toBe(0); });
  });
  it("پیش از env سالم، ذخیره هرگز باز نمی‌شود", async () => {
    const { root, calls } = makeRoot({ resolveEnv: () => ({ ok: false, issues: ["AUTH_X: ناسالم."] }) });
    await root.get();
    expect(calls.openStore).toBe(0);
  });
  it("issuesِ env: فقط «NAME: جمله» می‌ماند و بقیه دور ریخته می‌شود", async () => {
    const { root } = makeRoot({
      resolveEnv: () => ({
        ok: false,
        issues: ["AUTH_SESSION_SECRET: لازم است.", `AUTH_X: ${CANARY}\nsecond line`, "no colon here", 42, null, "AUTH_SESSION_SECRET: لازم است.", "x".repeat(400), ": بی‌نام", "bad name: x", `AUTH_Y: ${"z".repeat(161)}`],
      }),
    });
    const r = await root.get();
    expect(r.ok === false && r.issues).toEqual(["AUTH_SESSION_SECRET: لازم است."]);
  });
  it("issuesِ env: همه نامعتبر ⇒ جملهٔ ثابت", async () => {
    const { root } = makeRoot({ resolveEnv: () => ({ ok: false, issues: [CANARY, 1] }) });
    const r = await root.get();
    expect(r.ok === false && r.issues).toEqual(["پیکربندی ورود معتبر نیست."]);
  });
  it("issuesِ env: غیرآرایه ⇒ جملهٔ ثابت", async () => {
    const { root } = makeRoot({ resolveEnv: () => ({ ok: false, issues: CANARY }) });
    const r = await root.get();
    expect(r.ok === false && r.issues).toEqual(["پیکربندی ورود معتبر نیست."]);
  });
  it("issuesِ env: سقفِ ۲۰", async () => {
    const many = Array.from({ length: 60 }, (_, i) => `AUTH_V${i}: ناسالم.`);
    const { root } = makeRoot({ resolveEnv: () => ({ ok: false, issues: many }) });
    const r = await root.get();
    expect(r.ok === false && r.issues.length).toBe(ROOT_LIMITS.maxIssues);
  });
  it("issuesِ env فریز است", async () => {
    const { root } = makeRoot({ resolveEnv: () => ({ ok: false, issues: ["AUTH_X: ناسالم."] }) });
    const r = await root.get();
    expect(r.ok === false && Object.isFrozen(r.issues)).toBe(true);
  });
  it("برای شکستِ غیر-env پیامِ ثابتِ همان مرحله داده می‌شود", async () => {
    const { root } = makeRoot({ openStore: () => { throw new Error(CANARY); } });
    const r = await root.get();
    expect(r.ok === false && r.issues).toEqual(["ذخیرهٔ هویت باز نشد."]);
  });
  it("رویدادِ root.failed با مرحله (بی‌متن)", async () => {
    const { root, events } = makeRoot({ openStore: () => { throw new Error(CANARY); } });
    await root.get();
    expect(events).toEqual([{ type: "root.failed", stage: "store" }]);
    expect(JSON.stringify(events)).not.toContain(CANARY);
  });
  it("شکستِ هم‌زمان: همه یک شکست می‌بینند و یک ساخت انجام می‌شود", async () => {
    const { root, calls } = makeRoot({ openStore: () => { throw new Error("x"); } });
    const rs = await Promise.all(Array.from({ length: 20 }, () => root.get()));
    expect(rs.every((r) => !r.ok)).toBe(true);
    expect(calls.openStore).toBe(1);
  });
  it("هرگز نمی‌پرتابد: همهٔ پورت‌ها هم‌زمان می‌پرتابند", async () => {
    const boom = () => { throw new Error(CANARY); };
    const { root } = makeRoot({ readEnv: boom, now: boom });
    await expect(root.get()).resolves.toMatchObject({ ok: false });
  });
  it("پرتابِ غیرِ Error (رشته/شیء/null) نشت نمی‌کند", async () => {
    for (const v of [CANARY, { CANARY }, null, undefined, 7]) {
      const { root } = makeRoot({ openStore: () => { throw v; } });
      const r = await root.get();
      expect(JSON.stringify(r)).not.toContain("CANARY");
    }
  });
});

describe("identity-root · حفظِ شکست و بازتلاش", () => {
  it("شکست تا failureTtlMs حفظ می‌شود (هیچ ساختِ تازه‌ای نیست) و retryAfterSec کاهش می‌یابد", async () => {
    let fail = true;
    const { root, calls, clockState } = makeRoot({ failureTtlMs: 10_000, openStore: () => (fail ? null : { s: 1 }) });
    const a = await root.get();
    expect(a.ok === false && a.retryAfterSec).toBe(10);
    clockState.t += 4000;
    const b = await root.get();
    expect(b.ok === false && b.retryAfterSec).toBe(6);
    clockState.t += 5500;
    const c = await root.get();
    expect(c.ok === false && c.retryAfterSec).toBe(1);
    expect(calls.openStore).toBe(1);
    fail = false;
  });
  it("پس از انقضا بازتلاش می‌شود و موفقیت ماندگار می‌گردد", async () => {
    let fail = true;
    const { root, calls, clockState, events } = makeRoot({ failureTtlMs: 5000, openStore: () => (fail ? null : { s: 1 }) });
    expect((await root.get()).ok).toBe(false);
    fail = false;
    clockState.t += 5000;
    expect((await root.get()).ok).toBe(true);
    expect(calls.openStore).toBe(2);
    expect(events).toEqual([{ type: "root.failed", stage: "store" }, { type: "root.retry" }, { type: "root.built" }]);
    expect(root.status()).toEqual({ state: "ready" });
  });
  it("لحظهٔ دقیقِ انقضا: یک میلی‌ثانیه پیش از آن هنوز حفظ", async () => {
    const { root, calls, clockState } = makeRoot({ failureTtlMs: 5000, openStore: () => null });
    await root.get();
    clockState.t += 4999;
    await root.get();
    expect(calls.openStore).toBe(1);
    clockState.t += 1;
    await root.get();
    expect(calls.openStore).toBe(2);
  });
  it("ساعتِ برگشته به عقب ⇒ بازتلاش (شکستِ همیشگی ممکن نیست)", async () => {
    const { root, calls, clockState } = makeRoot({ openStore: () => null });
    await root.get();
    clockState.t -= 10 ** 7;
    await root.get();
    expect(calls.openStore).toBe(2);
  });
  it("ساعتِ ناسالم (NaN/پرتاب) ⇒ بازتلاش، نه نشت و نه پرتاب", async () => {
    for (const bad of [() => Number.NaN, () => { throw new Error(CANARY); }, () => Infinity]) {
      const { root, calls } = makeRoot({ now: bad as never, openStore: () => null });
      await root.get();
      const r = await root.get();
      expect(r.ok).toBe(false);
      expect(calls.openStore).toBe(2);
      expect(JSON.stringify(r)).not.toContain(CANARY);
    }
  });
  it("بازتلاشِ هم‌زمان پس از انقضا هم یک ساخت است", async () => {
    const { root, calls, clockState } = makeRoot({ openStore: () => null });
    await root.get();
    clockState.t += 10_000;
    await Promise.all(Array.from({ length: 10 }, () => root.get()));
    expect(calls.openStore).toBe(2);
  });
  it("شکستِ حفظ‌شده دوباره readEnv را نمی‌خواند", async () => {
    const { root, calls } = makeRoot({ openStore: () => null });
    await root.get();
    await root.get();
    expect(calls.readEnv).toBe(1);
  });
  it("هر بازتلاش env را از نو می‌خواند (اصلاحِ env با ریستارتِ دستی لازم نیست)", async () => {
    let bad = true;
    const { root, clockState, calls } = makeRoot({ resolveEnv: () => (bad ? { ok: false, issues: ["AUTH_X: ناسالم."] } : { ok: true, value: { identity: 1, http: 1, clientIp: 1 } }) });
    expect((await root.get()).ok).toBe(false);
    bad = false;
    clockState.t += 6000;
    expect((await root.get()).ok).toBe(true);
    expect(calls.readEnv).toBe(2);
  });
});

describe("identity-root · مهلتِ ساخت", () => {
  it("ذخیرهٔ آویزان ⇒ شکستِ timeout با پاک‌شدنِ تایمر؛ بعد از آن حفظِ شکست", async () => {
    const timers = fakeTimers();
    const { root, calls } = makeRoot({ timers, openStore: () => new Promise(() => undefined) });
    const p = root.get();
    await Promise.resolve();
    await Promise.resolve();
    expect(timers.pending()).toBe(1);
    timers.fire();
    const r = await p;
    expect(r.ok === false && r.stage).toBe("timeout");
    expect(timers.cleared()).toBe(1);
    expect(root.status()).toEqual({ state: "failed", stage: "timeout" });
    await root.get();
    expect(calls.openStore).toBe(1);
  });
  it("ساختِ دیرکرده که پس از مهلت موفق می‌شود وضعیت را نمی‌نویسد", async () => {
    const timers = fakeTimers();
    let release: (v: unknown) => void = () => undefined;
    const { root, calls } = makeRoot({ timers, openStore: () => new Promise((res) => { release = res; }) });
    const p = root.get();
    await Promise.resolve();
    await Promise.resolve();
    timers.fire();
    await p;
    release({ late: true });
    await new Promise((r) => setTimeout(r, 5));
    expect(root.status()).toEqual({ state: "failed", stage: "timeout" });
    expect(calls.identity).toBe(0);
  });
  it("ساختِ دیرکرده که پس از مهلت می‌شکند رد‌نشدهٔ بی‌شنونده نمی‌سازد", async () => {
    const unhandled: unknown[] = [];
    const h = (e: unknown) => unhandled.push(e);
    process.on("unhandledRejection", h);
    const timers = fakeTimers();
    let rej: (e: unknown) => void = () => undefined;
    const { root } = makeRoot({ timers, openStore: () => new Promise((_, r) => { rej = r; }) });
    const p = root.get();
    await Promise.resolve();
    await Promise.resolve();
    timers.fire();
    await p;
    rej(new Error(CANARY));
    await new Promise((r) => setTimeout(r, 10));
    process.off("unhandledRejection", h);
    expect(unhandled).toEqual([]);
  });
  it("موفقیتِ سریع تایمر را پاک می‌کند", async () => {
    const timers = fakeTimers();
    const { root } = makeRoot({ timers });
    await root.get();
    expect(timers.cleared()).toBe(1);
  });
  it("تایمرِ پیش‌فرض (واقعی) با مهلتِ کوتاه کار می‌کند", async () => {
    const r = createIdentityRoot({
      readEnv: () => ({}),
      resolveEnv: () => ({ ok: true as const, value: { identity: 1, http: 1, clientIp: 1 } }),
      openStore: () => new Promise<never>(() => undefined),
      sms: createUnavailableSms(),
      crypto: {},
      clock: { now: () => Date.now() },
      factories: { identity: () => ({ ok: false as const }), http: () => ({ ok: false as const }), web: () => ({ ok: false as const }) },
      buildTimeoutMs: ROOT_LIMITS.buildTimeoutMs.min,
    });
    if (!r.ok) throw new Error("x");
    const res = await r.value.get();
    expect(res.ok === false && res.stage).toBe("timeout");
  });
  it("پرتابِ clear تایمر نتیجه را نمی‌شکند", async () => {
    const t = { set: (f: () => void) => (void f, 1), clear: () => { throw new Error(CANARY); } };
    const { root } = makeRoot({ timers: t });
    expect((await root.get()).ok).toBe(true);
  });
});

describe("identity-root · دستگیره‌ها و authenticate", () => {
  it.each(["requestOtp", "verifyOtp", "session", "logout", "logoutEverywhere"] as const)("%s به همان تابعِ آداپتور می‌رسد", async (name) => {
    const { root } = makeRoot();
    const res = await root.handlers[name](req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ tag: "web", fn: name });
  });
  it("authenticate موفق", async () => {
    const { root } = makeRoot();
    expect(await root.authenticate(req("GET"))).toEqual({ ok: true, userId: "u1", principal: { tag: "web" } });
  });
  it("ناکامیِ ریشه ⇒ ۵۰۳ ثابت با Retry-After، بی‌کوکی، بی‌جزئیات، برای هر دستگیره", async () => {
    const { root } = makeRoot({ openStore: () => { throw new Error(CANARY); }, failureTtlMs: 7000 });
    for (const name of ["requestOtp", "verifyOtp", "session", "logout", "logoutEverywhere"] as const) {
      const res = await root.handlers[name](req());
      expect(res.status).toBe(503);
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(Number(res.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual(UNAVAILABLE_BODY);
      expect(text).not.toContain(CANARY);
      expect(text.replace("AUTH_UNAVAILABLE", "")).not.toMatch(/store|env|ذخیره|AUTH_/);
    }
  });
  it("پاسخِ ۵۰۳ برای شکستِ env هم نامِ متغیر را نمی‌گوید (فقط لاگِ بوت می‌بیند)", async () => {
    const { root } = makeRoot({ resolveEnv: () => ({ ok: false, issues: ["AUTH_SESSION_SECRET: لازم است."] }) });
    const res = await root.handlers.requestOtp(req());
    expect((await res.text()).replace("AUTH_UNAVAILABLE", "")).not.toContain("AUTH_");
  });
  it("authenticate در ناکامیِ ریشه ⇒ response ۵۰۳", async () => {
    const { root } = makeRoot({ openStore: () => null });
    const r = await root.authenticate(req("GET"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.response.status).toBe(503);
  });
  it("بدنهٔ درخواست در ناکامیِ ریشه خوانده نمی‌شود", async () => {
    const { root } = makeRoot({ openStore: () => null });
    const request = new Request("https://a.ir/x", { method: "POST", body: "{}" });
    await root.handlers.verifyOtp(request);
    expect(request.bodyUsed).toBe(false);
  });
  it("آداپتور بپرتابد ⇒ ۵۰۳ ثابتِ بی‌نشت (دستگیره هرگز نمی‌پرتابد)", async () => {
    const web = { ...fakeWeb(), requestOtp: async () => { throw new Error(CANARY); }, authenticate: async () => { throw new Error(CANARY); } };
    const { root } = makeRoot({ web: () => ({ ok: true, value: web }) });
    const res = await root.handlers.requestOtp(req());
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain(CANARY);
    const a = await root.authenticate(req("GET"));
    expect(a.ok).toBe(false);
  });
  it("پاسخِ آداپتور بی‌دست‌کاری برمی‌گردد (کوکی و سرایند حفظ)", async () => {
    const web = { ...fakeWeb(), verifyOtp: async () => new Response("x", { status: 200, headers: { "set-cookie": "__Host-sid=1; Path=/" } }) };
    const { root } = makeRoot({ web: () => ({ ok: true, value: web }) });
    const res = await root.handlers.verifyOtp(req());
    expect(res.headers.get("set-cookie")).toBe("__Host-sid=1; Path=/");
  });
  it("خطای آداپتور (۴۰۱ با پاک‌کردنِ کوکی) بی‌تغییر می‌گذرد", async () => {
    const web = { ...fakeWeb(), session: async () => json(401, { no: 1 }) };
    const { root } = makeRoot({ web: () => ({ ok: true, value: web }) });
    expect((await root.handlers.session(req("GET"))).status).toBe(401);
  });
  it("پس از بازیابی (بازتلاشِ موفق) دستگیره‌ها دوباره کار می‌کنند", async () => {
    let fail = true;
    const { root, clockState } = makeRoot({ openStore: () => (fail ? null : { s: 1 }) });
    expect((await root.handlers.session(req("GET"))).status).toBe(503);
    fail = false;
    expect((await root.handlers.session(req("GET"))).status).toBe(503); // هنوز در بازهٔ حفظ
    clockState.t += 6000;
    expect((await root.handlers.session(req("GET"))).status).toBe(200);
  });
  it("دستگیره‌ها در هم‌زمانی یک ساخت را شریک‌اند", async () => {
    const { root, calls } = makeRoot();
    await Promise.all([root.handlers.requestOtp(req()), root.handlers.verifyOtp(req()), root.authenticate(req("GET"))]);
    expect(calls.openStore).toBe(1);
  });
});

describe("identity-root · unavailableResponse و createUnavailableSms", () => {
  it.each([[0, "1"], [-5, "1"], [0.2, "1"], [1.2, "2"], [5, "5"], [299, "299"], [300, "300"], [301, "300"], [10 ** 9, "300"], [Number.NaN, "5"], [Infinity, "5"]])("Retry-After(%s)=%s", (v, want) => {
    expect(unavailableResponse(v).headers.get("retry-after")).toBe(want);
  });
  it("۵۰۳ و بدنهٔ ثابت", async () => {
    const r = unavailableResponse(3);
    expect(r.status).toBe(503);
    expect(r.headers.get("content-type")).toContain("application/json");
    expect(await r.json()).toEqual(UNAVAILABLE_BODY);
  });
  it("بدنهٔ ثابت فریز است", () => {
    expect(Object.isFrozen(UNAVAILABLE_BODY)).toBe(true);
    expect(Object.isFrozen(UNAVAILABLE_BODY.error)).toBe(true);
  });
  it("پیامکِ شکست‌بسته هرگز ok نمی‌دهد و ورودی را نگه نمی‌دارد", async () => {
    const s = createUnavailableSms();
    expect(await s.sendOtp({ phone: "09120000000", code: "123456", ttlSeconds: 120 })).toEqual({ ok: false });
    expect(Object.isFrozen(s)).toBe(true);
    expect(JSON.stringify(s)).toBe("{}");
  });
  it("هر بار نمونهٔ مستقل می‌دهد", () => expect(createUnavailableSms()).not.toBe(createUnavailableSms()));
  it("vi: سازندهٔ ریشه هیچ تایمری را در ساخت نمی‌گیرد", () => {
    const spy = vi.spyOn(globalThis, "setTimeout");
    makeRoot();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
