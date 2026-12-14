import { describe, expect, it } from "vitest";
import { ENV_LIMITS } from "./names";
import { checkSecretShape, PLACEHOLDER_WORDS, secretsOverlap } from "./secret";
import { CSRF_SECRET, SESSION_SECRET, seededString } from "./test-kit";

const HEX = "0123456789abcdef";
const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

describe("identity-env · checkSecretShape", () => {
  it("رازهای تصادفی‌نما پذیرفته می‌شوند", () => {
    expect(checkSecretShape(SESSION_SECRET)).toBeNull();
    expect(checkSecretShape(CSRF_SECRET)).toBeNull();
  });

  it("۳۰۰۰ رازِ hex/base64ِ تصادفیِ قطعی با کمینه‌طول هرگز به‌اشتباه رد نمی‌شوند (نرخِ ردِ کاذب)", () => {
    for (let i = 1; i <= 1500; i++) {
      const h = seededString(i * 2654435761, ENV_LIMITS.secretMin, HEX);
      expect(checkSecretShape(h), h).toBeNull();
      const b = seededString(i * 40503 + 7, ENV_LIMITS.secretMin + (i % 40), B64URL);
      expect(checkSecretShape(b), b).toBeNull();
    }
  });

  it("مرزِ طول: ۳۱ رد، ۳۲ و ۵۱۲ پذیرفته، ۵۱۳ رد", () => {
    const mk = (n: number): string => seededString(99, n, B64URL);
    expect(checkSecretShape(mk(ENV_LIMITS.secretMin - 1))).toMatch(/نویسه باشد/);
    expect(checkSecretShape(mk(ENV_LIMITS.secretMin))).toBeNull();
    expect(checkSecretShape(mk(ENV_LIMITS.secretMax))).toBeNull();
    expect(checkSecretShape(mk(ENV_LIMITS.secretMax + 1))).toMatch(/نویسه باشد/);
    expect(checkSecretShape("")).toMatch(/نویسه باشد/);
  });

  it.each([
    ["فاصلهٔ انتها", `${SESSION_SECRET} `],
    ["خطِ جدیدِ انتها", `${SESSION_SECRET}\n`],
    ["CRLF", `${SESSION_SECRET}\r\n`],
    ["فاصلهٔ ابتدا", ` ${SESSION_SECRET}`],
    ["فاصلهٔ میانی", `${SESSION_SECRET.slice(0, 20)} ${SESSION_SECRET.slice(20)}`],
    ["تب", `${SESSION_SECRET.slice(0, 20)}\t${SESSION_SECRET.slice(20)}`],
    ["نویسهٔ فارسی", `${SESSION_SECRET.slice(0, 40)}ر`],
    ["NUL", `${SESSION_SECRET.slice(0, 40)}\u0000`],
    ["DEL", `${SESSION_SECRET.slice(0, 40)}\u007f`],
    ["فاصلهٔ بدونِ‌شکست یونیکد", `${SESSION_SECRET.slice(0, 40)}\u00a0`],
    ["اموجی", `${SESSION_SECRET.slice(0, 40)}😀`],
  ])("نویسهٔ غیرمجاز: %s", (_n, v) => {
    expect(checkSecretShape(v)).toMatch(/ASCII/);
  });

  it("تنوعِ کم: ۷ نویسهٔ متمایز رد، ۸ نویسهٔ متمایز (نه الگودار) پذیرفته", () => {
    const low = seededString(5, 64, "abcdefg"); // ۷ نماد
    expect(new Set(low).size).toBeLessThanOrEqual(7);
    expect(checkSecretShape(low)).toMatch(/تنوع/);
    const ok = seededString(5, 64, "abcdefgh");
    expect(new Set(ok).size).toBe(8);
    expect(checkSecretShape(ok)).toBeNull();
  });

  it.each([
    ["یک نویسه", "a".repeat(40)],
    ["دو نویسه", "ab".repeat(20)],
    ["الگوی ۸تایی", "q7Xz9Lm2".repeat(6)],
    ["الگوی ۱۶تایی", "q7Xz9Lm2Pw4Kd8Vn".repeat(3)],
    ["الگوی ۱۶تایی با دمِ ناقص", `${"q7Xz9Lm2Pw4Kd8Vn".repeat(2)}q7Xz9`],
  ])("تکرارِ الگوی کوتاه: %s", (_n, v) => {
    expect(checkSecretShape(v)).toMatch(/تکرار|تنوع/);
  });

  it("الگوی تکرارشوندهٔ بلندتر از ۱۶ نویسه (تصادفیِ مستقل در هر بلوک) به‌خاطرِ این سنجش رد نمی‌شود (مرزِ شناخته‌شده)", () => {
    const block = seededString(11, 17, B64URL);
    expect(checkSecretShape(block.repeat(3))).toBeNull();
  });

  it("دنباله‌ای (≥ ۷۵٪ گامِ ±۱)", () => {
    expect(checkSecretShape("abcdefghijklmnopqrstuvwxyz012345")).toMatch(/دنباله/);
    expect(checkSecretShape("ZYXWVUTSRQPONMLKJIHGFEDCBA987654")).toMatch(/دنباله/);
    expect(checkSecretShape("0123456789:;<=>?@ABCDEFGHIJKLMNOP")).toMatch(/دنباله/);
  });

  it("مرزِ دقیقِ دنباله‌ای: ۲۴ گام از ۳۲ جفت (دقیقاً ۷۵٪) رد؛ ۲۳ گام پذیرفته", () => {
    const at = ["ABCD", "KLMN", "cdef", "pqrs", "2345", "QRST", "fghi", "wxyz", "M"].join(""); // ۳۳ نویسه، ۲۴ گام
    expect(at).toHaveLength(33);
    expect(checkSecretShape(at)).toMatch(/دنباله/);
    const below = ["ABCD", "KLMN", "cdef", "pqrs", "2345", "QRST", "fghi", "wxy", "M", "7"].join(""); // ۳۳ نویسه، ۲۳ گام
    expect(below).toHaveLength(33);
    expect(checkSecretShape(below)).toBeNull();
  });

  it.each(PLACEHOLDER_WORDS.map((w) => [w]))("واژهٔ جانگهدار «%s» (هر حروف) در میانهٔ رازِ تصادفی رد می‌شود", (w) => {
    const body = seededString(21, 24, B64URL);
    expect(checkSecretShape(`${body}${w}${body.slice(0, 6)}`)).toMatch(/جانگهدار/);
    expect(checkSecretShape(`${body}${w.toUpperCase()}${body.slice(0, 6)}`)).toMatch(/جانگهدار/);
  });

  it("واژه‌های جانگهدار همه ≥ ۶ نویسه‌اند (ردِ کاذبِ رازِ تصادفی)", () => {
    for (const w of PLACEHOLDER_WORDS) expect(w.length, w).toBeGreaterThanOrEqual(6);
  });

  it("پیامِ ردّ هرگز بخشی از مقدار را بازتاب نمی‌دهد", () => {
    const canary = "LEAKCANARYvalue9X7qQ2";
    for (const v of [`${canary}\n`, `${canary} ${canary}`, "a".repeat(40), `${canary}secret${canary}`, canary]) {
      const why = checkSecretShape(v);
      expect(why).not.toBeNull();
      expect(why).not.toContain(canary);
      expect(why).not.toContain("aaaa");
    }
  });
});

describe("identity-env · secretsOverlap", () => {
  it("برابر یا شاملِ یکدیگر ⇒ true؛ جدا ⇒ false", () => {
    expect(secretsOverlap(SESSION_SECRET, SESSION_SECRET)).toBe(true);
    expect(secretsOverlap(SESSION_SECRET, `x${SESSION_SECRET}y`)).toBe(true);
    expect(secretsOverlap(`x${SESSION_SECRET}y`, SESSION_SECRET)).toBe(true);
    expect(secretsOverlap(SESSION_SECRET, CSRF_SECRET)).toBe(false);
  });
});
