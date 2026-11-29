import { describe, expect, it } from "vitest";
import { toWebResponse, webError } from "./response";
import { okResponse } from "./test-kit";
import type { CoreResponse } from "./types";

const COOKIE_A = "__Host-sid=" + "A".repeat(43) + "; Max-Age=1209600; Path=/; HttpOnly; Secure; SameSite=Lax";
const COOKIE_EXPIRES = "a=b; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; HttpOnly";

const asRes = (o: unknown): CoreResponse => o as CoreResponse;

async function assertFallback(r: ReturnType<typeof toWebResponse>): Promise<void> {
  expect(r.ok).toBe(false);
  expect(r.response.status).toBe(500);
  expect(r.response.headers.getSetCookie()).toEqual([]);
  expect(await r.response.json()).toEqual({ ok: false, error: { code: "INTERNAL_ERROR", message: "خطای داخلی؛ بعداً دوباره تلاش کنید.", retryable: true } });
}

describe("toWebResponse · نگاشتِ CoreResponse به Response", () => {
  it("وضعیت، سرایند و بدنه را عیناً می‌برد", async () => {
    const r = toWebResponse(okResponse({ status: 429, headers: { "content-type": "application/json; charset=utf-8", "retry-after": "7" }, body: { ok: false, n: 1 } }));
    expect(r.ok).toBe(true);
    expect(r.response.status).toBe(429);
    expect(r.response.headers.get("retry-after")).toBe("7");
    expect(r.response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(await r.response.json()).toEqual({ ok: false, n: 1 });
  });

  it("هر Set-Cookie یک سرایندِ جدا است و ویرگولِ Expires نمی‌شکند", () => {
    const r = toWebResponse(okResponse({ setCookie: [COOKIE_A, COOKIE_EXPIRES] }));
    expect(r.ok).toBe(true);
    expect(r.response.headers.getSetCookie()).toEqual([COOKIE_A, COOKIE_EXPIRES]);
  });

  it("بدنه یونیکد/فارسی را سالم می‌برد", async () => {
    const r = toWebResponse(okResponse({ body: { message: "ورود لازم است." } }));
    expect(await r.response.json()).toEqual({ message: "ورود لازم است." });
  });

  it.each([0, 99, 100, 101, 199, 204, 205, 304, 600, 1000, -200, 200.5, Number.NaN, Infinity, "200", null, undefined, 2 ** 53])("وضعیتِ نامعتبر %j ⇒ ۵۰۰ ثابتِ بی‌کوکی", async (status) => {
    await assertFallback(toWebResponse(asRes({ ...okResponse({ setCookie: [COOKIE_A] }), status })));
  });

  it.each(["set-cookie", "Set-Cookie", "SET-COOKIE", "sEt-CoOkIe"])("سرایندِ عادیِ %s (دورزدنِ فهرستِ کوکی) ⇒ ۵۰۰", async (k) => {
    await assertFallback(toWebResponse(okResponse({ headers: { [k]: COOKIE_A } })));
  });

  it.each(["bad name", "x:y", "", "نام", "a\nb", "a(b)", "a/b"])("نامِ سرایندِ نامعتبر %j ⇒ ۵۰۰", async (k) => {
    await assertFallback(toWebResponse(okResponse({ headers: { [k]: "v" } })));
  });

  it.each(["a\nb", "a\r\nSet-Cookie: x=y", "a\u0000b", "a\u007fb"])("مقدارِ سرایندِ دارای نویسهٔ کنترلی %j ⇒ ۵۰۰", async (v) => {
    await assertFallback(toWebResponse(okResponse({ headers: { "x-test": v } })));
  });

  it("مقدارِ سرایندِ غیررشته ⇒ ۵۰۰", async () => {
    await assertFallback(toWebResponse(asRes({ ...okResponse(), headers: { "x-n": 5 } })));
  });

  it.each([["a=b\nSet-Cookie: x=y"], ["a=b\r"], ["a=b\u0000"], [""], [5], [null], ["x".repeat(4097)]])("کوکیِ نامعتبر %j ⇒ ۵۰۰ و حتی کوکیِ سالمِ همراه هم نمی‌رود", async (bad) => {
    await assertFallback(toWebResponse(asRes({ ...okResponse(), setCookie: [COOKIE_A, bad] })));
  });

  it("setCookie غیرآرایه یا headers تهی ⇒ ۵۰۰", async () => {
    await assertFallback(toWebResponse(asRes({ ...okResponse(), setCookie: COOKIE_A })));
    await assertFallback(toWebResponse(asRes({ ...okResponse(), headers: null })));
  });

  it("بدنهٔ ناسریال‌شدنی (BigInt، چرخه، undefined) ⇒ ۵۰۰", async () => {
    const cyclic: Record<string, unknown> = {};
    cyclic["self"] = cyclic;
    for (const body of [{ n: BigInt(1) }, cyclic, undefined]) await assertFallback(toWebResponse(asRes({ ...okResponse({ setCookie: [COOKIE_A] }), body })));
  });

  it("ورودیِ غیرشیء هرگز نمی‌پرتابد", async () => {
    for (const junk of [null, undefined, 1, "x", true]) await assertFallback(toWebResponse(asRes(junk)));
  });

  it("دسترسگرِ پرتاب‌کننده (Proxy) ⇒ ۵۰۰ بی‌پرتاب و بی‌نشتِ متنِ استثنا", async () => {
    const evil = new Proxy({}, { get() { throw new Error("SECRET-stack"); } });
    const r = toWebResponse(evil as CoreResponse);
    await assertFallback(r);
  });

  it("ورودی را تغییر نمی‌دهد", () => {
    const input = okResponse({ setCookie: [COOKIE_A] });
    const snapshot = JSON.stringify(input);
    toWebResponse(input);
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});

describe("webError · پاسخ‌های خطای بستهٔ خودِ آداپتور", () => {
  it.each([
    ["INTERNAL_ERROR", 500, true],
    ["INVALID_REQUEST", 400, false],
    ["PAYLOAD_TOO_LARGE", 413, false],
  ] as const)("%s ⇒ %i", async (kind, status, retryable) => {
    const r = webError(kind);
    expect(r.status).toBe(status);
    const b = (await r.json()) as { ok: boolean; error: { code: string; message: string; retryable: boolean } };
    expect(b.ok).toBe(false);
    expect(b.error.code).toBe(kind);
    expect(b.error.retryable).toBe(retryable);
    expect(b.error.message.length).toBeGreaterThan(5);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(r.headers.getSetCookie()).toEqual([]);
  });

  it("هر بار نمونهٔ تازه است (Response یک‌بارمصرف است)", async () => {
    const a = webError("INVALID_REQUEST");
    const b = webError("INVALID_REQUEST");
    expect(a).not.toBe(b);
    await a.text();
    expect(b.bodyUsed).toBe(false);
  });
});
