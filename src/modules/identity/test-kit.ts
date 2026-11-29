/** ابزار آزمون identity (از index صادر نمی‌شود). همهٔ مقادیر ساختگی‌اند؛ هیچ رازی واقعی نیست. */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createMemoryIdentityStore, type MemoryIdentityStore } from "./memory-store";
import { createIdentityService, type IdentityService } from "./service";
import { createNodeCrypto } from "./system";
import type { ChallengeRecord, Clock, CryptoPort, IdentityEvent, IdentityStore, SessionRecord, SmsSender } from "./types";

export const TEST_SECRET = "test-only-secret-0123456789abcdef-0123456789";
export const PHONE = "09121234567";
export const PHONE_E164 = "+989121234567";
export const OTHER_PHONE = "09351234567";
export const MIN = 60_000;

export class ManualClock implements Clock {
  constructor(public t = 1_700_000_000_000) {}
  now = (): number => this.t;
  advance(ms: number): void {
    this.t += ms;
  }
}

/** تصادفیِ قطعی (شمارنده + SHA-256) روی بنیانِ Node؛ برای تکرارپذیری. */
export function seededCrypto(seed: string): CryptoPort {
  const base = createNodeCrypto();
  let counter = 0;
  return Object.freeze({
    ...base,
    randomBytes: (n: number) => {
      const out = new Uint8Array(n);
      let i = 0;
      while (i < n) {
        const h = createHash("sha256").update(`${seed}|${counter++}`).digest();
        for (const b of h) if (i < n) out[i++] = b;
      }
      return out;
    },
  });
}

/** تصادفیِ سناریویی: بایت‌های داده‌شده را به ترتیب می‌دهد و بعد از اتمام می‌پرتابد. */
export const scriptedRandom = (bytes: readonly number[]): ((n: number) => Uint8Array) => {
  let at = 0;
  return (n: number) => {
    if (at + n > bytes.length) throw new Error("script-exhausted");
    const out = Uint8Array.from(bytes.slice(at, at + n));
    at += n;
    return out;
  };
};

export type SmsMode = "ok" | "fail" | "throw";
export class FakeSms implements SmsSender {
  mode: SmsMode = "ok";
  readonly sent: Array<{ phone: string; code: string; ttlSeconds: number }> = [];
  /** هر تلاشِ ارسال (حتی ناموفق) با کدی که تولید شده بود؛ برای آزمونِ «کدِ نرسیده نباید کار کند». */
  readonly attempts: string[] = [];
  sendOtp = async (i: { phone: string; code: string; ttlSeconds: number }): Promise<{ ok: boolean }> => {
    this.attempts.push(i.code);
    if (this.mode === "throw") throw new Error("PROVIDER-KEY=sk-leak-123");
    if (this.mode === "fail") return { ok: false };
    this.sent.push({ ...i });
    return { ok: true };
  };
  get lastCode(): string {
    const l = this.sent[this.sent.length - 1];
    if (l === undefined) throw new Error("no sms");
    return l.code;
  }
}

export type Harness = Readonly<{
  service: IdentityService;
  store: MemoryIdentityStore;
  sms: FakeSms;
  clock: ManualClock;
  events: IdentityEvent[];
  crypto: CryptoPort;
}>;

export function makeHarness(over: Readonly<{ config?: Record<string, unknown>; store?: IdentityStore; seed?: string }> = {}): Harness {
  const store = createMemoryIdentityStore();
  const sms = new FakeSms();
  const clock = new ManualClock();
  const events: IdentityEvent[] = [];
  const crypto = seededCrypto(over.seed ?? "seed-1");
  const made = createIdentityService({
    config: { secret: TEST_SECRET, ...(over.config ?? {}) },
    store: over.store ?? store,
    sms,
    crypto,
    clock,
    onEvent: (e) => events.push(e),
  });
  if (!made.ok) throw new Error(`harness: ${JSON.stringify(made.error)}`);
  return { service: made.value, store, sms, clock, events, crypto };
}

/** پوششِ ذخیره: هر تابع با `wrap(name, original)` جایگزین می‌شود (ذخیره‌ها یخ‌زده‌اند؛ Proxy روی آن‌ها ناممکن است). */
export function wrapStore(store: IdentityStore, wrap: (name: string, original: (...a: never[]) => unknown) => ((...a: never[]) => unknown) | null): IdentityStore {
  const out: Record<string, unknown> = {};
  for (const [name, fn] of Object.entries(store)) {
    out[name] = typeof fn === "function" ? (wrap(name, fn as (...a: never[]) => unknown) ?? fn) : fn;
  }
  return Object.freeze(out) as IdentityStore;
}

/** ورودِ کامل: درخواستِ کد ← تأیید؛ توکن را برمی‌گرداند. */
export async function login(h: Harness, phone = PHONE): Promise<{ token: string; userId: string; isNewUser: boolean }> {
  const r = await h.service.requestOtp(phone);
  if (!r.ok) throw new Error(`request: ${r.error.code}`);
  const v = await h.service.verifyOtp(phone, h.sms.lastCode);
  if (!v.ok) throw new Error(`verify: ${v.error.code}`);
  return v.value;
}

export const challenge = (over: Partial<ChallengeRecord> = {}): ChallengeRecord => ({
  id: "c".repeat(32),
  phoneKey: "p".repeat(64),
  codeMac: "a".repeat(64),
  codeLength: 6,
  createdAt: 1000,
  expiresAt: 121_000,
  attempts: 0,
  maxAttempts: 5,
  status: "active",
  version: 1,
  ...over,
});
export const session = (over: Partial<SessionRecord> = {}): SessionRecord => ({
  tokenHash: "b".repeat(64),
  userId: "u_1",
  createdAt: 1000,
  lastSeenAt: 1000,
  absoluteExpiresAt: 1_000_000,
  revokedAt: null,
  ...over,
});

/** قراردادِ رفتاریِ `IdentityStore`: هر آداپتور (درون‌حافظه، PG) باید همین را بگذراند. */
export function runStoreContract(label: string, make: () => Promise<IdentityStore> | IdentityStore): void {
  describe(`قراردادِ IdentityStore · ${label}`, () => {
    it("نبودن ⇒ null برای کاربر/چالش/نشست/عضویت", async () => {
      const s = await make();
      expect(await s.findUserByPhone("+989000000000")).toBeNull();
      expect(await s.findLatestChallenge("k")).toBeNull();
      expect(await s.findSession("h")).toBeNull();
      expect(await s.findMembership("u", "t")).toBeNull();
    });
    it("insertUserIfAbsent یکتا بر شماره است و رکوردِ نخست را برمی‌گرداند", async () => {
      const s = await make();
      const a = { id: "u_a", phone: PHONE_E164, createdAt: 1 };
      const b = { id: "u_b", phone: PHONE_E164, createdAt: 2 };
      expect(await s.insertUserIfAbsent(a)).toEqual(a);
      expect(await s.insertUserIfAbsent(b)).toEqual(a);
      expect(await s.findUserByPhone(PHONE_E164)).toEqual(a);
    });
    it("listChallengeTimes: فقط createdAt > since و فقط همان phoneKey", async () => {
      const s = await make();
      await s.insertChallenge(challenge({ id: "1".repeat(32), createdAt: 100 }));
      await s.insertChallenge(challenge({ id: "2".repeat(32), createdAt: 200, status: "void" }));
      await s.insertChallenge(challenge({ id: "3".repeat(32), createdAt: 300, phoneKey: "q".repeat(64) }));
      expect([...(await s.listChallengeTimes("p".repeat(64), 99))].sort()).toEqual([100, 200]);
      expect(await s.listChallengeTimes("p".repeat(64), 100)).toEqual([200]);
      expect(await s.listChallengeTimes("p".repeat(64), 200)).toEqual([]);
    });
    it("findLatestChallenge آخرین درج‌شده برای همان phoneKey است", async () => {
      const s = await make();
      await s.insertChallenge(challenge({ id: "1".repeat(32), createdAt: 100 }));
      await s.insertChallenge(challenge({ id: "2".repeat(32), createdAt: 200 }));
      expect(((await s.findLatestChallenge("p".repeat(64))) as ChallengeRecord).id).toBe("2".repeat(32));
    });
    it("swapChallenge مقایسه‌وتعویضِ اتمی است: نسخهٔ کهنه رد، نسخهٔ درست یک‌بار", async () => {
      const s = await make();
      const c = challenge();
      await s.insertChallenge(c);
      const next = { ...c, attempts: 1, version: 2 };
      const results = await Promise.all([s.swapChallenge(1, next), s.swapChallenge(1, { ...c, attempts: 3, version: 2 })]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await s.swapChallenge(1, { ...c, version: 2 })).toBe(false);
      expect(await s.swapChallenge(2, { ...next, version: 3 })).toBe(true);
      expect(await s.swapChallenge(1, { ...challenge({ id: "z".repeat(32) }), version: 2 })).toBe(false);
    });
    it("نشست: درج، touch، revoke (idempotent) و revokeAll فقط برای همان کاربر", async () => {
      const s = await make();
      await s.insertSession(session({ tokenHash: "1".repeat(64) }));
      await s.insertSession(session({ tokenHash: "2".repeat(64) }));
      await s.insertSession(session({ tokenHash: "3".repeat(64), userId: "u_2" }));
      await s.touchSession("1".repeat(64), 555);
      expect((await s.findSession("1".repeat(64))) as SessionRecord).toMatchObject({ lastSeenAt: 555, revokedAt: null });
      await s.revokeSession("1".repeat(64), 600);
      await s.revokeSession("1".repeat(64), 700);
      expect((await s.findSession("1".repeat(64))) as SessionRecord).toMatchObject({ revokedAt: 600 });
      expect(await s.revokeAllSessions("u_1", 800)).toBe(1);
      expect(await s.revokeAllSessions("u_1", 900)).toBe(0);
      expect((await s.findSession("3".repeat(64))) as SessionRecord).toMatchObject({ revokedAt: null });
      await s.touchSession("f".repeat(64), 1);
      await s.revokeSession("f".repeat(64), 1);
    });
  });
}

export { expect };
