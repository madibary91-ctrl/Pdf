/** آزمونِ حالت‌مندِ تصادفی با مدلِ مستقل: ۱۵۰ بذر × ۶۰ عملیات؛ ناورداهای امنیتیِ ورود/نشست/نرخ. */
import { describe, expect, it } from "vitest";
import { login, makeHarness, MIN, OTHER_PHONE, PHONE } from "./test-kit";

const lcg = (seed: number) => {
  let s = seed >>> 0;
  return (n: number): number => {
    s = (Math.imul(s, 1_664_525) + 1_013_904_223) >>> 0;
    return s % n;
  };
};
const CFG = { sessionIdleTtlMs: 10 * MIN, sessionAbsoluteTtlMs: 40 * MIN, touchIntervalMs: 0, resendCooldownMs: MIN, issueWindowMs: 20 * MIN, maxIssuesPerWindow: 3, otpTtlMs: 2 * MIN, maxAttempts: 3 };

describe("identity · property (حالت‌مند)", () => {
  it("نشست‌ها دقیقاً مطابقِ مدل معتبرند و کدها یک‌بارمصرف‌اند (۱۵۰ بذر)", async () => {
    for (let seed = 1; seed <= 150; seed += 1) {
      const rnd = lcg(seed);
      const h = makeHarness({ config: CFG, seed: `prop-${seed}` });
      const sessions: Array<{ token: string; created: number; lastSeen: number; revoked: boolean }> = [];
      const sends: number[] = [];
      let accepted = 0;
      let issuedOk = 0;
      let pendingCode: string | null = null;
      for (let step = 0; step < 60; step += 1) {
        const op = rnd(7);
        const phone = rnd(5) === 0 ? OTHER_PHONE : PHONE;
        if (op === 0) {
          const before = h.sms.sent.length;
          const r = await h.service.requestOtp(PHONE);
          if (r.ok) {
            issuedOk += 1;
            sends.push(h.clock.t);
            pendingCode = h.sms.lastCode;
          }
          expect(h.sms.sent.length - before).toBe(r.ok ? 1 : 0);
        } else if (op === 1) {
          if (pendingCode !== null) {
            const v = await h.service.verifyOtp(PHONE, pendingCode);
            if (v.ok) {
              accepted += 1;
              sessions.push({ token: v.value.token, created: h.clock.t, lastSeen: h.clock.t, revoked: false });
              pendingCode = null;
            }
          }
        } else if (op === 2) {
          await h.service.verifyOtp(phone, String(100_000 + rnd(900_000)));
        } else if (op === 3) {
          h.clock.advance(1 + rnd(8 * MIN));
        } else if (op === 4 || op === 5) {
          const s = sessions[rnd(Math.max(1, sessions.length))];
          if (s !== undefined) {
            const expected = !s.revoked && h.clock.t < s.created + CFG.sessionAbsoluteTtlMs && h.clock.t - s.lastSeen < CFG.sessionIdleTtlMs;
            const r = await h.service.authenticate(s.token);
            expect(r.ok, `seed ${seed} step ${step}`).toBe(expected);
            if (expected) s.lastSeen = h.clock.t;
          }
        } else {
          const s = sessions[rnd(Math.max(1, sessions.length))];
          if (s !== undefined) {
            await h.service.logout(s.token);
            s.revoked = true;
          }
        }
      }
      // ناورداها
      expect(accepted).toBeLessThanOrEqual(issuedOk);
      expect(h.store.snapshot().sessions).toBe(sessions.length);
      for (let i = 1; i < sends.length; i += 1) expect((sends[i] as number) - (sends[i - 1] as number)).toBeGreaterThanOrEqual(CFG.resendCooldownMs);
      for (let i = 0; i + CFG.maxIssuesPerWindow < sends.length; i += 1) {
        expect((sends[i + CFG.maxIssuesPerWindow] as number) - (sends[i] as number), `seed ${seed}`).toBeGreaterThanOrEqual(CFG.issueWindowMs);
      }
    }
  });

  it("هر کد حداکثر یک‌بار پذیرفته می‌شود حتی با تکرارِ بی‌شمار", async () => {
    const h = makeHarness({ config: CFG });
    await h.service.requestOtp(PHONE);
    const code = h.sms.lastCode;
    let ok = 0;
    for (let i = 0; i < 50; i += 1) if ((await h.service.verifyOtp(PHONE, code)).ok) ok += 1;
    expect(ok).toBe(1);
  });

  it("ورودِ کامل پس از سپری‌شدنِ پنجره دوباره ممکن است", async () => {
    const h = makeHarness({ config: CFG });
    for (let i = 0; i < 3; i += 1) {
      await login(h);
      h.clock.advance(MIN);
    }
    expect((await h.service.requestOtp(PHONE)).ok).toBe(false);
    h.clock.advance(CFG.issueWindowMs);
    expect((await login(h)).token).toBeTruthy();
  });
});
