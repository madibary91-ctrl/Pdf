/**
 * سرتاسریِ identity-root (ADR-0111) روی **سازنده‌های واقعی**: بارِ env (identity-env) ← ذخیره (حافظه و PostgreSQL واقعی) ←
 * سرویسِ هویت ← هستهٔ HTTP ← آداپتورِ وب. ماژول‌ها یکدیگر را import نمی‌کنند؛ این‌جا مجازِ تست است و همین فایل
 * «ساختاری‌بودنِ» پورت‌های ریشه را با tsc قفل می‌کند.
 */
import { describe, expect, expectTypeOf, it } from "vitest";
import { createIdentityService } from "../src/modules/identity";
import { createMemoryIdentityStore } from "../src/modules/identity/memory-store";
import { createNodeCrypto, systemClock } from "../src/modules/identity/system";
import { PHONE } from "../src/modules/identity/test-kit";
import { createIdentityHttp, CSRF_HEADER } from "../src/modules/identity-http";
import { createIdentityWeb } from "../src/modules/identity-web";
import { resolveAuthEnv } from "../src/modules/identity-env";
import { CSRF_SECRET, goodEnv, ORIGIN, SESSION_SECRET } from "../src/modules/identity-env/test-kit";
import { createIdentityRoot, createUnavailableSms } from "../src/modules/identity-root";
import type { IdentityRoot } from "../src/modules/identity-root";
import { dbDescribe, openPgIdentityStore } from "../src/modules/identity-store-pg/test-db";

const BASE = "https://app.example.ir";

type Sent = { phone: string; code: string; ttlSeconds: number };
function recordingSms(sent: Sent[]) {
  return { sendOtp: async (i: Sent): Promise<{ ok: boolean }> => (sent.push(i), { ok: true }) };
}

function realRoot(opts: { env?: Record<string, unknown>; store?: () => unknown; sms?: { sendOtp: (i: Sent) => Promise<{ ok: boolean }> }; events?: unknown[] } = {}) {
  const memory = createMemoryIdentityStore();
  const r = createIdentityRoot({
    readEnv: () => opts.env ?? goodEnv(),
    resolveEnv: resolveAuthEnv,
    openStore: (opts.store as () => never) ?? (() => memory),
    sms: opts.sms ?? createUnavailableSms(),
    crypto: createNodeCrypto(),
    clock: systemClock,
    factories: { identity: createIdentityService, http: createIdentityHttp, web: createIdentityWeb },
    ...(opts.events ? { onEvent: (e: unknown) => void opts.events?.push(e) } : {}),
  });
  if (!r.ok) throw new Error(r.issues.join("|"));
  return { root: r.value, memory };
}

const post = (path: string, body: unknown, extra: Record<string, string> = {}): Request =>
  new Request(`${BASE}${path}`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", ...extra }, body: JSON.stringify(body) });

async function login(root: IdentityRoot<never, never>, sent: Sent[]) {
  expect((await root.handlers.requestOtp(post("/api/auth/otp", { phone: PHONE }))).status).toBe(200);
  const code = sent[sent.length - 1]?.code as string;
  const v = await root.handlers.verifyOtp(post("/api/auth/verify", { phone: PHONE, code }));
  expect(v.status).toBe(200);
  const cookie = (v.headers.getSetCookie()[0] as string).split("; ")[0] as string;
  const csrf = ((await v.json()) as { csrfToken: string }).csrfToken;
  return { cookie, csrf };
}

describe("identity-root × سازنده‌های واقعی (حافظه)", () => {
  it("ورودِ کامل با OTP، نشست، authenticate و خروج از ریشه (پیکربندی از env)", async () => {
    const sent: Sent[] = [];
    const { root } = realRoot({ sms: recordingSms(sent) });
    const { cookie, csrf } = await login(root as never, sent);
    const sess = await root.handlers.session(new Request(`${BASE}/api/auth/session`, { headers: { cookie } }));
    expect(sess.status).toBe(200);
    const a = await root.authenticate(post("/api/x", {}, { cookie, [CSRF_HEADER]: csrf }));
    expect(a.ok).toBe(true);
    const out = await root.handlers.logout(post("/api/auth/logout", {}, { cookie, [CSRF_HEADER]: csrf }));
    expect(out.status).toBe(200);
    const after = await root.handlers.session(new Request(`${BASE}/api/auth/session`, { headers: { cookie } }));
    expect(after.status).toBe(401);
  });

  it("clientIp خروجیِ ریشه همان منبعِ env است (و رازها از خروجی بیرون نمی‌آیند)", async () => {
    const { root } = realRoot();
    const r = await root.get();
    expect(r.ok && r.value.clientIp).toEqual({ kind: "forwarded-for", trustedProxies: 1 });
    const text = JSON.stringify(r);
    expect(text).not.toContain(SESSION_SECRET);
    expect(text).not.toContain(CSRF_SECRET);
  });

  it("پیامکِ شکست‌بسته: requestOtp موفق نمی‌شود، کوکی نمی‌دهد و شماره/کد بازتاب نمی‌شود", async () => {
    const { root, memory } = realRoot({ sms: createUnavailableSms() });
    const res = await root.handlers.requestOtp(post("/api/auth/otp", { phone: PHONE }));
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(res.headers.getSetCookie()).toEqual([]);
    const text = await res.text();
    expect(text).not.toContain(PHONE);
    expect(text).not.toMatch(/\b\d{6}\b/);
    expect(memory.snapshot().sessions).toBe(0);
  });

  it("پیامکِ شکست‌بسته: هیچ کدِ تلاش‌شده‌ای بعداً پذیرفته نمی‌شود", async () => {
    const { root } = realRoot({ sms: createUnavailableSms() });
    await root.handlers.requestOtp(post("/api/auth/otp", { phone: PHONE }));
    for (const code of ["000000", "123456", "111111"]) {
      const v = await root.handlers.verifyOtp(post("/api/auth/verify", { phone: PHONE, code }));
      expect(v.status).not.toBe(200);
      expect(v.headers.getSetCookie()).toEqual([]);
    }
  });

  it.each([
    ["رازِ نشست نبود", { AUTH_SESSION_SECRET: undefined }],
    ["رازِ CSRF نبود", { AUTH_CSRF_SECRET: undefined }],
    ["مبدأ نبود", { AUTH_ALLOWED_ORIGINS: undefined }],
    ["منبعِ IP نبود", { AUTH_TRUSTED_PROXIES: undefined }],
    ["رازِ نمونه", { AUTH_SESSION_SECRET: "changeme-changeme-changeme-changeme" }],
    ["AUTH_ی ناشناخته", { AUTH_SESION_SECRET: "x" }],
  ])("env ناسالم (%s) ⇒ هر دستگیره ۵۰۳، ذخیره هرگز باز نمی‌شود", async (_n, over) => {
    let opened = 0;
    const events: unknown[] = [];
    const { root } = realRoot({ env: goodEnv(over), store: () => (opened++, {}), events });
    for (const h of [root.handlers.requestOtp, root.handlers.verifyOtp, root.handlers.session, root.handlers.logout, root.handlers.logoutEverywhere]) {
      const res = await h(post("/api/auth/x", { phone: PHONE }));
      expect(res.status).toBe(503);
      expect(res.headers.getSetCookie()).toEqual([]);
      expect(await res.text()).not.toContain(SESSION_SECRET);
    }
    expect((await root.authenticate(post("/api/x", {}))).ok).toBe(false);
    expect(opened).toBe(0);
    expect(events).toEqual([{ type: "root.failed", stage: "env" }]);
    const r = await root.get();
    expect(r.ok === false && r.stage).toBe("env");
    expect(r.ok === false && r.issues.length).toBeGreaterThan(0);
    expect(JSON.stringify(r)).not.toContain(SESSION_SECRET);
  });

  it("خطای env فقط «NAME: جمله» است (همان خروجیِ resolveAuthEnv، بی‌مقدار)", async () => {
    const { root } = realRoot({ env: goodEnv({ AUTH_CSRF_SECRET: "aaaa" }) });
    const r = await root.get();
    expect(r.ok === false && r.issues.every((i) => /^AUTH_[A-Z_]+: /.test(i))).toBe(true);
    expect(JSON.stringify(r)).not.toContain("aaaa");
  });

  it("ذخیره‌ای که ناقص است ⇒ مرحلهٔ identity (سازندهٔ واقعی آن را رد می‌کند)", async () => {
    const { root } = realRoot({ store: () => ({ not: "a store" }) });
    const r = await root.get();
    expect(r.ok === false && r.stage).toBe("identity");
  });

  it("پیکربندیِ ناسازگارِ identity ⇒ شکست‌بسته (نه استثنا)", async () => {
    const bad = createIdentityRoot({
      readEnv: () => goodEnv(),
      resolveEnv: () => ({ ok: true as const, value: { identity: { secret: "short" }, http: { csrfSecret: CSRF_SECRET, allowedOrigins: [ORIGIN], secure: true, sameSite: "Lax" as const }, clientIp: { kind: "header" as const, name: "x-real-ip" } } }),
      openStore: () => createMemoryIdentityStore(),
      sms: createUnavailableSms(),
      crypto: createNodeCrypto(),
      clock: systemClock,
      factories: { identity: createIdentityService, http: createIdentityHttp, web: createIdentityWeb },
    });
    if (!bad.ok) throw new Error("x");
    const r = await bad.value.get();
    expect(r.ok === false && r.stage).toBe("identity");
  });

  it("پیکربندیِ HTTPِ ناسازگار ⇒ مرحلهٔ http", async () => {
    const bad = createIdentityRoot({
      readEnv: () => goodEnv(),
      resolveEnv: () => ({ ok: true as const, value: { identity: { secret: SESSION_SECRET }, http: { csrfSecret: "x" }, clientIp: { kind: "header" as const, name: "x-real-ip" } } }),
      openStore: () => createMemoryIdentityStore(),
      sms: createUnavailableSms(),
      crypto: createNodeCrypto(),
      clock: systemClock,
      factories: { identity: createIdentityService, http: createIdentityHttp, web: createIdentityWeb },
    });
    if (!bad.ok) throw new Error("x");
    const r = await bad.value.get();
    expect(r.ok === false && r.stage).toBe("http");
  });

  it("ریشهٔ واقعی تنبل است: ساختن آن به env/ذخیره دست نمی‌زند", () => {
    let touched = 0;
    const r = createIdentityRoot({
      readEnv: () => (touched++, {}),
      resolveEnv: resolveAuthEnv,
      openStore: () => (touched++, createMemoryIdentityStore()),
      sms: createUnavailableSms(),
      crypto: createNodeCrypto(),
      clock: systemClock,
      factories: { identity: createIdentityService, http: createIdentityHttp, web: createIdentityWeb },
    });
    expect(r.ok).toBe(true);
    expect(touched).toBe(0);
  });

  it("نوع‌ها: پورت‌های ساختاریِ ریشه با سازنده‌های واقعی هم‌خوان‌اند (tsc)", () => {
    expectTypeOf(createIdentityService).returns.toMatchTypeOf<{ ok: boolean }>();
    expectTypeOf(createIdentityWeb<unknown>).returns.toMatchTypeOf<{ ok: boolean }>();
    expectTypeOf(resolveAuthEnv).parameter(0).toBeUnknown();
  });
});

dbDescribe("identity-root × ذخیرهٔ PostgreSQL واقعی", () => {
  it("ورودِ کامل روی PG؛ نشست با «ریستارت» (ریشهٔ تازه روی همان پایگاه) معتبر می‌ماند", async () => {
    const t = await openPgIdentityStore();
    try {
      const sent: Sent[] = [];
      const mk = () => realRoot({ store: () => t.store, sms: recordingSms(sent) }).root;
      const first = mk();
      const { cookie, csrf } = await login(first as never, sent);
      const second = mk(); // فرایندِ تازه: هیچ حالتی جز پایگاه مشترک نیست
      const a = await second.authenticate(post("/api/x", {}, { cookie, [CSRF_HEADER]: csrf }));
      expect(a.ok).toBe(true);
      const rows = await t.raw("SELECT count(*)::int AS n FROM {{s}}.identity_sessions");
      expect(rows[0]?.["n"]).toBe(1);
      const hashes = await t.raw("SELECT token_hash FROM {{s}}.identity_sessions");
      expect(String(hashes[0]?.["token_hash"])).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(hashes)).not.toContain(cookie.split("=")[1] as string); // توکنِ خام ذخیره نمی‌شود
    } finally {
      await t.dispose();
    }
  });

  it("خروج روی PG نشست را برای ریشهٔ دیگر هم باطل می‌کند", async () => {
    const t = await openPgIdentityStore();
    try {
      const sent: Sent[] = [];
      const a = realRoot({ store: () => t.store, sms: recordingSms(sent) }).root;
      const b = realRoot({ store: () => t.store, sms: recordingSms(sent) }).root;
      const { cookie, csrf } = await login(a as never, sent);
      expect((await a.handlers.logout(post("/api/auth/logout", {}, { cookie, [CSRF_HEADER]: csrf }))).status).toBe(200);
      expect((await b.authenticate(post("/api/x", {}, { cookie, [CSRF_HEADER]: csrf }))).ok).toBe(false);
    } finally {
      await t.dispose();
    }
  });

  it("ذخیرهٔ PG که باز نمی‌شود ⇒ ۵۰۳ و پس از رفعِ خرابی (پس از TTL) بازیابی", async () => {
    const t = await openPgIdentityStore();
    try {
      let broken = true;
      let now = 1_000_000;
      const r = createIdentityRoot({
        readEnv: () => goodEnv(),
        resolveEnv: resolveAuthEnv,
        openStore: () => {
          if (broken) throw new Error("db down postgres://u:p@h/db");
          return t.store;
        },
        sms: createUnavailableSms(),
        crypto: createNodeCrypto(),
        clock: { now: () => now },
        factories: { identity: createIdentityService, http: createIdentityHttp, web: createIdentityWeb },
        failureTtlMs: 1000,
      });
      if (!r.ok) throw new Error("x");
      const res = await r.value.handlers.session(new Request(`${BASE}/api/auth/session`));
      expect(res.status).toBe(503);
      expect(await res.text()).not.toContain("postgres://");
      broken = false;
      now += 1000;
      expect((await r.value.handlers.session(new Request(`${BASE}/api/auth/session`))).status).toBe(401);
    } finally {
      await t.dispose();
    }
  });
});
