import { describe, expect, it } from "vitest";
import { checkCanonicalOrigin, HTTP_LIMITS, resolveHttpConfig } from "./config";
import { CSRF_SECRET, ORIGIN } from "./test-kit";

const base = { csrfSecret: CSRF_SECRET, allowedOrigins: [ORIGIN] };

describe("identity-http · config", () => {
  it("پیش‌فرض‌ها: secure=true، sameSite=Lax و مقدارِ یخ‌زده", () => {
    const r = resolveHttpConfig(base);
    expect(r).toMatchObject({ ok: true, value: { secure: true, sameSite: "Lax", allowedOrigins: [ORIGIN] } });
    if (r.ok) {
      expect(Object.isFrozen(r.value)).toBe(true);
      expect(Object.isFrozen(r.value.allowedOrigins)).toBe(true);
    }
  });

  it.each([null, undefined, 1, "x", [], [base]])("ورودیِ غیرشیء %j رد می‌شود", (v) => {
    expect(resolveHttpConfig(v)).toMatchObject({ ok: false });
  });

  it("شیءِ غیرساده (نمونهٔ کلاس) رد می‌شود", () => {
    class C {
      csrfSecret = CSRF_SECRET;
      allowedOrigins = [ORIGIN];
    }
    expect(resolveHttpConfig(new C())).toMatchObject({ ok: false });
  });

  it("کلیدِ ناشناخته رد می‌شود (غلطِ املاییِ allowedOrigin بی‌صدا پذیرفته نمی‌شود) و خطا فقط نامِ کلید است", () => {
    const r = resolveHttpConfig({ ...base, allowedOrigin: ["https://evil.test"], secrt: "S3CR3T-VALUE" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.issues.join("\n")).toContain("allowedOrigin");
      expect(r.issues.join("\n")).not.toContain("S3CR3T-VALUE");
      expect(r.issues.join("\n")).not.toContain("evil.test");
    }
  });

  it("مرزهای دقیقِ csrfSecret: ۳۱ رد، ۳۲ و ۵۱۲ قبول، ۵۱۳ رد، غیررشته رد", () => {
    const run = (s: unknown) => resolveHttpConfig({ ...base, csrfSecret: s }).ok;
    expect(run("x".repeat(HTTP_LIMITS.secretMin - 1))).toBe(false);
    expect(run("x".repeat(HTTP_LIMITS.secretMin))).toBe(true);
    expect(run("x".repeat(HTTP_LIMITS.secretMax))).toBe(true);
    expect(run("x".repeat(HTTP_LIMITS.secretMax + 1))).toBe(false);
    expect(run(undefined)).toBe(false);
    expect(run(12345678901234567890123456789012)).toBe(false);
  });

  it("خطای مقدارِ راز هرگز در issues نمی‌آید", () => {
    const r = resolveHttpConfig({ ...base, csrfSecret: "short-secret-value" });
    expect(JSON.stringify(r)).not.toContain("short-secret-value");
  });

  it("allowedOrigins: تهی، غیرآرایه، بیش از سقف، تکراری و غیررشته رد", () => {
    expect(resolveHttpConfig({ csrfSecret: CSRF_SECRET, allowedOrigins: [] }).ok).toBe(false);
    expect(resolveHttpConfig({ csrfSecret: CSRF_SECRET, allowedOrigins: ORIGIN }).ok).toBe(false);
    expect(resolveHttpConfig({ csrfSecret: CSRF_SECRET }).ok).toBe(false);
    const many = Array.from({ length: HTTP_LIMITS.originsMax + 1 }, (_, i) => `https://h${i}.example.test`);
    expect(resolveHttpConfig({ csrfSecret: CSRF_SECRET, allowedOrigins: many }).ok).toBe(false);
    expect(resolveHttpConfig({ csrfSecret: CSRF_SECRET, allowedOrigins: many.slice(0, HTTP_LIMITS.originsMax) }).ok).toBe(true);
    expect(resolveHttpConfig({ csrfSecret: CSRF_SECRET, allowedOrigins: [ORIGIN, ORIGIN] }).ok).toBe(false);
    expect(resolveHttpConfig({ csrfSecret: CSRF_SECRET, allowedOrigins: [ORIGIN, 5] }).ok).toBe(false);
  });

  it.each([
    "*",
    "https://*.example.test",
    "https://app.example.test/",
    "https://app.example.test/path",
    "https://app.example.test?x=1",
    "https://user@app.example.test",
    "https://APP.example.test",
    "HTTPS://app.example.test",
    "https://app.example.test:443",
    "https://app.example.test:0",
    "https://app.example.test:01",
    "https://app.example.test:65536",
    "https://app.example.test:",
    "https://",
    "app.example.test",
    "ftp://app.example.test",
    "null",
    "",
    " https://app.example.test",
    "https://app.example.test ",
    "https://-bad.example.test",
    "https://a..b.test",
    "http://app.example.test",
  ])("مبدأِ غیرکانونی/ناامن %j رد می‌شود", (o) => {
    expect(checkCanonicalOrigin(o, true)).not.toBeNull();
    expect(resolveHttpConfig({ csrfSecret: CSRF_SECRET, allowedOrigins: [o] }).ok).toBe(false);
  });

  it.each(["https://app.example.test", "https://app.example.test:8443", "https://a.b.c.example.test", "https://xn--mgbh0fb.test"])("مبدأِ کانونیِ %j پذیرفته می‌شود", (o) => {
    expect(checkCanonicalOrigin(o, true)).toBeNull();
  });

  it("http فقط برای میزبانِ محلی و فقط با secure=false", () => {
    for (const o of ["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000", "http://localhost"]) {
      expect(checkCanonicalOrigin(o, false), o).toBeNull();
      expect(checkCanonicalOrigin(o, true), o).not.toBeNull();
    }
    expect(checkCanonicalOrigin("http://app.example.test", false)).not.toBeNull();
    expect(checkCanonicalOrigin("http://localhost:80", false)).not.toBeNull();
    expect(resolveHttpConfig({ csrfSecret: CSRF_SECRET, secure: false, allowedOrigins: ["http://localhost:3000", ORIGIN] }).ok).toBe(true);
  });

  it("secure و sameSite: مقدارِ نامعتبر رد؛ None هرگز", () => {
    expect(resolveHttpConfig({ ...base, secure: "yes" }).ok).toBe(false);
    expect(resolveHttpConfig({ ...base, secure: 1 }).ok).toBe(false);
    expect(resolveHttpConfig({ ...base, sameSite: "None" }).ok).toBe(false);
    expect(resolveHttpConfig({ ...base, sameSite: "lax" }).ok).toBe(false);
    expect(resolveHttpConfig({ ...base, sameSite: "Strict" })).toMatchObject({ ok: true, value: { sameSite: "Strict" } });
  });
});
