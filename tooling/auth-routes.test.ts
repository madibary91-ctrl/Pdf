/**
 * routeهای `src/app/api/auth/*` + تک‌نمونگیِ `src/server/auth.ts` (ADR-0112) **بی‌پایگاه**: envِ ناسالم ⇒ هر route ۵۰۳ ثابت،
 * پایگاه هرگز import/باز نمی‌شود، یک ساخت برای همهٔ routeها، و هیچ رازی در لاگ نیست.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTH_ROOT_GLOBAL_KEY } from "../src/server/auth";

const BASE = "https://app.example.ir";
const WEAK = "CANARY-weak-secret-value-7c1d";

type Mod = Record<string, unknown>;
const ROUTES: readonly [string, string, string][] = [
  ["otp", "POST", "requestOtp"],
  ["verify", "POST", "verifyOtp"],
  ["session", "GET", "session"],
  ["logout", "POST", "logout"],
  ["logout-everywhere", "POST", "logoutEverywhere"],
];

const saved: Record<string, string | undefined> = {};
const KEYS = ["AUTH_SESSION_SECRET", "AUTH_CSRF_SECRET", "AUTH_ALLOWED_ORIGINS", "AUTH_TRUSTED_PROXIES", "IDENTITY_PG_SCHEMA"];

beforeEach(() => {
  for (const k of KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  delete (globalThis as Record<string, unknown>)[AUTH_ROOT_GLOBAL_KEY];
});
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k] as string;
  }
  delete (globalThis as Record<string, unknown>)[AUTH_ROOT_GLOBAL_KEY];
  vi.restoreAllMocks();
});

const load = (dir: string): Promise<Mod> => import(`../src/app/api/auth/${dir}/route.ts`) as Promise<Mod>;
const call = (method: string, dir: string, fn: unknown): Promise<Response> =>
  (fn as (r: Request) => Promise<Response>)(
    new Request(`${BASE}/api/auth/${dir}`, method === "GET" ? { method } : { method, headers: { origin: BASE, "content-type": "application/json" }, body: "{}" }),
  );

describe("routeهای auth · شکلِ صادرات", () => {
  it.each(ROUTES)("%s: فقط %s (+dynamic/runtime)", async (dir, method) => {
    const mod = await load(dir);
    expect(Object.keys(mod).sort()).toEqual(["dynamic", "runtime", method].sort());
    expect(mod["dynamic"]).toBe("force-dynamic");
    expect(mod["runtime"]).toBe("nodejs");
    expect(typeof mod[method]).toBe("function");
  });
});

describe("routeهای auth · env ناسالم", () => {
  it("بدونِ هیچ AUTH_*: هر route ۵۰۳ ثابتِ بی‌کوکی؛ یک ساخت و یک لاگ برای هر پنج", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const [dir, method] of ROUTES) {
      const mod = await load(dir);
      const res = await call(method, dir, mod[method]);
      expect(res.status, dir).toBe(503);
      expect(res.headers.getSetCookie(), dir).toEqual([]);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.text()).toContain("AUTH_UNAVAILABLE");
    }
    expect(err.mock.calls.map((c) => JSON.parse(c[0] as string))).toEqual([{ scope: "auth", type: "root.failed", stage: "env" }]);
    expect((globalThis as Record<string, unknown>)[AUTH_ROOT_GLOBAL_KEY]).toBeTypeOf("object");
  });

  it("رازِ ضعیفِ canary نه در پاسخ می‌آید و نه در لاگ", async () => {
    process.env["AUTH_SESSION_SECRET"] = WEAK;
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const mod = await load("otp");
    const res = await call("POST", "otp", mod["POST"]);
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain(WEAK);
    expect(JSON.stringify(err.mock.calls)).not.toContain(WEAK);
  });

  it("پایگاه در مرحلهٔ env هرگز import نمی‌شود: بدونِ DATABASE_URL هم route می‌پرتابد نه می‌افتد", async () => {
    const saveUrl = process.env["DATABASE_URL"];
    delete process.env["DATABASE_URL"];
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const mod = await load("session");
      expect((await call("GET", "session", mod["GET"])).status).toBe(503);
    } finally {
      if (saveUrl !== undefined) process.env["DATABASE_URL"] = saveUrl;
    }
  });

  it("تک‌نمونگی: همان نمونهٔ globalThis در فراخوانی‌های بعدی و پس از بارگذاریِ دوبارهٔ ماژول (HMR/بستهٔ جدا) استفاده می‌شود", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const a = await load("otp");
    await call("POST", "otp", a["POST"]);
    const first = (globalThis as Record<string, unknown>)[AUTH_ROOT_GLOBAL_KEY];
    vi.resetModules();
    const b = await load("verify");
    await call("POST", "verify", b["POST"]);
    expect((globalThis as Record<string, unknown>)[AUTH_ROOT_GLOBAL_KEY]).toBe(first);
  });

  it("`authenticate` برای routeهای دیگر هرگز نمی‌پرتابد و ۵۰۳ می‌دهد", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { authenticate } = await import("../src/server/auth");
    const r = await authenticate(new Request(`${BASE}/api/x`));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.response.status).toBe(503);
  });
});
