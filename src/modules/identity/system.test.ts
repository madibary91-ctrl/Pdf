import { describe, expect, it } from "vitest";
import { createIdentityService } from "./service";
import { createMemoryIdentityStore } from "./memory-store";
import { createNodeCrypto, systemClock } from "./system";
import { FakeSms, PHONE, TEST_SECRET } from "./test-kit";

const c = createNodeCrypto();
describe("identity · system (Node)", () => {
  it("HMAC-SHA256: بردارِ RFC 4231 مورد ۲", () => {
    expect(c.hmacSha256Hex("Jefe", "what do ya want for nothing?")).toBe("5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
  });
  it("SHA-256: بردارهای «abc» و تهی", () => {
    expect(c.sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(c.sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
  it("UTF-8: ورودیِ فارسی پایدار و متفاوت است", () => {
    expect(c.sha256Hex("کد")).toBe(c.sha256Hex("کد"));
    expect(c.sha256Hex("کد")).not.toBe(c.sha256Hex("کد "));
  });
  it("randomBytes: طولِ دقیق، Uint8Array و پراکنده", () => {
    const a = c.randomBytes(32);
    expect(a).toBeInstanceOf(Uint8Array);
    expect(a).toHaveLength(32);
    expect(c.randomBytes(0)).toHaveLength(0);
    expect(new Set(Array.from({ length: 200 }, () => Array.from(c.randomBytes(16)).join(","))).size).toBe(200);
    expect(new Set(c.randomBytes(1024)).size).toBeGreaterThan(200);
  });
  it("equalHex: برابر، نابرابر، طولِ متفاوت، غیرِ هگز، نوعِ نادرست", () => {
    expect(c.equalHex("abcd", "abcd")).toBe(true);
    expect(c.equalHex("abcd", "abce")).toBe(false);
    expect(c.equalHex("abcd", "abcdef")).toBe(false);
    expect(c.equalHex("", "")).toBe(true);
    expect(c.equalHex("zz", "zz")).toBe(false);
    expect(c.equalHex("ABCD", "ABCD")).toBe(false);
    expect(c.equalHex(1 as unknown as string, 1 as unknown as string)).toBe(false);
    expect(c.equalHex("abc", "abc")).toBe(true);
  });
  it("systemClock نزدیکِ Date.now است", () => {
    expect(Math.abs(systemClock.now() - Date.now())).toBeLessThan(1000);
  });
  it("دودیِ سرتاسری با CSPRNG و ساعتِ واقعی: ورود ← احراز ← خروج", async () => {
    const sms = new FakeSms();
    const svc = createIdentityService({ config: { secret: TEST_SECRET }, store: createMemoryIdentityStore(), sms, crypto: c, clock: systemClock });
    if (!svc.ok) throw new Error("svc");
    expect((await svc.value.requestOtp(PHONE)).ok).toBe(true);
    const v = await svc.value.verifyOtp(PHONE, sms.lastCode);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect((await svc.value.authenticate(v.value.token)).ok).toBe(true);
    expect((await svc.value.logout(v.value.token)).ok).toBe(true);
    expect((await svc.value.authenticate(v.value.token)).ok).toBe(false);
  });
});
