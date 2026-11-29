import { describe, expect, it } from "vitest";
import { deriveCodeMac, derivePhoneKey, evaluateIssueRate, generateCode, issueChallenge, parseChallenge, verifyChallenge } from "./otp";
import { resolveIdentityConfig } from "./config";
import { challenge, PHONE_E164, scriptedRandom, seededCrypto, TEST_SECRET } from "./test-kit";
import type { ChallengeRecord, IdentityConfig } from "./types";

const cfgR = resolveIdentityConfig({ secret: TEST_SECRET });
if (!cfgR.ok) throw new Error("cfg");
const cfg: IdentityConfig = cfgR.value;
const crypto = seededCrypto("otp");

describe("identity · generateCode", () => {
  it("بایت‌های ≥۲۵۰ رد می‌شوند و بقیه mod ۱۰ می‌شوند", () => {
    // ۶ رقم لازم ⇒ ۱۲ بایت در هر دور. دورِ اول فقط ۰،۲۴۹،۱۱،۵ معتبرند (⇒ ۰،۹،۱،۵)؛ دورِ دوم ۳ و ۷ را می‌دهد.
    const first = [0, 249, 250, 255, 11, 251, 254, 252, 253, 250, 255, 5];
    const second = [3, 7, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108];
    const code = generateCode(scriptedRandom([...first, ...second]), 6);
    expect(code).toBe("091537");
    expect(code).toMatch(/^\d{6}$/);
  });
  it("تصادفیِ همیشه-ردشدنی ⇒ پرتاب (شکست‌بسته، نه حلقهٔ بی‌پایان و نه کدِ ناقص)", () => {
    expect(() => generateCode(() => new Uint8Array(12).fill(255), 6)).toThrow();
  });
  it.each([[() => new Uint8Array(3)], [() => [1, 2, 3] as unknown as Uint8Array], [() => null as unknown as Uint8Array]])("خروجیِ نادرستِ randomBytes ⇒ پرتاب (%#)", (rb) => {
    expect(() => generateCode(rb, 6)).toThrow();
  });
  it("طولِ خواسته را می‌دهد و توزیعِ ارقام یکنواخت است (مربع کای، بذرِ ثابت)", () => {
    const counts = new Array<number>(10).fill(0);
    const rb = seededCrypto("uniform").randomBytes;
    for (let i = 0; i < 4000; i += 1) {
      const c = generateCode(rb, 6);
      expect(c).toHaveLength(6);
      for (const d of c) counts[Number(d)] = (counts[Number(d)] as number) + 1;
    }
    const n = 24_000;
    const chi = counts.reduce((acc, o) => acc + (o - n / 10) ** 2 / (n / 10), 0);
    expect(chi).toBeLessThan(27.88); // df=9، p=0.001
    for (const len of [4, 5, 7, 8]) expect(generateCode(rb, len)).toMatch(new RegExp(`^\\d{${len}}$`));
  });
});

describe("identity · issueChallenge", () => {
  const issue = (phone = PHONE_E164, now = 5_000, c = crypto) => issueChallenge({ crypto: c, config: cfg, phone, now });
  it("رکوردِ یخ‌زدهٔ درست می‌سازد", () => {
    const { challenge: c, code } = issue();
    expect(code).toMatch(/^\d{6}$/);
    expect(c).toMatchObject({ createdAt: 5000, expiresAt: 5000 + cfg.otpTtlMs, attempts: 0, maxAttempts: 5, status: "active", version: 1, codeLength: 6 });
    expect(c.id).toMatch(/^[0-9a-f]{32}$/);
    expect(c.codeMac).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.isFrozen(c)).toBe(true);
  });
  it("رکورد نه کدِ خام دارد و نه شمارهٔ خام", () => {
    for (let i = 0; i < 50; i += 1) {
      const { challenge: c, code } = issue();
      const json = JSON.stringify(c);
      expect(json).not.toContain(PHONE_E164);
      expect(json).not.toContain("9121234567");
      expect(json.replace(/[0-9a-f]{32,64}/g, "")).not.toContain(code);
    }
  });
  it("MAL به شناسه، شماره و کد گره می‌خورد (تغییرِ هر کدام ⇒ MAC دیگر)", () => {
    const pk = derivePhoneKey(crypto, TEST_SECRET, PHONE_E164);
    const base = deriveCodeMac(crypto, TEST_SECRET, "id1", pk, "123456");
    expect(deriveCodeMac(crypto, TEST_SECRET, "id2", pk, "123456")).not.toBe(base);
    expect(deriveCodeMac(crypto, TEST_SECRET, "id1", derivePhoneKey(crypto, TEST_SECRET, "+989351234567"), "123456")).not.toBe(base);
    expect(deriveCodeMac(crypto, TEST_SECRET, "id1", pk, "123457")).not.toBe(base);
    expect(deriveCodeMac(crypto, `${TEST_SECRET}x`, "id1", pk, "123456")).not.toBe(base);
    expect(deriveCodeMac(crypto, TEST_SECRET, "id1", pk, "123456")).toBe(base);
  });
  it("جداسازیِ دامنه: کلیدِ شماره هرگز با MAC یکی نمی‌شود", () => {
    expect(derivePhoneKey(crypto, TEST_SECRET, "x")).not.toBe(deriveCodeMac(crypto, TEST_SECRET, "x", "", ""));
  });
  it("شناسه‌ها یکتا و کدها پراکنده‌اند", () => {
    const ids = new Set<string>();
    const codes = new Set<string>();
    for (let i = 0; i < 500; i += 1) {
      const { challenge: c, code } = issue();
      ids.add(c.id);
      codes.add(code);
    }
    expect(ids.size).toBe(500);
    expect(codes.size).toBeGreaterThan(450);
  });
});

describe("identity · verifyChallenge", () => {
  const fresh = (now = 10_000) => issueChallenge({ crypto, config: cfg, phone: PHONE_E164, now });
  const verify = (c: ChallengeRecord, submitted: unknown, now: number) => verifyChallenge({ crypto, secret: TEST_SECRET, challenge: c, submitted, now });

  it("کدِ درست ⇒ accepted، مصرف‌شده، نسخهٔ بعد، changed", () => {
    const { challenge: c, code } = fresh();
    const v = verify(c, code, 10_001);
    expect(v).toMatchObject({ outcome: "accepted", changed: true });
    expect(v.next).toMatchObject({ status: "consumed", version: 2, attempts: 0 });
    expect(c.status).toBe("active");
    expect(Object.isFrozen(v.next)).toBe(true);
  });
  it("ارقامِ فارسی/عربی و فاصلهٔ دور کد پذیرفته می‌شود", () => {
    const { challenge: c, code } = fresh();
    const fa = [...code].map((d) => String.fromCharCode(0x06f0 + Number(d))).join("");
    const ar = [...code].map((d) => String.fromCharCode(0x0660 + Number(d))).join("");
    for (const s of [fa, ar, ` ${code} `, `${code}\n`]) expect(verify(c, s, 10_001).outcome).toBe("accepted");
  });
  it("کدِ نادرست ⇒ wrong، شمارنده + نسخه، باقی‌مانده کم می‌شود", () => {
    const { challenge: c, code } = fresh();
    const wrong = code === "000000" ? "000001" : "000000";
    const v1 = verify(c, wrong, 10_001);
    expect(v1).toMatchObject({ outcome: "wrong", remainingAttempts: 4, changed: true });
    expect(v1.next).toMatchObject({ attempts: 1, version: 2, status: "active" });
    const v2 = verify(v1.next, wrong, 10_002);
    expect(v2).toMatchObject({ outcome: "wrong", remainingAttempts: 3 });
  });
  it("پس از maxAttempts تلاشِ نادرست قفل می‌شود و کدِ درست هم دیگر کار نمی‌کند", () => {
    const { challenge: c0, code } = fresh();
    const wrong = code === "123456" ? "654321" : "123456";
    let c = c0;
    for (let i = 1; i <= 5; i += 1) {
      const v = verify(c, wrong, 10_001);
      expect(v.outcome).toBe(i === 5 ? "locked" : "wrong");
      c = v.next;
    }
    expect(c).toMatchObject({ status: "locked", attempts: 5 });
    const after = verify(c, code, 10_002);
    expect(after).toMatchObject({ outcome: "locked", changed: false, remainingAttempts: 0 });
  });
  it("حتی با attempts≥max و status=active (رکوردِ خراب) قفل است", () => {
    const { challenge: c, code } = fresh();
    expect(verify({ ...c, attempts: 5 }, code, 10_001).outcome).toBe("locked");
    expect(verify({ ...c, attempts: 99 }, code, 10_001).outcome).toBe("locked");
  });
  it("انقضا: now = expiresAt منقضی است و now = expiresAt−۱ نه", () => {
    const { challenge: c, code } = fresh();
    expect(verify(c, code, c.expiresAt - 1).outcome).toBe("accepted");
    const e = verify(c, code, c.expiresAt);
    expect(e).toMatchObject({ outcome: "expired", changed: false });
    expect(verify(c, code, c.expiresAt + 1_000_000).outcome).toBe("expired");
  });
  it("یک‌بارمصرف: دومین تأییدِ همان کد ⇒ consumed؛ void ⇒ void؛ هیچ‌کدام نمی‌نویسند", () => {
    const { challenge: c, code } = fresh();
    const used = verify(c, code, 10_001).next;
    expect(verify(used, code, 10_002)).toMatchObject({ outcome: "consumed", changed: false });
    expect(verify({ ...c, status: "void" }, code, 10_002)).toMatchObject({ outcome: "void", changed: false });
  });
  it.each([[undefined], [null], [123456], [{}], [[]], [""], ["12345"], ["1234567"], ["abcdef"], ["12 456"], ["12345a"], ["x".repeat(500)], [true], [{ toString: () => "123456" }], ["١٢٣٤٥٦٧"], ["+12345"]])(
    "ورودیِ بدشکل %j هرگز پذیرفته نمی‌شود و یک تلاشِ نادرست می‌سوزاند",
    (bad) => {
      const { challenge: c } = fresh();
      const v = verify(c, bad, 10_001);
      expect(v.outcome).toBe("wrong");
      expect(v.next.attempts).toBe(1);
    },
  );
  it("MAC به چالش گره خورده: کدِ چالشِ A روی چالشِ B (همان کد، شناسهٔ دیگر) رد می‌شود", () => {
    const rb = () => Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 1, 2, 3]);
    const a = issueChallenge({ crypto: { ...crypto, randomBytes: (n) => (n === 16 ? new Uint8Array(16).fill(1) : rb()) }, config: cfg, phone: PHONE_E164, now: 1 });
    const b = issueChallenge({ crypto: { ...crypto, randomBytes: (n) => (n === 16 ? new Uint8Array(16).fill(2) : rb()) }, config: cfg, phone: PHONE_E164, now: 1 });
    expect(a.code).toBe(b.code);
    expect(verify(a.challenge, a.code, 2).outcome).toBe("accepted");
    expect(verify({ ...b.challenge, codeMac: a.challenge.codeMac }, a.code, 2).outcome).toBe("wrong");
  });
  it("secret دیگر ⇒ رد (کدِ درست با رازِ نادرست پذیرفته نمی‌شود)", () => {
    const { challenge: c, code } = fresh();
    expect(verifyChallenge({ crypto, secret: `${TEST_SECRET}!`, challenge: c, submitted: code, now: 10_001 }).outcome).toBe("wrong");
  });
  it("حمله‌ی بی‌رحمانه: ۱۰۰۰ چالش، هرکدام با ۵ حدسِ ثابت؛ نرخِ موفقیت نزدیکِ ۵/۱۰⁶ است (حد بالا)", () => {
    let hits = 0;
    for (let i = 0; i < 1000; i += 1) {
      const { challenge: c0 } = issueChallenge({ crypto: seededCrypto(`bf-${i}`), config: cfg, phone: PHONE_E164, now: 1 });
      let c = c0;
      for (const g of ["000000", "111111", "123456", "654321", "999999", "000000", "111111"]) {
        const v = verify(c, g, 2);
        if (v.outcome === "accepted") hits += 1;
        c = v.next;
      }
    }
    expect(hits).toBeLessThanOrEqual(3);
  });
});

describe("identity · evaluateIssueRate", () => {
  const r = { resendCooldownMs: 60_000, issueWindowMs: 3_600_000, maxIssuesPerWindow: 5 };
  it("بدونِ سابقه ⇒ مجاز", () => expect(evaluateIssueRate([], 1_000_000, r)).toEqual({ allowed: true }));
  it("خنک‌شدن: دقیقاً در پایانِ cooldown مجاز، یک میلی‌ثانیه پیش‌تر نه", () => {
    expect(evaluateIssueRate([1_000_000], 1_059_999, r)).toEqual({ allowed: false, retryAfterMs: 1, reason: "cooldown" });
    expect(evaluateIssueRate([1_000_000], 1_060_000, r)).toEqual({ allowed: true });
  });
  it("پنجره: ۵ صدور در ساعت، ششمی تا آزادشدنِ قدیمی‌ترین رد می‌شود", () => {
    const times = [0, 100_000, 200_000, 300_000, 400_000];
    const now = 500_000;
    expect(evaluateIssueRate(times, now, r)).toEqual({ allowed: false, retryAfterMs: 3_600_000 - now, reason: "window" });
    expect(evaluateIssueRate(times, 3_600_000, r)).toEqual({ allowed: true });
    expect(evaluateIssueRate(times, 3_599_999, r)).toMatchObject({ allowed: false, retryAfterMs: 1 });
  });
  it("زمانِ آینده/نامعتبر محافظه‌کارانه «اکنون» است", () => {
    for (const bad of [Number.NaN, Infinity, 9e15, -Infinity as number]) {
      const d = evaluateIssueRate([bad], 1_000_000, r);
      if (bad === -Infinity) expect(d.allowed).toBe(false);
      else expect(d).toMatchObject({ allowed: false, retryAfterMs: 60_000 });
    }
    expect(evaluateIssueRate(["x" as unknown as number], 1_000_000, r)).toMatchObject({ allowed: false });
  });
  it("ورودیِ قدیمی‌تر از پنجره نادیده است", () => {
    expect(evaluateIssueRate([1, 2, 3, 4, 5, 6, 7], 10_000_000, r)).toEqual({ allowed: true });
  });
  it("ترتیبِ ورودی اثری ندارد", () => {
    const t = [400_000, 0, 300_000, 100_000, 200_000];
    expect(evaluateIssueRate(t, 500_000, r)).toEqual(evaluateIssueRate([...t].sort((a, b) => a - b), 500_000, r));
  });
  it("داورِ مستقل (۴۰۰ بذر): در now+retryAfter مجاز و یک میلی‌ثانیه پیش‌تر نه", () => {
    const allowedAt = (times: number[], t: number): boolean => {
      const inWin = times.filter((x) => x > t - r.issueWindowMs);
      const last = Math.max(-Infinity, ...inWin);
      return inWin.length < r.maxIssuesPerWindow && last + r.resendCooldownMs <= t;
    };
    let seed = 12345;
    const rnd = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff;
      return seed % n;
    };
    for (let i = 0; i < 400; i += 1) {
      const now = 10_000_000;
      const times = Array.from({ length: rnd(9) }, () => now - rnd(4_000_000));
      const d = evaluateIssueRate(times, now, r);
      if (d.allowed) {
        expect(allowedAt(times, now)).toBe(true);
      } else {
        expect(allowedAt(times, now + d.retryAfterMs), `seed ${i}`).toBe(true);
        expect(allowedAt(times, now + d.retryAfterMs - 1), `seed ${i}`).toBe(false);
      }
    }
  });
});

describe("identity · parseChallenge", () => {
  it("رکوردِ سالم می‌گذرد و یخ‌زده می‌شود", () => {
    const p = parseChallenge(challenge());
    expect(p).toEqual(challenge());
    expect(Object.isFrozen(p)).toBe(true);
  });
  it("کلیدِ اضافه حذف می‌شود", () => {
    expect(Object.keys(parseChallenge({ ...challenge(), extra: 1 }) as object).sort()).toEqual(Object.keys(challenge()).sort());
  });
  it.each([
    [null], [undefined], ["x"], [1], [[]],
    [{ ...challenge(), id: "" }], [{ ...challenge(), id: 5 }], [{ ...challenge(), codeMac: "zz" }], [{ ...challenge(), codeMac: "A".repeat(64) }],
    [{ ...challenge(), status: "other" }], [{ ...challenge(), status: undefined }], [{ ...challenge(), attempts: -1 }], [{ ...challenge(), attempts: 1.5 }],
    [{ ...challenge(), maxAttempts: 0 }], [{ ...challenge(), codeLength: 0 }], [{ ...challenge(), version: "1" }], [{ ...challenge(), expiresAt: NaN }],
    [{ ...challenge(), phoneKey: "x".repeat(129) }],
  ])("رکوردِ خراب ⇒ null (%#)", (raw) => {
    expect(parseChallenge(raw)).toBeNull();
  });
  it("هر فیلدِ حذف‌شده ⇒ null", () => {
    for (const k of Object.keys(challenge())) {
      const c: Record<string, unknown> = { ...challenge() };
      delete c[k];
      expect(parseChallenge(c), k).toBeNull();
    }
  });
});

describe("identity · parseChallenge · ارثِ پروتوتایپ", () => {
  it("فیلدهای ارثی پذیرفته نمی‌شوند", () => {
    expect(parseChallenge(Object.create(challenge()))).toBeNull();
    expect(parseChallenge(Object.assign(Object.create({ status: "active" }), { ...challenge(), status: undefined }))).toBeNull();
  });
  it("getterِ پرتاب‌کننده ⇒ null (نه پرتاب)", () => {
    const evil = { ...challenge() };
    Object.defineProperty(evil, "id", { enumerable: true, get: () => { throw new Error("x"); } });
    expect(parseChallenge(evil)).toBeNull();
  });
});
