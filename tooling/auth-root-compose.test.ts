/**
 * ریشهٔ ترکیبِ هویت (`src/server/auth-root.ts`، ADR-0112) روی سازنده‌های واقعی، **بی‌پایگاه**: ترتیبِ شکست‌بسته، نبودِ نشت در لاگ و پاسخ.
 * مسیرهای موفق روی PostgreSQL واقعی در `auth-root-pg.pg.test.ts` است.
 */
import { describe, expect, it } from "vitest";
import { createAuthRoot, IDENTITY_SCHEMA_ENV, unavailableResponse } from "../src/server/auth-root";
import type { AuthDatabase, AuthLogEvent } from "../src/server/auth-root";
import { goodEnv, SESSION_SECRET, CSRF_SECRET, ORIGIN } from "../src/modules/identity-env/test-kit";

const BASE = "https://app.example.ir";
const CANARY = "CANARY-pg-error-text-9f3a";

const post = (path: string, body: unknown = {}): Request =>
  new Request(`${BASE}${path}`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(body) });

function make(over: { env?: Record<string, unknown>; db?: () => Promise<AuthDatabase> } = {}) {
  const logs: AuthLogEvent[] = [];
  let opened = 0;
  const r = createAuthRoot({
    readEnv: () => over.env ?? goodEnv(),
    openDatabase:
      over.db ??
      (async () => {
        opened++;
        throw new Error(CANARY);
      }),
    log: (e) => void logs.push(e),
  });
  if (!r.ok) throw new Error(r.issues.join("|"));
  return { root: r.value, logs, opened: () => opened };
}

async function allHandlers(root: ReturnType<typeof make>["root"]): Promise<Response[]> {
  const h = root.handlers;
  return [await h.requestOtp(post("/api/auth/otp", { phone: "09123456789" })), await h.verifyOtp(post("/api/auth/verify", { phone: "09123456789", code: "123456" })), await h.session(new Request(`${BASE}/api/auth/session`)), await h.logout(post("/api/auth/logout")), await h.logoutEverywhere(post("/api/auth/logout-everywhere"))];
}

describe("createAuthRoot · env ناسالم ⇒ پایگاه هرگز باز نمی‌شود", () => {
  it.each([
    ["رازِ نشست نبود", { AUTH_SESSION_SECRET: undefined }],
    ["رازِ CSRF نبود", { AUTH_CSRF_SECRET: undefined }],
    ["مبدأ نبود", { AUTH_ALLOWED_ORIGINS: undefined }],
    ["منبعِ IP نبود", { AUTH_TRUSTED_PROXIES: undefined }],
    ["رازِ نمونه", { AUTH_SESSION_SECRET: "changeme-changeme-changeme-changeme" }],
    ["AUTH_ی ناشناخته", { AUTH_SESION_SECRET: "x" }],
  ])("%s", async (_n, over) => {
    const k = make({ env: goodEnv(over) });
    for (const res of await allHandlers(k.root)) {
      expect(res.status).toBe(503);
      expect(res.headers.getSetCookie()).toEqual([]);
      const text = await res.text();
      expect(text).toContain("AUTH_UNAVAILABLE");
      expect(text).not.toContain(SESSION_SECRET);
    }
    expect(k.opened()).toBe(0);
    expect(k.logs).toEqual([{ scope: "auth", type: "root.failed", stage: "env" }]);
  });

  it("env کاملاً خالی/نامعتبر (`undefined`، `null`، رشته) ⇒ شکست‌بسته", async () => {
    for (const env of [undefined, null, "x", 5]) {
      const r = createAuthRoot({ readEnv: () => env, openDatabase: async () => (await Promise.reject(new Error(CANARY))) as never, log: () => undefined });
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      const got = await r.value.get();
      expect(got.ok).toBe(false);
      expect(got.ok === false && got.stage).toBe("env");
    }
  });
});

describe("createAuthRoot · شکستِ ذخیره (مرحلهٔ store)", () => {
  it("پایگاهِ ناموجود (متنِ خطا حاوی canary) ⇒ ۵۰۳ ثابت و هیچ نشتی در پاسخ/لاگ/وضعیت", async () => {
    const k = make();
    for (const res of await allHandlers(k.root)) {
      expect(res.status).toBe(503);
      expect(res.headers.getSetCookie()).toEqual([]);
      expect(await res.text()).not.toContain(CANARY);
    }
    expect(k.opened()).toBe(1); // تک‌پرواز و شکست حفظ‌شده: پنج دستگیره ⇒ یک تلاش
    expect(k.logs).toEqual([{ scope: "auth", type: "root.failed", stage: "store" }]);
    expect(JSON.stringify(k.logs)).not.toContain(CANARY);
    const got = await k.root.get();
    expect(JSON.stringify(got)).not.toContain(CANARY);
    expect(k.root.status()).toEqual({ state: "failed", stage: "store" });
  });

  it("نامِ شِمای نامعتبر در env ⇒ store؛ هیچ SQLی اجرا نمی‌شود", async () => {
    let executed = 0;
    const db = {
      execute: async () => (executed++, { rows: [] }),
      transaction: async () => (executed++, undefined),
    } as unknown as AuthDatabase;
    const k = make({ env: goodEnv({ [IDENTITY_SCHEMA_ENV]: 'bad"; DROP SCHEMA public; --' }), db: async () => db });
    const got = await k.root.get();
    expect(got.ok === false && got.stage).toBe("store");
    expect(executed).toBe(0);
    expect(JSON.stringify(k.logs)).not.toContain("DROP");
  });

  it("پایگاهی که هر پرسوجویش می‌پرتابد (متنِ canary) ⇒ store، بی‌نشت", async () => {
    const boom = async (): Promise<never> => {
      throw new Error(CANARY);
    };
    const db = { execute: boom, transaction: boom } as unknown as AuthDatabase;
    const k = make({ db: async () => db });
    const res = (await allHandlers(k.root))[0] as Response;
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain(CANARY);
    expect(JSON.stringify(k.logs)).not.toContain(CANARY);
    expect(k.logs).toEqual([{ scope: "auth", type: "root.failed", stage: "store" }]);
  });

  it("`status()` که «آماده نیست» می‌گوید (db ساختگیِ بی‌جدول) ⇒ store، نه کارِ نیمه‌بسته", async () => {
    const db = { execute: async () => ({ rows: [] }), transaction: async (run: (tx: unknown) => Promise<unknown>) => run({ execute: async () => ({ rows: [] }) }) } as unknown as AuthDatabase;
    const k = make({ db: async () => db });
    const got = await k.root.get();
    expect(got.ok).toBe(false);
    expect(got.ok === false && got.stage).toBe("store");
  });
});

describe("createAuthRoot · سایر قواعد", () => {
  it("بی‌هیچ فراخوانی هیچ پورتی صدا زده نمی‌شود (تنبل)", () => {
    let reads = 0;
    let opens = 0;
    const r = createAuthRoot({ readEnv: () => (reads++, goodEnv()), openDatabase: async () => (opens++, ({}) as AuthDatabase) });
    expect(r.ok).toBe(true);
    expect([reads, opens]).toEqual([0, 0]);
  });

  it("`unavailableResponse` بازصادر همان ۵۰۳ ثابتِ ریشه است: بی‌کوکی و بی‌بدنهٔ علت", async () => {
    const res = unavailableResponse(30);
    expect(res.status).toBe(503);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(res.headers.get("retry-after")).toBe("30");
    expect(await res.text()).not.toContain(CSRF_SECRET);
  });
});
