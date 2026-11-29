import { describe, expect, it } from "vitest";
import { resolveIdentityConfig } from "./config";
import { drawBytes, toBase64Url, toHex } from "./hex";
import { evaluateSession, hashSessionToken, issueSession, parseSession, SESSION_TOKEN_RE } from "./session";
import { seededCrypto, session, TEST_SECRET } from "./test-kit";
import { createNodeCrypto } from "./system";

const cfgR = resolveIdentityConfig({ secret: TEST_SECRET });
if (!cfgR.ok) throw new Error("cfg");
const config = cfgR.value;
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

describe("identity · hex/base64url", () => {
  it.each([["", ""], ["f", "Zg"], ["fo", "Zm8"], ["foo", "Zm9v"], ["foob", "Zm9vYg"], ["fooba", "Zm9vYmE"], ["foobar", "Zm9vYmFy"]])("RFC 4648 «%s»", (i, o) => {
    expect(toBase64Url(enc(i))).toBe(o);
  });
  it("الفبای URL-safe: ۰xFB 0xFF 0xFE ⇒ -__-", () => {
    expect(toBase64Url(Uint8Array.from([0xfb, 0xff, 0xfe]))).toBe("-__-");
  });
  it("۳۲ بایت ⇒ ۴۳ نویسه، بدون padding و نویسهٔ غیرمجاز", () => {
    const rb = seededCrypto("b64").randomBytes;
    for (let i = 0; i < 200; i += 1) expect(toBase64Url(rb(32))).toMatch(SESSION_TOKEN_RE);
  });
  it("toHex", () => {
    expect(toHex(Uint8Array.from([0, 1, 15, 16, 255]))).toBe("00010f10ff");
    expect(toHex(new Uint8Array())).toBe("");
  });
  it("drawBytes قراردادِ طول/نوع را می‌سنجد", () => {
    expect(drawBytes(() => new Uint8Array(4), 4)).toHaveLength(4);
    expect(() => drawBytes(() => new Uint8Array(3), 4)).toThrow();
    expect(() => drawBytes(() => "abcd" as unknown as Uint8Array, 4)).toThrow();
  });
});

describe("identity · issueSession", () => {
  it("توکن ۴۳ نویسه، رکورد فقط هش دارد و توکن در آن نیست", () => {
    const c = seededCrypto("s1");
    const { token, record } = issueSession({ crypto: c, config, userId: "u_1", now: 5000 });
    expect(token).toMatch(SESSION_TOKEN_RE);
    expect(record).toMatchObject({ userId: "u_1", createdAt: 5000, lastSeenAt: 5000, revokedAt: null, absoluteExpiresAt: 5000 + config.sessionAbsoluteTtlMs });
    expect(record.tokenHash).toBe(hashSessionToken(c, token));
    expect(record.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(record)).not.toContain(token);
    expect(Object.isFrozen(record)).toBe(true);
  });
  it("با CSPRNG واقعی ۲۰۰۰ توکنِ یکتا و هشِ یکتا", () => {
    const c = createNodeCrypto();
    const tokens = new Set<string>();
    const hashes = new Set<string>();
    for (let i = 0; i < 2000; i += 1) {
      const s = issueSession({ crypto: c, config, userId: "u", now: 1 });
      tokens.add(s.token);
      hashes.add(s.record.tokenHash);
    }
    expect(tokens.size).toBe(2000);
    expect(hashes.size).toBe(2000);
  });
  it("هشِ توکن دامنه‌دار است (sha256 خامِ توکن نیست)", () => {
    const c = createNodeCrypto();
    expect(hashSessionToken(c, "t")).not.toBe(c.sha256Hex("t"));
  });
  it("randomBytesِ خراب ⇒ پرتاب (فراخوان شکست‌بسته می‌کند)", () => {
    expect(() => issueSession({ crypto: { ...seededCrypto("x"), randomBytes: () => new Uint8Array(5) }, config, userId: "u", now: 1 })).toThrow();
  });
});

describe("identity · evaluateSession", () => {
  const cfg = { sessionIdleTtlMs: 1000, touchIntervalMs: 100 };
  const s = session({ createdAt: 0, lastSeenAt: 0, absoluteExpiresAt: 5000 });
  it.each([
    [0, "valid", false], [99, "valid", false], [100, "valid", true], [999, "valid", true], [1000, "expired-idle", false], [4999, "expired-idle", false],
  ])("t=%i ⇒ %s (touch=%s)", (t, state, touch) => {
    expect(evaluateSession(s, t, cfg)).toEqual({ state, touch });
  });
  it("سقفِ مطلق حتی با فعالیتِ تازه برقرار است", () => {
    const active = session({ createdAt: 0, lastSeenAt: 4900, absoluteExpiresAt: 5000 });
    expect(evaluateSession(active, 4999, cfg).state).toBe("valid");
    expect(evaluateSession(active, 5000, cfg).state).toBe("expired-absolute");
    expect(evaluateSession(active, 9999, cfg).state).toBe("expired-absolute");
  });
  it("ابطال بر همه غلبه دارد", () => {
    expect(evaluateSession({ ...s, revokedAt: 1 }, 0, cfg)).toEqual({ state: "revoked", touch: false });
    expect(evaluateSession({ ...s, revokedAt: 0 }, 99_999, cfg).state).toBe("revoked");
  });
  it("lastSeenAt در آینده (ساعتِ برگشته) ⇒ معتبر ولی touch", () => {
    expect(evaluateSession({ ...s, lastSeenAt: 500 }, 100, cfg)).toEqual({ state: "valid", touch: true });
  });
  it("touchInterval=0 ⇒ هر بار touch", () => {
    expect(evaluateSession(s, 0, { sessionIdleTtlMs: 1000, touchIntervalMs: 0 }).touch).toBe(true);
  });
});

describe("identity · parseSession", () => {
  it("سالم", () => expect(parseSession(session())).toEqual(session()));
  it("revokedAt عددی پذیرفته می‌شود", () => expect(parseSession(session({ revokedAt: 5 }))?.revokedAt).toBe(5));
  it.each([
    [null], [undefined], [1], ["s"],
    [{ ...session(), tokenHash: "short" }], [{ ...session(), tokenHash: "G".repeat(64) }], [{ ...session(), userId: "" }], [{ ...session(), userId: "a b" }],
    [{ ...session(), userId: 5 }], [{ ...session(), createdAt: -1 }], [{ ...session(), lastSeenAt: "1" }], [{ ...session(), absoluteExpiresAt: NaN }],
    [{ ...session(), revokedAt: undefined }], [{ ...session(), revokedAt: -5 }], [{ ...session(), revokedAt: "x" }],
  ])("خراب ⇒ null (%#)", (raw) => expect(parseSession(raw)).toBeNull());
  it("توکنِ بدشکل با SESSION_TOKEN_RE رد می‌شود", () => {
    for (const bad of ["", "a".repeat(42), "a".repeat(44), `${"a".repeat(42)}=`, `${"a".repeat(42)}+`, `${"a".repeat(42)}/`, `${"a".repeat(42)} `, `${"a".repeat(42)}\n`, `${"a".repeat(42)}ا`]) expect(SESSION_TOKEN_RE.test(bad), JSON.stringify(bad)).toBe(false);
    expect(SESSION_TOKEN_RE.test("a".repeat(43))).toBe(true);
  });
});

describe("identity · parseSession · ارثِ پروتوتایپ", () => {
  it("فیلدهای ارثی و آرایه پذیرفته نمی‌شوند", () => {
    expect(parseSession(Object.create(session()))).toBeNull();
    expect(parseSession([session()])).toBeNull();
  });
});
