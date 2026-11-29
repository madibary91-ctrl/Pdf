import { describe, expect, it } from "vitest";
import { maskPhone, normalizePhone, toAsciiDigits } from "./phone";

const okVal = (raw: unknown): string => {
  const r = normalizePhone(raw);
  if (!r.ok) throw new Error(`expected ok for ${String(raw)}`);
  return r.value;
};

describe("identity · normalizePhone", () => {
  const E = "+989121234567";
  it.each([
    ["09121234567"], ["9121234567"], ["989121234567"], ["+989121234567"], ["00989121234567"],
    ["+98 912 123 4567"], ["0912-123-4567"], ["(0912) 123 4567"], ["۰۹۱۲۱۲۳۴۵۶۷"], ["٠٩١٢١٢٣٤٥٦٧"], ["+۹۸ ۹۱۲ ۱۲۳ ۴۵۶۷"],
    ["۰۹۱۲\u200c۱۲۳\u200c۴۵۶۷"], ["\u200f09121234567\u200e"], ["\u202a+989121234567\u202c"], ["  09121234567  "], ["0912\t123\n4567"],
    ["09۱2۱۲۳۴۵6۷"],
  ])("%s ⇒ E.164", (raw) => {
    expect(okVal(raw)).toBe(E);
  });

  it.each([
    [""], ["0"], ["0912123456"], ["091212345678"], ["912123456"], ["08121234567"], ["+988121234567"], ["+97121234567"], ["+19121234567"],
    ["02112345678"], ["+982112345678"], ["0912123456a"], ["abcdefghijk"], ["09121234567x"], ["0912.123.4567"], ["+98+9121234567"],
    ["0912 123 456 7 8"], ["۰۹۱۲۱۲۳۴۵۶"], ["+٩٨٩١٢١٢٣٤٥٦٧٨"], ["00 98 912 123 4567 0"], ["09121234567".repeat(5)], ["0".repeat(41)], ["٫۰۹۱۲۱۲۳۴۵۶۷"],
  ])("%j ⇒ INVALID_PHONE", (raw) => {
    const r = normalizePhone(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("INVALID_PHONE");
  });

  it.each([[null], [undefined], [9121234567], [{}], [[]], [true], [Symbol("x")], [() => "09121234567"], [{ toString: () => "09121234567" }], [["09121234567"]], [BigInt(10)]])(
    "ورودیِ غیررشته ⇒ INVALID_PHONE و نمی‌پرتابد (%#)",
    (raw) => {
      const r = normalizePhone(raw);
      expect(r.ok).toBe(false);
    },
  );

  it("پیامِ خطا ثابت است و ورودی را بازتاب نمی‌دهد", () => {
    const r = normalizePhone("SECRET-INPUT-123");
    expect(JSON.stringify(r)).not.toContain("SECRET");
    expect(Object.isFrozen((r as { error: object }).error)).toBe(true);
  });

  it("خروجی همیشه با ^\\+989\\d{9}$ می‌خواند و ایدمپوتنت است", () => {
    for (let i = 0; i < 300; i += 1) {
      const tail = String(100_000_000 + ((i * 7_919_393) % 899_999_999)).slice(0, 9);
      const forms = [`09${tail}`, `9${tail}`, `989${tail}`, `+989${tail}`, `00989${tail}`];
      for (const f of forms) {
        const v = okVal(f);
        expect(v).toMatch(/^\+989\d{9}$/);
        expect(okVal(v)).toBe(v);
      }
    }
  });

  it("toAsciiDigits فقط ارقام را عوض می‌کند", () => {
    expect(toAsciiDigits("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩abc-")).toBe("01234567890123456789abc-");
    expect(toAsciiDigits("")).toBe("");
  });

  it("maskPhone", () => {
    expect(maskPhone("+989121234567")).toBe("0912•••4567");
    for (const bad of ["", "09121234567", "+98912123456", "x", "+989121234567 "]) expect(maskPhone(bad)).toBe("•••");
    expect(maskPhone("+989121234567")).not.toContain("123");
  });
});
