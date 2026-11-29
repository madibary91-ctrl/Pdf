import { describe, expect, it } from "vitest";
import { cookieNameFor, MAX_COOKIE_HEADER, PLAIN_COOKIE_NAME, readSessionCookie, SECURE_COOKIE_NAME, serializeClearCookie, serializeSessionCookie, TOKEN_RE } from "./cookie";
import { HTTP_LIMITS } from "./config";
import { TOKEN, TOKEN_2 } from "./test-kit";

const N = SECURE_COOKIE_NAME;
const attrs = { secure: true, sameSite: "Lax" } as const;

describe("identity-http · کوکی: سریال‌سازی", () => {
  it("حالتِ امن: __Host- و Path=/ و HttpOnly و Secure و SameSite و بی‌Domain (متنِ دقیق)", () => {
    expect(serializeSessionCookie({ ...attrs, token: TOKEN, maxAgeSeconds: 3600 })).toBe(`__Host-sid=${TOKEN}; Max-Age=3600; Path=/; HttpOnly; Secure; SameSite=Lax`);
    const c = serializeSessionCookie({ ...attrs, token: TOKEN, maxAgeSeconds: 3600 }) as string;
    expect(c).not.toMatch(/Domain=/i);
    expect(c).not.toMatch(/SameSite=None/i);
  });

  it("حالتِ توسعهٔ محلی: نامِ ساده و بی‌Secure ولی همچنان HttpOnly", () => {
    const c = serializeSessionCookie({ secure: false, sameSite: "Strict", token: TOKEN, maxAgeSeconds: 60 }) as string;
    expect(c).toBe(`sid=${TOKEN}; Max-Age=60; Path=/; HttpOnly; SameSite=Strict`);
    expect(cookieNameFor(false)).toBe(PLAIN_COOKIE_NAME);
    expect(cookieNameFor(true)).toBe(SECURE_COOKIE_NAME);
  });

  it.each(["", "short", `${TOKEN}x`, TOKEN.slice(1), `${TOKEN.slice(1)};`, `${"A".repeat(42)}\n`, `${"A".repeat(42)}\r`, `${"A".repeat(42)} `, `${"A".repeat(41)}=;`, "é".repeat(43), "A".repeat(42) + "+", "A".repeat(42) + "/"])("توکنِ بدشکل %j ⇒ null (تزریقِ سرایند ناممکن)", (t) => {
    expect(serializeSessionCookie({ ...attrs, token: t, maxAgeSeconds: 60 })).toBeNull();
  });

  it("توکنِ غیررشته ⇒ null", () => {
    expect(serializeSessionCookie({ ...attrs, token: undefined as unknown as string, maxAgeSeconds: 60 })).toBeNull();
    expect(serializeSessionCookie({ ...attrs, token: 5 as unknown as string, maxAgeSeconds: 60 })).toBeNull();
  });

  it.each([0, -1, 1.5, Number.NaN, Infinity, HTTP_LIMITS.maxAgeMaxSeconds + 1, "60" as unknown as number])("Max-Age نامعتبر %j ⇒ null", (m) => {
    expect(serializeSessionCookie({ ...attrs, token: TOKEN, maxAgeSeconds: m })).toBeNull();
  });

  it("مرزهای Max-Age: ۱ و سقف قبول", () => {
    expect(serializeSessionCookie({ ...attrs, token: TOKEN, maxAgeSeconds: 1 })).toContain("Max-Age=1;");
    expect(serializeSessionCookie({ ...attrs, token: TOKEN, maxAgeSeconds: HTTP_LIMITS.maxAgeMaxSeconds })).not.toBeNull();
  });

  it("SameSite=None یا مقدارِ دیگر ⇒ null", () => {
    expect(serializeSessionCookie({ secure: true, sameSite: "None" as unknown as "Lax", token: TOKEN, maxAgeSeconds: 5 })).toBeNull();
  });

  it("کوکیِ پاک‌سازی: Max-Age=0 و Expires گذشته با همان نام/Path/ویژگی‌ها (وگرنه مرورگر پاک نمی‌کند)", () => {
    expect(serializeClearCookie(attrs)).toBe("__Host-sid=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; HttpOnly; Secure; SameSite=Lax");
    expect(serializeClearCookie({ secure: false, sameSite: "Strict" })).toBe("sid=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; HttpOnly; SameSite=Strict");
  });
});

describe("identity-http · کوکی: خواندن (شکست‌بسته)", () => {
  it.each([null, "", "other=1", "a=b; c=d", `${N}x=${TOKEN}`, `x${N}=${TOKEN}`, `__host-sid=${TOKEN}`, `sid=${TOKEN}`, "=", ";;;"])("غایب: %j", (h) => {
    expect(readSessionCookie(h, N)).toEqual({ state: "absent" });
  });

  it("یافتنِ توکن میانِ کوکی‌های دیگر با فاصله/تب‌های پیرامونی", () => {
    expect(readSessionCookie(`a=1; ${N}=${TOKEN}; b=2`, N)).toEqual({ state: "ok", token: TOKEN });
    expect(readSessionCookie(`a=1;\t${N}=${TOKEN}\t;b=2`, N)).toEqual({ state: "ok", token: TOKEN });
    expect(readSessionCookie(`${N}=${TOKEN};`, N)).toEqual({ state: "ok", token: TOKEN });
    expect(readSessionCookie(`a=${N}=${TOKEN}`, N)).toEqual({ state: "absent" });
  });

  it("دو کوکیِ هم‌نام (حتی هم‌مقدار) ⇒ duplicate، نه «اولی/آخری»", () => {
    expect(readSessionCookie(`${N}=${TOKEN}; ${N}=${TOKEN_2}`, N)).toEqual({ state: "invalid", reason: "duplicate" });
    expect(readSessionCookie(`${N}=${TOKEN}; x=1; ${N}=${TOKEN}`, N)).toEqual({ state: "invalid", reason: "duplicate" });
    expect(readSessionCookie(`${N}=bad; ${N}=${TOKEN}`, N)).toEqual({ state: "invalid", reason: "duplicate" });
  });

  it.each(["", "short", `"${TOKEN}"`, `${TOKEN}x`, "A".repeat(42) + "%", "A".repeat(42) + "=", "A b".padEnd(43, "A")])("مقدارِ بدشکل %j ⇒ malformed", (v) => {
    const r = readSessionCookie(`${N}=${v}`, N);
    expect(r).toEqual({ state: "invalid", reason: "malformed" });
  });

  it("سرایندِ بیش از سقف ⇒ too-long پیش از هر تجزیه", () => {
    expect(readSessionCookie(`${N}=${TOKEN}; x=${"y".repeat(MAX_COOKIE_HEADER)}`, N)).toEqual({ state: "invalid", reason: "too-long" });
    const justOk = `${N}=${TOKEN}; x=${"y".repeat(MAX_COOKIE_HEADER - (N.length + 1 + 43 + 4))}`;
    expect(justOk.length).toBe(MAX_COOKIE_HEADER);
    expect(readSessionCookie(justOk, N)).toEqual({ state: "ok", token: TOKEN });
  });

  it("نامِ دیگر برای حالتِ ناامن: فقط همان نام خوانده می‌شود", () => {
    expect(readSessionCookie(`sid=${TOKEN}`, "sid")).toEqual({ state: "ok", token: TOKEN });
    expect(readSessionCookie(`${N}=${TOKEN}`, "sid")).toEqual({ state: "absent" });
  });

  it("TOKEN_RE دقیقاً ۴۳ نویسهٔ base64url است", () => {
    expect(TOKEN_RE.test(TOKEN)).toBe(true);
    expect(TOKEN_RE.test("A".repeat(44))).toBe(false);
    expect(TOKEN_RE.test("A".repeat(42))).toBe(false);
    expect(TOKEN_RE.test(`${"A".repeat(42)}\n`)).toBe(false);
  });

  it("رفت‌وبرگشت: آنچه سریال می‌شود همان خوانده می‌شود", () => {
    const c = serializeSessionCookie({ ...attrs, token: TOKEN_2, maxAgeSeconds: 99 }) as string;
    expect(readSessionCookie(c.split(";")[0] as string, N)).toEqual({ state: "ok", token: TOKEN_2 });
  });
});
