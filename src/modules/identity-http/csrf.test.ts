import { describe, expect, it, vi } from "vitest";
import { CSRF_HEADER, deriveCsrfToken, verifyCsrfToken } from "./csrf";
import { CSRF_SECRET, nodeCrypto, TOKEN, TOKEN_2 } from "./test-kit";

const derive = (t = TOKEN, s = CSRF_SECRET) => deriveCsrfToken(nodeCrypto, s, t) as string;

describe("identity-http · CSRF", () => {
  it("نامِ سرایند ثابت و کوچک‌حرف است", () => {
    expect(CSRF_HEADER).toBe("x-csrf-token");
  });

  it("۶۴ هگز، قطعی، و وابسته به توکنِ نشست و راز", () => {
    const a = derive();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(derive()).toBe(a);
    expect(derive(TOKEN_2)).not.toBe(a);
    expect(derive(TOKEN, "another-secret-0123456789abcdef-0123456789")).not.toBe(a);
  });

  it("توکنِ نشست خودش در نشانه نیست", () => {
    expect(derive()).not.toContain(TOKEN);
  });

  it("نشانهٔ درست تأیید می‌شود؛ نشانهٔ نشستِ دیگر/راز دیگر/تهی/بدشکل رد", () => {
    const good = derive();
    expect(verifyCsrfToken(nodeCrypto, CSRF_SECRET, TOKEN, good)).toBe(true);
    expect(verifyCsrfToken(nodeCrypto, CSRF_SECRET, TOKEN, derive(TOKEN_2))).toBe(false);
    expect(verifyCsrfToken(nodeCrypto, CSRF_SECRET, TOKEN, derive(TOKEN, "z".repeat(40)))).toBe(false);
    expect(verifyCsrfToken(nodeCrypto, CSRF_SECRET, TOKEN, null)).toBe(false);
    expect(verifyCsrfToken(nodeCrypto, CSRF_SECRET, TOKEN, "")).toBe(false);
    expect(verifyCsrfToken(nodeCrypto, CSRF_SECRET, TOKEN, good.toUpperCase())).toBe(false);
    expect(verifyCsrfToken(nodeCrypto, CSRF_SECRET, TOKEN, `${good} `)).toBe(false);
    expect(verifyCsrfToken(nodeCrypto, CSRF_SECRET, TOKEN, good.slice(1))).toBe(false);
    expect(verifyCsrfToken(nodeCrypto, CSRF_SECRET, TOKEN, `${good}00`)).toBe(false);
  });

  it("تکِ‌بیتِ تغییرکرده در هر جایگاه رد می‌شود", () => {
    const good = derive();
    for (let i = 0; i < good.length; i += 7) {
      const flipped = good.slice(0, i) + (good[i] === "0" ? "1" : "0") + good.slice(i + 1);
      expect(verifyCsrfToken(nodeCrypto, CSRF_SECRET, TOKEN, flipped), String(i)).toBe(false);
    }
  });

  it("مقایسه با equalHex انجام می‌شود (نه ===)", () => {
    const equalHex = vi.fn(() => true);
    const c = { ...nodeCrypto, equalHex };
    expect(verifyCsrfToken(c, CSRF_SECRET, TOKEN, derive())).toBe(true);
    expect(equalHex).toHaveBeenCalledTimes(1);
    // رمزنگاریِ خراب (همیشه false) ⇒ رد
    expect(verifyCsrfToken({ ...nodeCrypto, equalHex: () => false }, CSRF_SECRET, TOKEN, derive())).toBe(false);
  });

  it("پرتابِ رمزنگاری ⇒ null/false، نه استثنا", () => {
    const boom = { ...nodeCrypto, hmacSha256Hex: () => { throw new Error("S3CR3T-LEAK"); } };
    expect(deriveCsrfToken(boom, CSRF_SECRET, TOKEN)).toBeNull();
    expect(verifyCsrfToken(boom, CSRF_SECRET, TOKEN, derive())).toBe(false);
    const boomEq = { ...nodeCrypto, equalHex: () => { throw new Error("x"); } };
    expect(verifyCsrfToken(boomEq, CSRF_SECRET, TOKEN, derive())).toBe(false);
  });

  it("خروجیِ بدشکلِ HMAC (مثلاً کوتاه/غیرهگز) ⇒ null", () => {
    expect(deriveCsrfToken({ ...nodeCrypto, hmacSha256Hex: () => "abc" }, CSRF_SECRET, TOKEN)).toBeNull();
    expect(deriveCsrfToken({ ...nodeCrypto, hmacSha256Hex: () => 5 as unknown as string }, CSRF_SECRET, TOKEN)).toBeNull();
    expect(deriveCsrfToken({ ...nodeCrypto, hmacSha256Hex: () => "Z".repeat(64) }, CSRF_SECRET, TOKEN)).toBeNull();
  });
});
