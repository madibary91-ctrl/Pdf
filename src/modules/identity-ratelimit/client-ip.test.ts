import { describe, expect, it } from "vitest";
import { createClientIpResolver, normalizeIp } from "./client-ip";

const H = (m: Record<string, string>) => ({ get: (n: string) => m[n.toLowerCase()] ?? null });

describe("normalizeIp · IPv4", () => {
  it.each([
    ["1.2.3.4", "v4:1.2.3.4"],
    ["0.0.0.0", "v4:0.0.0.0"],
    ["255.255.255.255", "v4:255.255.255.255"],
    ["203.0.113.9", "v4:203.0.113.9"],
  ])("%s ⇒ %s", (i, o) => expect(normalizeIp(i)).toBe(o));
  it.each([
    "256.1.1.1", "1.2.3", "1.2.3.4.5", "01.2.3.4", "1.2.3.04", "1.2.3.4:80", " 1.2.3.4", "1.2.3.4 ", "1..2.3", "a.b.c.d", "1.2.3.-4", "0x7f.0.0.1", "127.1", "1.2.3.1000", "",
  ])("نامعتبر %j ⇒ null", (i) => expect(normalizeIp(i)).toBeNull());
});

describe("normalizeIp · IPv6", () => {
  it.each([
    ["2001:db8::1", "v6:2001:db8:0:0"],
    ["2001:0DB8:0000:0000:0000:0000:0000:0001", "v6:2001:db8:0:0"],
    ["2001:db8:1:2:3:4:5:6", "v6:2001:db8:1:2"],
    ["2001:db8:1:2:ffff:ffff:ffff:ffff", "v6:2001:db8:1:2"],
    ["::1", "v6:0:0:0:0"],
    ["::", "v6:0:0:0:0"],
    ["fe80::1", "v6:fe80:0:0:0"],
    ["1::", "v6:1:0:0:0"],
    ["1:2:3:4::", "v6:1:2:3:4"],
    ["::ffff:1.2.3.4", "v4:1.2.3.4"],
    ["::ffff:0102:0304", "v4:1.2.3.4"],
    ["64:ff9b::1.2.3.4", "v6:64:ff9b:0:0"],
  ])("%s ⇒ %s", (i, o) => expect(normalizeIp(i)).toBe(o));
  it("همهٔ نشانی‌های یک /64 یک کلید می‌دهند و /64 دیگر جداست", () => {
    expect(normalizeIp("2001:db8:1:2::1")).toBe(normalizeIp("2001:db8:1:2:aaaa:bbbb:cccc:dddd"));
    expect(normalizeIp("2001:db8:1:3::1")).not.toBe(normalizeIp("2001:db8:1:2::1"));
  });
  it.each([
    "2001:db8::1::2", ":::", "1:2:3:4:5:6:7", "1:2:3:4:5:6:7:8:9", "1:2:3:4:5:6:7::8", "12345::1", "g::1", "[::1]", "::1%eth0", "::1.2.3", "1.2.3.4::", "::1.2.3.4:5", ":1::2", "1::2:", "1:2:3:4:5:6:7:8::", "::1.2.3.4.5", "::01.2.3.4",
  ])("نامعتبر %j ⇒ null", (i) => expect(normalizeIp(i)).toBeNull());
  it("ورودیِ غیررشته/بلندتر از ۶۴ ⇒ null", () => {
    for (const v of [undefined, null, 5, {}, "x".repeat(65)]) expect(normalizeIp(v)).toBeNull();
  });
});

describe("createClientIpResolver · پیکربندی", () => {
  it.each([
    [null], [{}], [{ kind: "x" }], [{ kind: "header" }], [{ kind: "header", name: "X-Real-IP" }], [{ kind: "header", name: "x-real-ip", extra: 1 }],
    [{ kind: "header", name: "x-forwarded-for" }], [{ kind: "header", name: "forwarded" }], [{ kind: "header", name: "bad name" }], [{ kind: "header", name: "x".repeat(65) }],
    [{ kind: "forwarded-for" }], [{ kind: "forwarded-for", trustedProxies: 0 }], [{ kind: "forwarded-for", trustedProxies: 9 }], [{ kind: "forwarded-for", trustedProxies: 1.5 }],
    [{ kind: "forwarded-for", trustedProxies: 1, name: "x" }],
  ])("%j ⇒ رد", (src) => expect(createClientIpResolver(src as never).ok).toBe(false));
  it("مرزِ trustedProxies ۱ و ۸ پذیرفته", () => {
    expect(createClientIpResolver({ kind: "forwarded-for", trustedProxies: 1 }).ok).toBe(true);
    expect(createClientIpResolver({ kind: "forwarded-for", trustedProxies: 8 }).ok).toBe(true);
  });
});

describe("createClientIpResolver · kind=header", () => {
  const r = createClientIpResolver({ kind: "header", name: "x-real-ip" });
  if (!r.ok) throw new Error("x");
  const f = r.value;
  it("IPِ معتبر (با فاصلهٔ کناری) ⇒ نرمال", () => {
    expect(f(H({ "x-real-ip": "203.0.113.9" }))).toBe("v4:203.0.113.9");
    expect(f(H({ "x-real-ip": "  2001:db8::5 " }))).toBe("v6:2001:db8:0:0");
  });
  it("نبود/تهی/فهرستی/بدشکل/خیلی بلند ⇒ null", () => {
    expect(f(H({}))).toBeNull();
    expect(f(H({ "x-real-ip": "" }))).toBeNull();
    expect(f(H({ "x-real-ip": "1.2.3.4, 5.6.7.8" }))).toBeNull();
    expect(f(H({ "x-real-ip": "unknown" }))).toBeNull();
    expect(f(H({ "x-real-ip": "1.2.3.4".padEnd(3000, " ") }))).toBeNull();
  });
  it("به سرایندِ x-forwarded-for کاری ندارد (جعلِ مهاجم نادیده)", () => {
    expect(f(H({ "x-forwarded-for": "9.9.9.9" }))).toBeNull();
    expect(f(H({ "x-real-ip": "1.1.1.1", "x-forwarded-for": "9.9.9.9" }))).toBe("v4:1.1.1.1");
  });
  it("get که می‌پرتابد یا غیررشته می‌دهد ⇒ null", () => {
    expect(f({ get: () => { throw new Error("x"); } })).toBeNull();
    expect(f({ get: () => 5 as never })).toBeNull();
  });
});

describe("createClientIpResolver · kind=forwarded-for", () => {
  const mk = (n: number) => {
    const r = createClientIpResolver({ kind: "forwarded-for", trustedProxies: n });
    if (!r.ok) throw new Error("x");
    return r.value;
  };
  it("N=1: آخرین عضو (افزودهٔ پروکسیِ مورداعتماد)؛ چپ‌ترین‌های جعلی نادیده", () => {
    expect(mk(1)(H({ "x-forwarded-for": "6.6.6.6, 7.7.7.7, 203.0.113.9" }))).toBe("v4:203.0.113.9");
    expect(mk(1)(H({ "x-forwarded-for": "203.0.113.9" }))).toBe("v4:203.0.113.9");
  });
  it("N=2: عضوِ دوم از راست", () => {
    expect(mk(2)(H({ "x-forwarded-for": "6.6.6.6, 203.0.113.9, 10.0.0.1" }))).toBe("v4:203.0.113.9");
    expect(mk(2)(H({ "x-forwarded-for": "203.0.113.9,10.0.0.1" }))).toBe("v4:203.0.113.9");
  });
  it("کمتر از N عضو ⇒ null؛ دقیقاً N عضو ⇒ چپ‌ترین", () => {
    expect(mk(3)(H({ "x-forwarded-for": "1.1.1.1, 2.2.2.2" }))).toBeNull();
    expect(mk(3)(H({ "x-forwarded-for": "1.1.1.1, 2.2.2.2, 3.3.3.3" }))).toBe("v4:1.1.1.1");
  });
  it("عضوِ هدف نامعتبر (پورت/unknown/تهی) ⇒ null، حتی اگر دیگران معتبر باشند", () => {
    expect(mk(1)(H({ "x-forwarded-for": "1.1.1.1, 2.2.2.2:80" }))).toBeNull();
    expect(mk(1)(H({ "x-forwarded-for": "1.1.1.1, unknown" }))).toBeNull();
    expect(mk(1)(H({ "x-forwarded-for": "1.1.1.1," }))).toBeNull();
    expect(mk(2)(H({ "x-forwarded-for": "garbage, 1.1.1.1" }))).toBeNull();
  });
  it("نبود/بلندتر از سقف ⇒ null؛ سرایندِ دیگر (x-real-ip) نادیده", () => {
    expect(mk(1)(H({}))).toBeNull();
    expect(mk(1)(H({ "x-real-ip": "1.1.1.1" }))).toBeNull();
    expect(mk(1)(H({ "x-forwarded-for": "1.1.1.1" + ",1.1.1.1".repeat(400) }))).toBeNull();
  });
  it("IPv6 در فهرست", () => {
    expect(mk(1)(H({ "x-forwarded-for": "1.1.1.1, 2001:db8::7" }))).toBe("v6:2001:db8:0:0");
  });
});
