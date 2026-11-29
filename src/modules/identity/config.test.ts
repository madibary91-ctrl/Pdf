import { describe, expect, it } from "vitest";
import { IDENTITY_LIMITS, resolveIdentityConfig, SECRET_LIMITS } from "./config";
import { TEST_SECRET } from "./test-kit";

const base = { secret: TEST_SECRET };
const resolve = (o: unknown) => resolveIdentityConfig(o);

describe("identity · config", () => {
  it("پیش‌فرض‌ها اعمال و شیء یخ‌زده است", () => {
    const r = resolve(base);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toMatchObject({ otpLength: 6, otpTtlMs: 120_000, maxAttempts: 5, resendCooldownMs: 60_000, maxIssuesPerWindow: 5 });
    expect(Object.isFrozen(r.value)).toBe(true);
    for (const [k, s] of Object.entries(IDENTITY_LIMITS)) expect((r.value as unknown as Record<string, number>)[k]).toBe(s.def);
  });

  it("secret بی‌پیش‌فرض است و مرزهای طول دقیق‌اند", () => {
    expect(resolve({}).ok).toBe(false);
    expect(resolve({ secret: "x".repeat(SECRET_LIMITS.minLength - 1) }).ok).toBe(false);
    expect(resolve({ secret: "x".repeat(SECRET_LIMITS.minLength) }).ok).toBe(true);
    expect(resolve({ secret: "x".repeat(SECRET_LIMITS.maxLength) }).ok).toBe(true);
    expect(resolve({ secret: "x".repeat(SECRET_LIMITS.maxLength + 1) }).ok).toBe(false);
    for (const v of [null, 5, {}, ["x".repeat(40)], undefined]) expect(resolve({ secret: v }).ok).toBe(false);
  });

  it("خطا هرگز مقدارِ secret را بازتاب نمی‌دهد", () => {
    const r = resolve({ secret: "short-secret-VALUE", otpLength: 99 });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("short-secret-VALUE");
  });

  // کلیدهایی که با کلیدِ دیگر رابطه دارند فقط به‌اندازهٔ لازم همراه می‌شوند تا مرزِ خودِ کلید سنجیده شود.
  const COMPANIONS: Record<string, Record<string, number>> = {
    sessionIdleTtlMs: { sessionAbsoluteTtlMs: IDENTITY_LIMITS.sessionAbsoluteTtlMs.max },
    sessionAbsoluteTtlMs: { sessionIdleTtlMs: IDENTITY_LIMITS.sessionIdleTtlMs.min },
    touchIntervalMs: { sessionIdleTtlMs: IDENTITY_LIMITS.sessionIdleTtlMs.max, sessionAbsoluteTtlMs: IDENTITY_LIMITS.sessionAbsoluteTtlMs.max },
  };
  describe.each(Object.entries(IDENTITY_LIMITS))("%s", (name, spec) => {
    const probe = (v: unknown) => resolve({ ...base, ...(COMPANIONS[name] ?? {}), [name]: v });
    it("مرز پایین/بالا پذیرفته می‌شود", () => {
      expect(probe(spec.min).ok, `${name} min`).toBe(true);
      expect(probe(spec.max).ok, `${name} max`).toBe(true);
    });
    it("یک‌واحد بیرونِ مرز و نوع‌های نادرست رد می‌شود", () => {
      expect(probe(spec.min - 1).ok).toBe(false);
      expect(probe(spec.max + 1).ok).toBe(false);
      for (const bad of [1.5, "5", NaN, Infinity, -Infinity, null, true, {}, Number.MAX_SAFE_INTEGER + 2]) expect(probe(bad).ok, `${name}=${String(bad)}`).toBe(false);
    });
  });

  it("کلیدِ ناشناخته (غلطِ املایی) رد می‌شود و فقط نامِ کلید می‌آید", () => {
    const r = resolve({ ...base, maxAttemps: 99 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.issues?.join(" ")).toContain("maxAttemps");
    expect(JSON.stringify(resolve({ ...base, ["x".repeat(100)]: 1 }))).not.toContain("x".repeat(60));
  });

  it("ورودیِ غیرِ شیء یا شیءِ خطرناک ⇒ INVALID_CONFIG و نمی‌پرتابد", () => {
    for (const v of [null, undefined, 1, "s", [], () => 1]) expect(resolve(v).ok).toBe(false);
    const bomb = new Proxy({}, { ownKeys: () => { throw new Error("boom"); } });
    expect(resolve(bomb).ok).toBe(false);
  });

  it("روابطِ میان‌کلیدی", () => {
    expect(resolve({ ...base, sessionIdleTtlMs: 600_000, sessionAbsoluteTtlMs: 300_000 }).ok).toBe(false);
    expect(resolve({ ...base, sessionIdleTtlMs: 600_000, sessionAbsoluteTtlMs: 600_000 }).ok).toBe(true);
    expect(resolve({ ...base, sessionIdleTtlMs: 600_000, touchIntervalMs: 600_001 }).ok).toBe(false);
    expect(resolve({ ...base, touchIntervalMs: 600_000, sessionIdleTtlMs: 600_000 }).ok).toBe(true);
    expect(resolve({ ...base, issueWindowMs: 60_000, resendCooldownMs: 120_000 }).ok).toBe(false);
    expect(resolve({ ...base, issueWindowMs: 120_000, resendCooldownMs: 120_000 }).ok).toBe(true);
  });
});
