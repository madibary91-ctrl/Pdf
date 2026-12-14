import { describe, expect, it } from "vitest";
import { checkOrigin } from "./origin";

describe("identity-env · checkOrigin", () => {
  it.each([
    "https://app.example.ir",
    "https://a.b.c.example.ir",
    "https://app.example.ir:8443",
    "https://xn--mgbaam7a8h.example",
    "https://localhost",
    "https://a",
    "https://a-b.c1.io",
  ])("https کانونی پذیرفته: %s", (o) => {
    for (const secure of [true, false]) for (const strict of [true, false]) expect(checkOrigin(o, secure, strict)).toBeNull();
  });

  it.each([
    "http://localhost:3000",
    "http://127.0.0.1:8080",
    "http://[::1]:3000",
    "http://localhost",
  ])("http محلی فقط با secure=false و غیرسخت: %s", (o) => {
    expect(checkOrigin(o, false, false)).toBeNull();
    expect(checkOrigin(o, true, false)).toMatch(/http فقط/);
    expect(checkOrigin(o, false, true)).toMatch(/فقط مبدأِ https/);
    expect(checkOrigin(o, true, true)).toMatch(/فقط مبدأِ https/);
  });

  it("http برای میزبانِ غیرمحلی هرگز (حتی غیرسخت و secure=false)", () => {
    expect(checkOrigin("http://app.example.ir", false, false)).toMatch(/http فقط/);
    expect(checkOrigin("http://127.0.0.2", false, false)).toMatch(/http فقط/);
  });

  it.each([
    ["اسلشِ پایانی", "https://app.example.ir/"],
    ["مسیر", "https://app.example.ir/app"],
    ["query", "https://app.example.ir?x=1"],
    ["fragment", "https://app.example.ir#x"],
    ["userinfo", "https://user@app.example.ir"],
    ["userinfo با رمز", "https://u:p@app.example.ir"],
    ["wildcard", "https://*.example.ir"],
    ["حروفِ بزرگ در میزبان", "https://App.Example.ir"],
    ["scheme بزرگ", "HTTPS://app.example.ir"],
    ["scheme دیگر", "ftp://app.example.ir"],
    ["بدونِ scheme", "app.example.ir"],
    ["فاصله", "https://app .example.ir"],
    ["فاصلهٔ ابتدا", " https://app.example.ir"],
    ["خالی", ""],
    ["فقط scheme", "https://"],
    ["نقطهٔ ابتدایی", "https://.example.ir"],
    ["نقطهٔ انتهایی", "https://example.ir."],
    ["خط‌تیرهٔ ابتدایی", "https://-a.example.ir"],
    ["زیرخط", "https://a_b.example.ir"],
    ["نویسهٔ یونیکد", "https://اپ.example.ir"],
    ["IPv6 غیر loopback", "https://[2001:db8::1]"],
    ["درگاهِ ۰", "https://app.example.ir:0"],
    ["درگاهِ صفرِ پیشرو", "https://app.example.ir:08443"],
    ["درگاهِ ۶۵۵۳۶", "https://app.example.ir:65536"],
    ["درگاهِ ۶ رقمی", "https://app.example.ir:123456"],
    ["درگاهِ غیرعددی", "https://app.example.ir:abc"],
    ["درگاهِ تهی", "https://app.example.ir:"],
    ["درگاهِ پیش‌فرضِ ۴۴۳", "https://app.example.ir:443"],
    ["null", "null"],
  ])("ردّ: %s", (_n, o) => {
    expect(checkOrigin(o, true, true)).not.toBeNull();
    expect(checkOrigin(o, false, false)).not.toBeNull();
  });

  it("درگاهِ پیش‌فرضِ http (۸۰) رد می‌شود و ۶۵۵۳۵ مجاز است", () => {
    expect(checkOrigin("http://localhost:80", false, false)).toMatch(/پیش‌فرض/);
    expect(checkOrigin("https://app.example.ir:65535", true, true)).toBeNull();
    expect(checkOrigin("https://app.example.ir:1", true, true)).toBeNull();
  });

  it("میزبانِ بلندتر از ۲۵۳ نویسه یا برچسبِ بلندتر از ۶۳ رد می‌شود", () => {
    expect(checkOrigin(`https://${"a".repeat(64)}.ir`, true, true)).not.toBeNull();
    expect(checkOrigin(`https://${"a".repeat(63)}.ir`, true, true)).toBeNull();
    expect(checkOrigin(`https://${Array(60).fill("abcd").join(".")}`, true, true)).not.toBeNull();
  });

  it("پیامِ ردّ مقدار را بازتاب نمی‌دهد", () => {
    const why = checkOrigin("https://LEAKCANARY.example.ir/path", true, true);
    expect(why).not.toBeNull();
    expect(why).not.toContain("LEAKCANARY");
  });
});
