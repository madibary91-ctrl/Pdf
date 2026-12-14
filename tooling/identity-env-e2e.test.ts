/**
 * identity-env × identity × identity-http × identity-web × identity-ratelimit (ADR-0110): خروجیِ بارِ env باید **بی‌تغییر** به اعتبارسنج‌ها و
 * سازنده‌های واقعی برسد و کار کند. ماژول‌ها یکدیگر را import نمی‌کنند؛ این‌جا مجازِ تست است و همین فایل «ساختاری‌بودنِ» پورت‌ها را با tsc
 * و اجرا قفل می‌کند و برابریِ حدهای کپی‌شده را با منبعِ اصلی می‌سنجد.
 */
import { inspect } from "node:util";
import { describe, expect, expectTypeOf, it } from "vitest";
import { createClientIpResolver } from "../src/modules/identity-ratelimit";
import { createIdentityHttp, CSRF_HEADER, HTTP_LIMITS, resolveHttpConfig } from "../src/modules/identity-http";
import { checkCanonicalOrigin } from "../src/modules/identity-http/config";
import { createIdentityWeb } from "../src/modules/identity-web";
import { resolveIdentityConfig, SECRET_LIMITS } from "../src/modules/identity";
import { makeHarness, PHONE } from "../src/modules/identity/test-kit";
import { ENV_LIMITS, ENV_NAMES, resolveAuthEnv } from "../src/modules/identity-env";
import type { AuthEnvConfig } from "../src/modules/identity-env";
import { checkOrigin } from "../src/modules/identity-env/origin";
import { CSRF_SECRET, goodEnv, ORIGIN, SESSION_SECRET } from "../src/modules/identity-env/test-kit";

const N = ENV_NAMES;
const load = (over: Record<string, unknown> = {}): AuthEnvConfig => {
  const r = resolveAuthEnv(goodEnv(over));
  if (!r.ok) throw new Error(r.issues.join("|"));
  return r.value;
};

describe("identity-env × اعتبارسنج‌های واقعی", () => {
  it("حدهای کپی‌شده با منبعِ اصلی برابرند", () => {
    expect(ENV_LIMITS.secretMin).toBe(SECRET_LIMITS.minLength);
    expect(ENV_LIMITS.secretMax).toBe(SECRET_LIMITS.maxLength);
    expect(ENV_LIMITS.secretMin).toBe(HTTP_LIMITS.secretMin);
    expect(ENV_LIMITS.secretMax).toBe(HTTP_LIMITS.secretMax);
    expect(ENV_LIMITS.originsMax).toBe(HTTP_LIMITS.originsMax);
  });

  it("بازهٔ trustedProxies با identity-ratelimit یکی است (۱..۸)", () => {
    for (let n = 0; n <= 10; n++) {
      const mine = resolveAuthEnv(goodEnv({ [N.trustedProxies]: String(n) })).ok;
      const theirs = createClientIpResolver({ kind: "forwarded-for", trustedProxies: n }).ok;
      expect(mine, `n=${n}`).toBe(theirs);
    }
  });

  it("سرایندِ منبعِ IP: هر چه بپذیرم، identity-ratelimit هم می‌پذیرد؛ و ممنوع‌ها یکی‌اند", () => {
    const names = ["x-real-ip", "cf-connecting-ip", "true-client-ip", "a", "a-b-c", "x-forwarded-for", "forwarded", "via", "X-Real-IP", "1a", "a_b", "", "a".repeat(64), "a".repeat(65), "fly-client-ip"];
    for (const name of names) {
      const mine = resolveAuthEnv(goodEnv({ [N.trustedProxies]: undefined, [N.clientIpHeader]: name === "" ? "x" : name })).ok;
      const theirs = createClientIpResolver({ kind: "header", name: name === "" ? "x" : name }).ok;
      expect(mine, JSON.stringify(name)).toBe(theirs);
    }
  });

  it("خروجیِ معتبر ⇒ هر سه اعتبارسنجِ پایین‌دست می‌پذیرند و همان مقدار را برمی‌گردانند", () => {
    const v = load({ [N.cookieSameSite]: "Strict", [N.allowedOrigins]: "https://a.example.ir,https://b.example.ir:8443" });
    const id = resolveIdentityConfig(v.identity);
    expect(id.ok).toBe(true);
    const http = resolveHttpConfig(v.http);
    expect(http).toMatchObject({ ok: true, value: { csrfSecret: CSRF_SECRET, secure: true, sameSite: "Strict", allowedOrigins: ["https://a.example.ir", "https://b.example.ir:8443"] } });
    expect(createClientIpResolver(v.clientIp).ok).toBe(true);
  });

  it("برابریِ پذیرشِ مبدأ با identity-http روی پیکره (غیرسخت: دقیقاً برابر؛ سخت: زیرمجموعه)", () => {
    const corpus = [
      "https://app.example.ir", "https://a", "https://a.b.c.d", "https://app.example.ir:8443", "https://app.example.ir:443", "https://app.example.ir:0",
      "https://app.example.ir:65535", "https://app.example.ir:65536", "https://app.example.ir:08443", "https://app.example.ir/", "https://app.example.ir/x",
      "https://App.example.ir", "https://*.example.ir", "https://user@app.example.ir", "https://app.example.ir?x", "https://app.example.ir#x", "http://localhost",
      "http://localhost:3000", "http://localhost:80", "http://127.0.0.1:3000", "http://[::1]:3000", "http://app.example.ir", "http://127.0.0.2", "https://[::1]",
      "https://[2001:db8::1]", "HTTPS://app.example.ir", "ftp://app.example.ir", "app.example.ir", "", " ", "null", "https://", "https://.a", "https://a.", "https://-a.b",
      "https://a-.b", "https://a_b.c", "https://اپ.ir", "https://" + "a".repeat(63) + ".ir", "https://" + "a".repeat(64) + ".ir", "https://a b.ir", "https://a.ir:", "https://a.ir:abc",
    ];
    for (const secure of [true, false]) {
      for (const o of corpus) {
        const mine = checkOrigin(o, secure, false) === null;
        const theirs = checkCanonicalOrigin(o, secure) === null;
        expect(mine, `secure=${secure} ${JSON.stringify(o)}`).toBe(theirs);
        if (checkOrigin(o, secure, true) === null) expect(theirs, `strict ⇒ theirs ${JSON.stringify(o)}`).toBe(true);
      }
    }
  });

  it("util.inspect واقعیِ Node (تو در تو، عمق بی‌نهایت) رازها را نشان نمی‌دهد", () => {
    const r = resolveAuthEnv(goodEnv());
    if (!r.ok) throw new Error("x");
    for (const o of [r, r.value, r.value.http, r.value.identity, { wrapped: [r] }]) {
      for (const text of [inspect(o, { depth: null }), inspect(o, { showHidden: false, depth: 10, colors: true })]) {
        expect(text).not.toContain(SESSION_SECRET);
        expect(text).not.toContain(CSRF_SECRET);
      }
    }
  });

  it("شکلِ خروجی با پورت‌های واقعی هم‌خوان است (tsc)", () => {
    expectTypeOf<AuthEnvConfig["http"]>().toMatchTypeOf<{ csrfSecret: string; allowedOrigins: readonly string[]; secure: boolean; sameSite: "Lax" | "Strict" }>();
    expectTypeOf<AuthEnvConfig["clientIp"]>().toMatchTypeOf<Parameters<typeof createClientIpResolver>[0]>();
  });
});

describe("identity-env × ورودِ سرتاسری با پیکربندیِ برآمده از env", () => {
  const BASE = "https://app.example.ir";
  function setup(over: Record<string, unknown> = {}) {
    const cfg = load(over);
    const h = makeHarness({ config: { ...cfg.identity } });
    const core = createIdentityHttp({ config: cfg.http, identity: h.service, crypto: h.crypto, clock: h.clock });
    if (!core.ok) throw new Error(core.issues.join("|"));
    const web = createIdentityWeb({ http: core.value });
    if (!web.ok) throw new Error(web.issues.join("|"));
    const post = (path: string, body: unknown, extra: Record<string, string> = {}): Request =>
      new Request(`${BASE}${path}`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", ...extra }, body: JSON.stringify(body) });
    return { cfg, h, web: web.value, post };
  }

  it("ورودِ کامل با OTP؛ کوکیِ __Host-sid و CSRF از رازِ env", async () => {
    const s = setup();
    expect((await s.web.requestOtp(s.post("/api/auth/otp", { phone: PHONE }))).status).toBe(200);
    const code = s.h.sms.sent[0]?.code as string;
    const v = await s.web.verifyOtp(s.post("/api/auth/verify", { phone: PHONE, code }));
    expect(v.status).toBe(200);
    const sc = v.headers.getSetCookie();
    expect(sc[0]).toMatch(/^__Host-sid=[A-Za-z0-9_-]{43}; Max-Age=\d+; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
    const csrf = ((await v.json()) as { csrfToken: string }).csrfToken;
    const cookie = (sc[0] as string).split("; ")[0] as string;
    const ok = await s.web.authenticate(s.post("/api/x", {}, { cookie, [CSRF_HEADER]: csrf }));
    expect(ok.ok).toBe(true);
  });

  it("Originِ بیرون از AUTH_ALLOWED_ORIGINS رد می‌شود", async () => {
    const s = setup();
    const res = await s.web.requestOtp(s.post("/api/auth/otp", { phone: PHONE }, { origin: "https://evil.example.ir" }));
    expect(res.status).toBe(403);
    expect(s.h.sms.sent).toHaveLength(0);
  });

  it("رازِ CSRFِ env واقعاً به کار می‌رود: دو رازِ متفاوت، دو نشانهٔ متفاوت برای نشستِ یکسان", async () => {
    const tokens: string[] = [];
    for (const secret of [CSRF_SECRET, "Zk3-Wq8Lm1Xv5Rn9Td2Hy7Bc4Fg6Js0PaUeIoNtYhVb"]) {
      const s = setup({ [N.csrfSecret]: secret });
      await s.web.requestOtp(s.post("/api/auth/otp", { phone: PHONE }));
      const v = await s.web.verifyOtp(s.post("/api/auth/verify", { phone: PHONE, code: s.h.sms.sent[0]?.code }));
      tokens.push(((await v.json()) as { csrfToken: string }).csrfToken);
    }
    expect(tokens[0]).not.toBe(tokens[1]);
  });

  it("رازِ نشستِ env واقعاً به کار می‌رود: کدِ صادرشده با یک راز، با رازِ دیگر (روی همان ذخیره) تأیید نمی‌شود", async () => {
    const a = setup();
    const issued = await a.h.service.requestOtp(PHONE);
    expect(issued.ok).toBe(true);
    const code = a.h.sms.sent[0]?.code as string;
    const other = load({ [N.sessionSecret]: "Hn8-Pq2Dv7Ks4Wm1Zx9Lc3Rt6Yb5Fg0JaUeIoNtYhVb" });
    const wrong = makeHarness({ config: { ...other.identity }, store: a.h.store });
    const bad = await wrong.service.verifyOtp(PHONE, code);
    expect(bad.ok).toBe(false);
    const same = makeHarness({ config: { ...a.cfg.identity }, store: a.h.store });
    const good = await same.service.verifyOtp(PHONE, code);
    expect(good.ok).toBe(true);
  });

  it("منبعِ IPِ env ⇒ کلیدِ کلاینتِ نرمال‌شده", () => {
    const hdr = createClientIpResolver(load({ [N.trustedProxies]: undefined, [N.clientIpHeader]: "x-real-ip" }).clientIp);
    if (!hdr.ok) throw new Error("x");
    expect(hdr.value({ get: (n) => (n === "x-real-ip" ? "203.0.113.9" : null) })).toBe("v4:203.0.113.9");
    const xff = createClientIpResolver(load({ [N.trustedProxies]: "2" }).clientIp);
    if (!xff.ok) throw new Error("x");
    expect(xff.value({ get: (n) => (n === "x-forwarded-for" ? "6.6.6.6, 203.0.113.9, 10.0.0.1" : null) })).toBe("v4:203.0.113.9");
    expect(xff.value({ get: () => null })).toBeNull();
  });

  it("پیکربندیِ ناقص هرگز سازهٔ کار نمی‌شود: env خراب ⇒ هیچ پیکربندی‌ای برای createIdentityHttp ساخته نمی‌شود", () => {
    const r = resolveAuthEnv(goodEnv({ [N.csrfSecret]: undefined }));
    expect(r.ok).toBe(false);
    expect("value" in r).toBe(false);
  });
});
