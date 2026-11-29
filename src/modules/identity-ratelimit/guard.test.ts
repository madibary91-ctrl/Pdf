import { describe, expect, it } from "vitest";
import { createClientIpResolver } from "./client-ip";
import { createRateLimitGuard, subjectsFromClientIp, UNAVAILABLE_RETRY_SEC } from "./guard";
import { createRateLimiter } from "./limiter";
import { createMemoryRateStore } from "./memory-store";
import type { CheckItem, Decision, RateEvent } from "./types";

const REQ = (init: RequestInit = {}, headers: Record<string, string> = {}) => new Request("https://app.example.test/api/auth/otp", { method: "POST", headers: { origin: "https://app.example.test", "content-type": "application/json", ...headers }, body: "{}", ...init });
const OK_HANDLER = () => {
  const seen: Request[] = [];
  return { seen, handler: async (r: Request) => (seen.push(r), new Response("passed", { status: 200 })) };
};
function build(decide: (items: readonly CheckItem[]) => Promise<Decision>, subjectsOf: (r: Request) => readonly CheckItem[] | null = () => [{ rule: "otp", subject: "s" }]) {
  const events: RateEvent[] = [];
  const g = createRateLimitGuard({ limiter: { checkAll: decide }, subjectsOf, onEvent: (e) => events.push(e) });
  if (!g.ok) throw new Error(g.issues.join("|"));
  return { wrap: g.value, events };
}
const allow = async (): Promise<Decision> => ({ allowed: true, remaining: 1 });

describe("createRateLimitGuard · پیکربندی", () => {
  const limiter = { checkAll: allow };
  it.each<[unknown]>([[null], [{}], [{ limiter }], [{ subjectsOf: () => null }], [{ limiter: {}, subjectsOf: () => null }], [{ limiter, subjectsOf: () => null, extra: 1 }], [{ limiter, subjectsOf: () => null, onEvent: 5 }]])("%j ⇒ رد", (cfg) => {
    expect(createRateLimitGuard(cfg as never).ok).toBe(false);
  });
});

describe("createRateLimitGuard · مجاز", () => {
  it("مجاز ⇒ دستگیره فراخوانی می‌شود و پاسخش بی‌تغییر برمی‌گردد", async () => {
    const { wrap } = build(allow);
    const { handler, seen } = OK_HANDLER();
    const req = REQ();
    const res = await wrap(handler)(req);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("passed");
    expect(seen).toEqual([req]);
  });
  it("موردهای سنجش از subjectsOf به limiter می‌رسد", async () => {
    let got: readonly CheckItem[] = [];
    const { wrap } = build(async (i) => ((got = i), { allowed: true, remaining: 0 }), () => [{ rule: "a", subject: "x" }, { rule: "b", subject: "y" }]);
    await wrap(OK_HANDLER().handler)(REQ());
    expect(got).toEqual([{ rule: "a", subject: "x" }, { rule: "b", subject: "y" }]);
  });
});

describe("createRateLimitGuard · ردّ (دستگیره و بدنه هرگز لمس نمی‌شود)", () => {
  it("limited ⇒ ۴۲۹ + Retry-After + بدنهٔ ثابت + بی‌کوکی + no-store", async () => {
    const { wrap, events } = build(async () => ({ allowed: false, reason: "limited", retryAfterSec: 42 }));
    const { handler, seen } = OK_HANDLER();
    const req = REQ();
    const res = await wrap(handler)(req);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(await res.json()).toEqual({ ok: false, error: { code: "RATE_LIMITED", message: "تعداد درخواست‌ها زیاد است؛ کمی بعد دوباره تلاش کنید.", retryable: true } });
    expect(seen).toEqual([]);
    expect(req.bodyUsed).toBe(false);
    expect(events).toEqual([]);
  });
  it("unavailable ⇒ ۵۰۳ ثابت با Retry-After پیش‌فرض", async () => {
    const { wrap } = build(async () => ({ allowed: false, reason: "unavailable" }));
    const { handler, seen } = OK_HANDLER();
    const res = await wrap(handler)(REQ());
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe(String(UNAVAILABLE_RETRY_SEC));
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("RATE_LIMIT_UNAVAILABLE");
    expect(seen).toEqual([]);
  });
  it.each([
    ["null", null], ["undefined", undefined], ["رشته", "ok"], ["allowed=truthy", { allowed: 1 }], ["allowed='true'", { allowed: "true" }],
    ["limited بی‌retry", { allowed: false, reason: "limited" }], ["retry=0", { allowed: false, reason: "limited", retryAfterSec: 0 }],
    ["retry=NaN", { allowed: false, reason: "limited", retryAfterSec: Number.NaN }], ["retry=رشته", { allowed: false, reason: "limited", retryAfterSec: "5" }],
    ["retry=اعشاری", { allowed: false, reason: "limited", retryAfterSec: 1.5 }], ["دلیلِ ناشناخته", { allowed: false, reason: "weird" }], ["شیءِ تهی", {}],
  ])("تصمیمِ ناشناخته/خراب (%s) ⇒ ۵۰۳ و دستگیره صدا زده نمی‌شود", async (_n, d) => {
    const { wrap } = build(async () => d as never);
    const { handler, seen } = OK_HANDLER();
    expect((await wrap(handler)(REQ())).status).toBe(503);
    expect(seen).toEqual([]);
  });
  it("limiter می‌پرتابد ⇒ ۵۰۳ + guard-failed و متنِ استثنا بیرون نمی‌رود", async () => {
    const { wrap, events } = build(async () => { throw new Error("secret-dsn"); });
    const res = await wrap(OK_HANDLER().handler)(REQ());
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("secret");
    expect(events).toEqual([{ type: "ratelimit.guard-failed" }]);
  });
  it.each([["null", () => null], ["پرتاب", () => { throw new Error("x"); }], ["غیرآرایه", () => "abc" as never]])("subjectsOf %s ⇒ ۵۰۳ + subject-unresolved و limiter صدا زده نمی‌شود", async (_n, fn) => {
    let called = false;
    const { wrap, events } = build(async () => ((called = true), { allowed: true, remaining: 1 }), fn as never);
    const { handler, seen } = OK_HANDLER();
    expect((await wrap(handler)(REQ())).status).toBe(503);
    expect(called).toBe(false);
    expect(seen).toEqual([]);
    expect(events).toEqual([{ type: "ratelimit.subject-unresolved" }]);
  });
  it("شنوندهٔ پرتابگر ردّ را نمی‌شکند", async () => {
    const g = createRateLimitGuard({ limiter: { checkAll: allow }, subjectsOf: () => null, onEvent: () => { throw new Error("l"); } });
    if (!g.ok) throw new Error("x");
    expect((await g.value(OK_HANDLER().handler)(REQ())).status).toBe(503);
  });
  it("خطای دستگیرهٔ پوشانده‌شده دست‌نخورده منتشر می‌شود (نگهبان آن را قورت نمی‌دهد)", async () => {
    const { wrap } = build(allow);
    await expect(wrap(async () => { throw new Error("handler"); })(REQ())).rejects.toThrow("handler");
  });
});

describe("subjectsFromClientIp", () => {
  const r = createClientIpResolver({ kind: "header", name: "x-real-ip" });
  if (!r.ok) throw new Error("x");
  it("IPِ نرمال برای هر قاعده", () => {
    const f = subjectsFromClientIp(r.value, ["otp", "otp-day"]);
    expect(f(REQ({}, { "x-real-ip": "203.0.113.9" }))).toEqual([{ rule: "otp", subject: "v4:203.0.113.9" }, { rule: "otp-day", subject: "v4:203.0.113.9" }]);
  });
  it("IPِ نامعلوم ⇒ null", () => {
    expect(subjectsFromClientIp(r.value, ["otp"])(REQ())).toBeNull();
  });
});

describe("نگهبان × محدودکنندهٔ واقعی × حافظه", () => {
  it("burst=2 برای هر IP؛ سومی ۴۲۹؛ IP دیگر آزاد؛ با گذشتِ زمان باز", async () => {
    let t = 1_700_000_000_000;
    const clock = { now: () => t };
    const store = createMemoryRateStore({ clock });
    if (!store.ok) throw new Error("x");
    const lim = createRateLimiter({ store: store.value, clock, rules: { otp: { burst: 2, refillMs: 60_000 } } });
    const ip = createClientIpResolver({ kind: "forwarded-for", trustedProxies: 1 });
    if (!lim.ok || !ip.ok) throw new Error("x");
    const g = createRateLimitGuard({ limiter: lim.value, subjectsOf: subjectsFromClientIp(ip.value, ["otp"]) });
    if (!g.ok) throw new Error("x");
    const { handler, seen } = OK_HANDLER();
    const guarded = g.value(handler);
    const from = (addr: string, spoof = "6.6.6.6") => REQ({}, { "x-forwarded-for": `${spoof}, ${addr}` });
    expect((await guarded(from("1.1.1.1"))).status).toBe(200);
    expect((await guarded(from("1.1.1.1", "7.7.7.7"))).status).toBe(200); // چپ‌ترین جعلی بی‌اثر است
    const limited = await guarded(from("1.1.1.1", "8.8.8.8"));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    expect((await guarded(from("2.2.2.2"))).status).toBe(200);
    expect(seen).toHaveLength(3);
    t += 60_000;
    expect((await guarded(from("1.1.1.1"))).status).toBe(200);
    expect((await guarded(new Request("https://app.example.test/x", { method: "POST" }))).status).toBe(503); // بی‌سرایند ⇒ ناشناخته ⇒ بسته
  });
});
