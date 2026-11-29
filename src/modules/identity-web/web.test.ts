import { describe, expect, it, vi } from "vitest";
import { BODY_LIMITS, createIdentityWeb } from "./web";
import { countingStream, enc, fakeRequest, jsonHeaders, okResponse, ORIGIN, postJson, rig, stubCore, URL_OTP } from "./test-kit";
import type { CoreHttp } from "./types";

const COOKIE_A = "__Host-sid=" + "A".repeat(43) + "; Max-Age=60; Path=/; HttpOnly; Secure; SameSite=Lax";
const get = (headers: Record<string, string> = {}): Request => new Request("https://app.example.test/api/auth/session", { method: "GET", headers });
const arg = (fn: unknown, call = 0): { method: string; headers: Headers; body?: unknown } => (fn as ReturnType<typeof vi.fn>).mock.calls[call]?.[0];

describe("createIdentityWeb · اعتبارسنجیِ گزینه‌ها", () => {
  const core = stubCore() as unknown as CoreHttp;
  it("گزینهٔ معتبر ⇒ ok و نتیجه یخ‌زده", () => {
    const r = createIdentityWeb({ http: core });
    expect(r.ok).toBe(true);
    if (r.ok) expect(Object.isFrozen(r.value)).toBe(true);
  });

  it.each([null, undefined, 1, "x", []])("ورودیِ غیرشیء %j ⇒ ok:false", (v) => {
    expect(createIdentityWeb(v as never).ok).toBe(false);
  });

  it.each([
    ["http نبود", {}],
    ["http ناقص", { http: { requestOtp() {} } }],
    ["http بی‌cookieName", { http: { ...stubCore(), cookieName: undefined } }],
    ["کلیدِ ناشناخته", { http: core, extra: 1 }],
    ["maxBodyBytes کوچک", { http: core, maxBodyBytes: BODY_LIMITS.min - 1 }],
    ["maxBodyBytes بزرگ", { http: core, maxBodyBytes: BODY_LIMITS.max + 1 }],
    ["maxBodyBytes اعشاری", { http: core, maxBodyBytes: 1000.5 }],
    ["maxBodyBytes رشته", { http: core, maxBodyBytes: "1024" }],
    ["maxBodyBytes NaN", { http: core, maxBodyBytes: Number.NaN }],
    ["maxBodyBytes null", { http: core, maxBodyBytes: null }],
    ["tenantOf غیرتابع", { http: core, tenantOf: "x" }],
    ["onEvent غیرتابع", { http: core, onEvent: 5 }],
  ])("%s ⇒ ok:false با دلیلِ فارسی", (_n, opts) => {
    const r = createIdentityWeb(opts as never);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.length).toBeGreaterThan(0);
  });

  it("کرانه‌های maxBodyBytes پذیرفته می‌شوند", () => {
    expect(createIdentityWeb({ http: core, maxBodyBytes: BODY_LIMITS.min }).ok).toBe(true);
    expect(createIdentityWeb({ http: core, maxBodyBytes: BODY_LIMITS.max }).ok).toBe(true);
  });

  it("کلیدِ ناشناخته در issues بریده می‌شود (نشتِ ورودیِ بلند نیست)", () => {
    const r = createIdentityWeb({ http: core, ["x".repeat(500)]: 1 } as never);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.join("").length).toBeLessThan(200);
  });
});

describe("مسیرهای بدنه‌دار · requestOtp / verifyOtp", () => {
  it.each(["requestOtp", "verifyOtp"] as const)("%s: بدنهٔ پارس‌شده را با متد و سرایندها به هسته می‌دهد", async (name) => {
    const { web, core } = rig();
    const res = await web[name](postJson('{"phone":"0912","code":"123456"}', jsonHeaders({ cookie: "k=v" })));
    expect(res.status).toBe(200);
    const a = arg(core[name]);
    expect(a.method).toBe("POST");
    expect(a.body).toEqual({ phone: "0912", code: "123456" });
    expect(a.headers.get("origin")).toBe(ORIGIN);
    expect(a.headers.get("cookie")).toBe("k=v");
    expect(core[name]).toHaveBeenCalledTimes(1);
  });

  it("پاسخِ هسته با وضعیت و سرایند و کوکی‌ها عیناً برمی‌گردد", async () => {
    const core = stubCore();
    core.verifyOtp.mockResolvedValue(okResponse({ status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }, setCookie: [COOKIE_A, "x=y; Path=/"], body: { ok: true, csrfToken: "t" } }));
    const { web } = rig({}, core);
    const res = await web.verifyOtp(postJson("{}"));
    expect(res.headers.getSetCookie()).toEqual([COOKIE_A, "x=y; Path=/"]);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true, csrfToken: "t" });
  });

  it("خطای هسته (۴۰۳ Origin) بی‌تغییر می‌گذرد", async () => {
    const core = stubCore();
    core.requestOtp.mockResolvedValue(okResponse({ status: 403, body: { ok: false, error: { code: "ORIGIN_REJECTED" } } }));
    const res = await rig({}, core).web.requestOtp(postJson("{}"));
    expect(res.status).toBe(403);
  });

  describe("بدنه فقط برای POST با Origin و Content-Type خوانده می‌شود (ترتیبِ ADR-0096 حفظ)", () => {
    const cases: [string, () => Request][] = [
      ["بی‌Origin", () => postJson('{"phone":"1"}', { "content-type": "application/json" })],
      ["بی‌Content-Type", () => new Request(URL_OTP, { method: "POST", headers: { origin: ORIGIN }, body: new Uint8Array(enc('{"phone":"1"}')) })],
      ["متدِ PUT", () => new Request(URL_OTP, { method: "PUT", headers: jsonHeaders(), body: '{"phone":"1"}' })],
      ["متدِ GET", () => new Request(URL_OTP, { method: "GET", headers: jsonHeaders() })],
    ];
    it.each(cases)("%s ⇒ بدنه خوانده نمی‌شود و هسته با body=undefined تصمیم می‌گیرد", async (_n, make) => {
      const { web, core } = rig();
      const req = make();
      await web.requestOtp(req);
      expect("body" in arg(core.requestOtp)).toBe(false);
      expect(req.bodyUsed).toBe(false);
    });

    it("متدِ حروفِ کوچکِ سفارشی (post) خوانده نمی‌شود (برابریِ دقیق با POST)", async () => {
      const s = countingStream([enc("{}")]);
      const { web, core } = rig();
      await web.requestOtp(fakeRequest({ method: "post", headers: jsonHeaders(), body: s.stream }));
      expect(s.reads()).toBe(0);
      expect("body" in arg(core.requestOtp)).toBe(false);
    });

    it("بدنهٔ عظیم بدون Origin ⇒ ۴۱۳ نه؛ هسته تصمیم می‌گیرد و جریان لمس نمی‌شود", async () => {
      const s = countingStream([enc("x".repeat(100_000))]);
      const { web, core, events } = rig();
      await web.requestOtp(fakeRequest({ headers: { "content-type": "application/json", "content-length": "100000" }, body: s.stream }));
      expect(s.reads()).toBe(0);
      expect(core.requestOtp).toHaveBeenCalledTimes(1);
      expect(events).toEqual([]);
    });
  });

  describe("سقفِ بدنه ⇒ ۴۱۳ بی‌فراخوانیِ هسته", () => {
    it("Content-Length بزرگ", async () => {
      const s = countingStream([enc("{}")]);
      const { web, core, events } = rig();
      const res = await web.verifyOtp(fakeRequest({ headers: jsonHeaders({ "content-length": "5000" }), body: s.stream }));
      expect(res.status).toBe(413);
      expect(core.verifyOtp).not.toHaveBeenCalled();
      expect(s.reads()).toBe(0);
      expect(events).toEqual([{ type: "web.body-too-large" }]);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("PAYLOAD_TOO_LARGE");
    });

    it("جریانِ chunked بی‌Content-Length و لغوِ جریان", async () => {
      const s = countingStream([enc("{"), enc(" ".repeat(600)), enc(" ".repeat(600)), enc("}")]);
      const { web, core } = rig({ maxBodyBytes: 1024 });
      const res = await web.requestOtp(fakeRequest({ headers: jsonHeaders(), body: s.stream }));
      expect(res.status).toBe(413);
      expect(core.requestOtp).not.toHaveBeenCalled();
      expect(s.cancelled()).toBe(true);
    });

    it("پیش‌فرض ۱۰۲۴ و سقفِ سفارشی رعایت می‌شود", async () => {
      const big = JSON.stringify({ phone: "1", pad: "x".repeat(300) });
      expect((await rig().web.requestOtp(postJson(big))).status).toBe(200);
      expect((await rig({ maxBodyBytes: 128 }).web.requestOtp(postJson(big))).status).toBe(413);
    });

    it("پاسخِ ۴۱۳ کوکی ندارد و سرایندهای امن دارد", async () => {
      const res = await rig({ maxBodyBytes: 128 }).web.requestOtp(postJson("x".repeat(200)));
      expect(res.headers.getSetCookie()).toEqual([]);
      expect(res.headers.get("cache-control")).toBe("no-store");
    });
  });

  describe("بدنهٔ ناپارس‌پذیر ⇒ هسته با body=undefined (همان ۴۰۰ِ هسته)", () => {
    it.each(["{", "", "not json", "\u00ef\u00bb\u00bf{}"])("%j", async (text) => {
      const { web, core } = rig();
      await web.requestOtp(postJson(text));
      expect(core.requestOtp).toHaveBeenCalledTimes(1);
      expect("body" in arg(core.requestOtp)).toBe(false);
    });

    it("JSON-ی که شیء نیست به هسته می‌رسد تا خودش رد کند", async () => {
      const { web, core } = rig();
      await web.requestOtp(postJson("[1]"));
      expect(arg(core.requestOtp).body).toEqual([1]);
    });

    it("جریانِ خراب ⇒ رویدادِ web.body-unreadable و بی‌پرتاب", async () => {
      const bad = new ReadableStream<Uint8Array>({ pull(c) { c.error(new Error("SECRET")); } });
      const { web, events } = rig();
      const res = await web.requestOtp(fakeRequest({ headers: jsonHeaders(), body: bad }));
      expect(res.status).toBe(200);
      expect(events).toEqual([{ type: "web.body-unreadable" }]);
    });
  });
});

describe("مسیرهای بی‌بدنه · session / logout / logoutEverywhere", () => {
  it("session: GET بی‌خواندنِ بدنه، با سرایندها", async () => {
    const { web, core } = rig();
    const res = await web.session(get({ cookie: "a=b" }));
    expect(res.status).toBe(200);
    expect(arg(core.session).method).toBe("GET");
    expect(arg(core.session).headers.get("cookie")).toBe("a=b");
  });

  it.each(["logout", "logoutEverywhere"] as const)("%s: بدنه را هرگز نمی‌خواند (حتی عظیم) و بی‌بدنه به هسته می‌دهد", async (name) => {
    const s = countingStream([enc("x".repeat(50_000))]);
    const { web, core } = rig();
    const res = await web[name](fakeRequest({ headers: jsonHeaders({ "content-length": "50000", "x-csrf-token": "t" }), body: s.stream }));
    expect(res.status).toBe(200);
    expect(s.reads()).toBe(0);
    expect("body" in arg(core[name])).toBe(false);
    expect(arg(core[name]).headers.get("x-csrf-token")).toBe("t");
  });

  it("logout: کوکیِ پاک‌کننده از هسته می‌رسد", async () => {
    const core = stubCore();
    core.logout.mockResolvedValue(okResponse({ setCookie: ["__Host-sid=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax"] }));
    const res = await rig({}, core).web.logout(postJson("{}"));
    expect(res.headers.getSetCookie()).toHaveLength(1);
  });
});

describe("tenantOf (انتخابِ مستأجر)", () => {
  it("session و authenticate مقدار را به‌صورت {tenantId} می‌دهند", async () => {
    const { web, core } = rig({ tenantOf: (r) => new URL(r.url).searchParams.get("tenant") });
    await web.session(new Request("https://app.example.test/s?tenant=t_9"));
    expect((core.session as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]).toEqual({ tenantId: "t_9" });
    await web.authenticate(new Request("https://app.example.test/s?tenant=t_8"));
    expect((core.authenticateRequest as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]).toEqual({ tenantId: "t_8" });
  });

  it("نبودِ tenantOf یا مقدارِ undefined ⇒ بی‌گزینه", async () => {
    for (const opts of [{}, { tenantOf: () => undefined }]) {
      const { web, core } = rig(opts);
      await web.session(get());
      expect((core.session as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]).toBeUndefined();
    }
  });

  it("مقدارِ null/تهی به هسته می‌رسد (هسته تصمیم می‌گیرد؛ آداپتور به «بی‌مستأجر» تبدیلش نمی‌کند)", async () => {
    const { web, core } = rig({ tenantOf: () => null });
    await web.session(get());
    expect((core.session as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]).toEqual({ tenantId: null });
  });

  it("پرتابِ tenantOf ⇒ ۵۰۰ ثابت و هسته صدا زده نمی‌شود (شکست‌بسته)", async () => {
    const { web, core, events } = rig({ tenantOf: () => { throw new Error("SECRET-tenant"); } });
    const res = await web.session(get());
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("SECRET");
    expect(core.session).not.toHaveBeenCalled();
    const a = await web.authenticate(get());
    expect(a.ok).toBe(false);
    expect(core.authenticateRequest).not.toHaveBeenCalled();
    expect(events.map((e) => e.type)).toEqual(["web.tenant-resolver-failed", "web.tenant-resolver-failed"]);
  });

  it("مسیرهای بدنه‌دار و logout از tenantOf استفاده نمی‌کنند", async () => {
    const t = vi.fn(() => "t");
    const { web } = rig({ tenantOf: t });
    await web.requestOtp(postJson("{}"));
    await web.verifyOtp(postJson("{}"));
    await web.logout(postJson("{}"));
    await web.logoutEverywhere(postJson("{}"));
    expect(t).not.toHaveBeenCalled();
  });
});

describe("authenticate · برای مسیرهای دیگرِ API", () => {
  it("موفق ⇒ userId و principal", async () => {
    const core = stubCore();
    core.authenticateRequest.mockResolvedValue({ ok: true, userId: "u_7", principal: { role: "member" } as never });
    const a = await rig({}, core).web.authenticate(get());
    expect(a).toEqual({ ok: true, userId: "u_7", principal: { role: "member" } });
  });

  it("ناموفق ⇒ Response آماده (با کوکیِ پاک‌کننده)", async () => {
    const core = stubCore();
    core.authenticateRequest.mockResolvedValue({ ok: false, response: okResponse({ status: 401, setCookie: ["__Host-sid=; Max-Age=0; Path=/"], body: { ok: false } }) });
    const a = await rig({}, core).web.authenticate(get());
    expect(a.ok).toBe(false);
    if (!a.ok) {
      expect(a.response.status).toBe(401);
      expect(a.response.headers.getSetCookie()).toHaveLength(1);
    }
  });

  it("بدنه را نمی‌خواند", async () => {
    const s = countingStream([enc("{}")]);
    const { web, core } = rig();
    await web.authenticate(fakeRequest({ headers: jsonHeaders(), body: s.stream }));
    expect(s.reads()).toBe(0);
    expect("body" in arg(core.authenticateRequest)).toBe(false);
  });

  it("پرتابِ هسته ⇒ {ok:false} با ۵۰۰ و بی‌پرتاب", async () => {
    const core = stubCore();
    core.authenticateRequest.mockRejectedValue(new Error("SECRET-db"));
    const { web, events } = rig({}, core);
    const a = await web.authenticate(get());
    expect(a.ok).toBe(false);
    if (!a.ok) {
      expect(a.response.status).toBe(500);
      expect(JSON.stringify(await a.response.json())).not.toContain("SECRET");
    }
    expect(events).toEqual([{ type: "web.handler-failed" }]);
  });

  it("پاسخِ نامعتبرِ هسته در شاخهٔ ناموفق ⇒ ۵۰۰ ثابت", async () => {
    const core = stubCore();
    core.authenticateRequest.mockResolvedValue({ ok: false, response: okResponse({ status: 0 }) });
    const a = await rig({}, core).web.authenticate(get());
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.response.status).toBe(500);
  });
});

describe("هرگز نمی‌پرتابد", () => {
  const names = ["requestOtp", "verifyOtp", "session", "logout", "logoutEverywhere"] as const;

  it.each(names)("%s: پرتابِ هسته ⇒ ۵۰۰ ثابتِ بی‌نشت و رویداد", async (name) => {
    const core = stubCore();
    core[name].mockRejectedValue(new Error("SECRET-pg-password"));
    const { web, events } = rig({}, core);
    const res = await web[name](name === "session" ? get() : postJson("{}"));
    expect(res.status).toBe(500);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(JSON.stringify(await res.json())).not.toContain("SECRET");
    expect(events).toEqual([{ type: "web.handler-failed" }]);
  });

  it.each(names)("%s: ورودیِ غیر-Request ⇒ ۴۰۰ و هسته صدا زده نمی‌شود", async (name) => {
    const { web, core } = rig();
    for (const junk of [null, undefined, 1, "x", {}, { method: "POST" }, { method: "POST", headers: {} }, { method: 1, headers: new Headers() }]) {
      const res = await web[name](junk as never);
      expect(res.status).toBe(400);
    }
    expect(core[name]).not.toHaveBeenCalled();
  });

  it("authenticate: ورودیِ غیر-Request ⇒ ok:false با ۴۰۰", async () => {
    for (const junk of [null, 1, {}]) {
      const a = await rig().web.authenticate(junk as never);
      expect(a.ok).toBe(false);
      if (!a.ok) expect(a.response.status).toBe(400);
    }
  });

  it("پاسخِ نامعتبرِ هسته ⇒ ۵۰۰ ثابتِ بی‌کوکی و رویدادِ web.response-invalid", async () => {
    const core = stubCore();
    core.verifyOtp.mockResolvedValue(okResponse({ setCookie: [COOKIE_A, "bad\ncookie"] }));
    const { web, events } = rig({}, core);
    const res = await web.verifyOtp(postJson("{}"));
    expect(res.status).toBe(500);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(events).toEqual([{ type: "web.response-invalid" }]);
  });

  it("ناظرِ پرتاب‌کننده پاسخ را نمی‌شکند", async () => {
    const { web } = rig({ onEvent: () => { throw new Error("observer"); }, maxBodyBytes: 128 });
    expect((await web.requestOtp(postJson("x".repeat(500)))).status).toBe(413);
  });

  it("رویدادها فقط {type} دارند (بی‌مبدأ/بی‌بدنه)", async () => {
    const { web, events } = rig({ maxBodyBytes: 128 });
    await web.requestOtp(postJson("secret-body-" + "x".repeat(500)));
    for (const e of events) expect(Object.keys(e)).toEqual(["type"]);
    expect(JSON.stringify(events)).not.toContain("secret");
  });

  it("درخواست‌های هم‌زمان مستقل‌اند (حالتِ مشترک ندارند)", async () => {
    const { web, core } = rig();
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => web.verifyOtp(postJson(JSON.stringify({ phone: String(i) })))));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    const phones = (core.verifyOtp as ReturnType<typeof vi.fn>).mock.calls.map((c) => (c[0] as { body: { phone: string } }).body.phone).sort((a, b) => Number(a) - Number(b));
    expect(phones).toEqual(Array.from({ length: 20 }, (_, i) => String(i)));
  });
});
