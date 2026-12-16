/**
 * ریشهٔ ترکیبِ هویت (ADR-0112) روی **PostgreSQL واقعی**: ورودِ کامل، «ریستارتِ» ریشهٔ تازه روی همان پایگاه، ذخیرهٔ مهاجرت‌نشده/شِمای ناموجود
 * ⇒ ۵۰۳ و بازیابی پس از مهاجرت (بی‌ریستارت). شِمای هر اجرا یک‌بارمصرف است (`identity_test_*`).
 */
import { afterEach, expect, it } from "vitest";
import { createAuthRoot, IDENTITY_SCHEMA_ENV } from "../src/server/auth-root";
import type { AuthLogEvent } from "../src/server/auth-root";
import { goodEnv, ORIGIN } from "../src/modules/identity-env/test-kit";
import { PHONE } from "../src/modules/identity/test-kit";
import { CSRF_HEADER } from "../src/modules/identity-http";
import { dbDescribe, newSchemaName, openPgIdentityStore } from "../src/modules/identity-store-pg/test-db";
import type { TestIdentityStore } from "../src/modules/identity-store-pg/test-db";

const BASE = "https://app.example.ir";
type Sent = { phone: string; code: string; ttlSeconds: number };

const post = (path: string, body: unknown, extra: Record<string, string> = {}): Request =>
  new Request(`${BASE}${path}`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", ...extra }, body: JSON.stringify(body) });

const open: TestIdentityStore[] = [];
afterEach(async () => {
  while (open.length) await (open.pop() as TestIdentityStore).dispose();
});
async function pg(o: Parameters<typeof openPgIdentityStore>[0] = {}): Promise<TestIdentityStore> {
  const t = await openPgIdentityStore(o);
  open.push(t);
  return t;
}

function rootOn(t: TestIdentityStore, schema: string, extra: { failureTtlMs?: number } = {}) {
  const sent: Sent[] = [];
  const logs: AuthLogEvent[] = [];
  const r = createAuthRoot({
    readEnv: () => goodEnv({ [IDENTITY_SCHEMA_ENV]: schema }),
    openDatabase: async () => t.db,
    sms: { sendOtp: async (i) => (sent.push(i), { ok: true }) },
    log: (e) => void logs.push(e),
    ...extra,
  });
  if (!r.ok) throw new Error(r.issues.join("|"));
  return { root: r.value, sent, logs };
}

dbDescribe("auth-root × PostgreSQL واقعی", () => {
  it("ورودِ کامل: otp ← verify ← session ← authenticate ← logout؛ لاگ بی‌نشت", async () => {
    const t = await pg();
    const { root, sent, logs } = rootOn(t, t.schema);
    expect((await root.handlers.requestOtp(post("/api/auth/otp", { phone: PHONE }))).status).toBe(200);
    const code = sent[sent.length - 1]?.code as string;
    const v = await root.handlers.verifyOtp(post("/api/auth/verify", { phone: PHONE, code }));
    expect(v.status).toBe(200);
    const cookie = (v.headers.getSetCookie()[0] as string).split("; ")[0] as string;
    const csrf = ((await v.json()) as { csrfToken: string }).csrfToken;
    expect((await root.handlers.session(new Request(`${BASE}/api/auth/session`, { headers: { cookie } }))).status).toBe(200);
    expect((await root.authenticate(post("/api/x", {}, { cookie, [CSRF_HEADER]: csrf }))).ok).toBe(true);
    expect((await root.handlers.logout(post("/api/auth/logout", {}, { cookie, [CSRF_HEADER]: csrf }))).status).toBe(200);
    expect((await root.handlers.session(new Request(`${BASE}/api/auth/session`, { headers: { cookie } }))).status).toBe(401);
    const logText = JSON.stringify(logs);
    expect(logText).not.toContain(PHONE);
    expect(logText).not.toContain(code);
    expect(logText).not.toContain(cookie.split("=")[1] as string);
    expect(logs.every((e) => e.scope === "auth" && Object.keys(e).every((k) => ["scope", "type", "stage", "source", "code"].includes(k)))).toBe(true);
    expect(logs.some((e) => e.type === "root.built")).toBe(true);
  });

  it("«ریستارت»: ریشهٔ تازه روی همان پایگاه نشستِ پیشین را می‌شناسد", async () => {
    const t = await pg();
    const a = rootOn(t, t.schema);
    await a.root.handlers.requestOtp(post("/api/auth/otp", { phone: PHONE }));
    const v = await a.root.handlers.verifyOtp(post("/api/auth/verify", { phone: PHONE, code: a.sent[0]?.code as string }));
    const cookie = (v.headers.getSetCookie()[0] as string).split("; ")[0] as string;
    const b = rootOn(t, t.schema);
    expect((await b.root.handlers.session(new Request(`${BASE}/api/auth/session`, { headers: { cookie } }))).status).toBe(200);
  });

  it("شِمای مهاجرت‌نشده ⇒ ۵۰۳ (store) بی‌کوکی؛ پس از مهاجرت و گذشتِ TTL بی‌ریستارت بازیابی می‌شود", async () => {
    const t = await pg({ migrate: false });
    const { root, sent, logs } = rootOn(t, t.schema, { failureTtlMs: 1000 });
    const res = await root.handlers.requestOtp(post("/api/auth/otp", { phone: PHONE }));
    expect(res.status).toBe(503);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(sent).toEqual([]);
    expect(logs).toEqual([{ scope: "auth", type: "root.failed", stage: "store" }]);
    expect((await t.store.migrate()).ok).toBe(true);
    await new Promise((r) => setTimeout(r, 1200));
    expect((await root.handlers.requestOtp(post("/api/auth/otp", { phone: PHONE }))).status).toBe(200);
    expect(sent.length).toBe(1);
  });

  it("شِمای ناموجود ⇒ ۵۰۳ (store)", async () => {
    const t = await pg();
    const { root, sent } = rootOn(t, newSchemaName());
    expect((await root.handlers.requestOtp(post("/api/auth/otp", { phone: PHONE }))).status).toBe(503);
    expect(sent).toEqual([]);
    const got = await root.get();
    expect(got.ok === false && got.stage).toBe("store");
  });

  it("پیامکِ پیش‌فرض (ناموجود) روی پایگاهِ سالم: otp ⇒ ≥۵۰۰ بی‌کوکی و هیچ کدی بازتاب نمی‌شود", async () => {
    const t = await pg();
    const r = createAuthRoot({ readEnv: () => goodEnv({ [IDENTITY_SCHEMA_ENV]: t.schema }), openDatabase: async () => t.db });
    if (!r.ok) throw new Error("root");
    const res = await r.value.handlers.requestOtp(post("/api/auth/otp", { phone: PHONE }));
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(res.headers.getSetCookie()).toEqual([]);
    const text = await res.text();
    expect(text).not.toContain(PHONE);
    expect(text).not.toMatch(/\b\d{6}\b/);
  });
});
