import { describe, expect, it } from "vitest";
import { ENV_LIMITS, ENV_NAMES, KNOWN_AUTH_ENV } from "./names";
import { resolveAuthEnv } from "./resolve";
import { CSRF_SECRET, goodEnv, ORIGIN, SESSION_SECRET, seededString } from "./test-kit";

const N = ENV_NAMES;
const issuesOf = (env: unknown): readonly string[] => {
  const r = resolveAuthEnv(env);
  if (r.ok) throw new Error("expected failure");
  return r.issues;
};
const valueOf = (env: unknown) => {
  const r = resolveAuthEnv(env);
  if (!r.ok) throw new Error(r.issues.join("|"));
  return r.value;
};

describe("identity-env · مسیرِ موفق", () => {
  it("تولیدِ کمینه: پیش‌فرض‌های امن (secure=true، Lax) و فقط مقدارهای صریح", () => {
    const v = valueOf(goodEnv());
    expect(v.identity.secret).toBe(SESSION_SECRET);
    expect(v.http).toEqual({ csrfSecret: CSRF_SECRET, allowedOrigins: [ORIGIN], secure: true, sameSite: "Lax" });
    expect(v.clientIp).toEqual({ kind: "forwarded-for", trustedProxies: 1 });
  });

  it("منبعِ IP با سرایند", () => {
    expect(valueOf(goodEnv({ [N.trustedProxies]: undefined, [N.clientIpHeader]: "cf-connecting-ip" })).clientIp).toEqual({ kind: "header", name: "cf-connecting-ip" });
    expect(valueOf(goodEnv({ [N.trustedProxies]: undefined, [N.clientIpHeader]: "x-real-ip" })).clientIp).toEqual({ kind: "header", name: "x-real-ip" });
  });

  it.each(["1", "2", "3", "4", "5", "6", "7", "8"])("trustedProxies=%s", (n) => {
    expect(valueOf(goodEnv({ [N.trustedProxies]: n })).clientIp).toEqual({ kind: "forwarded-for", trustedProxies: Number(n) });
  });

  it("چند مبدأ با فاصلهٔ اطرافِ ویرگول؛ ترتیب حفظ می‌شود", () => {
    const v = valueOf(goodEnv({ [N.allowedOrigins]: "https://a.example.ir ,  https://b.example.ir,https://c.example.ir:8443" }));
    expect(v.http.allowedOrigins).toEqual(["https://a.example.ir", "https://b.example.ir", "https://c.example.ir:8443"]);
  });

  it("sameSite=Strict و secure=true صریح", () => {
    const v = valueOf(goodEnv({ [N.cookieSameSite]: "Strict", [N.cookieSecure]: "true" }));
    expect(v.http).toMatchObject({ sameSite: "Strict", secure: true });
  });

  it("توسعه/آزمون: secure=false با http محلی مجاز است", () => {
    for (const nodeEnv of ["development", "test"]) {
      const v = valueOf(goodEnv({ NODE_ENV: nodeEnv, [N.cookieSecure]: "false", [N.allowedOrigins]: "http://localhost:3000,http://127.0.0.1:3000" }));
      expect(v.http).toMatchObject({ secure: false, allowedOrigins: ["http://localhost:3000", "http://127.0.0.1:3000"] });
    }
  });

  it("توسعه: https هم‌چنان مجاز و secure پیش‌فرض true", () => {
    expect(valueOf(goodEnv({ NODE_ENV: "development" })).http.secure).toBe(true);
  });

  it("خروجی عمیقاً فریز است و آرایهٔ مبدأ فریز", () => {
    const v = valueOf(goodEnv());
    for (const o of [v, v.identity, v.http, v.http.allowedOrigins, v.clientIp]) expect(Object.isFrozen(o)).toBe(true);
  });

  it("هم‌نام نیست با env: تغییرِ بعدیِ env خروجی را عوض نمی‌کند و فراخوانیِ دوباره برابر است", () => {
    const env = goodEnv();
    const a = valueOf(env);
    env[N.allowedOrigins] = "https://evil.example.ir";
    expect(a.http.allowedOrigins).toEqual([ORIGIN]);
    expect(valueOf(goodEnv())).toEqual(valueOf(goodEnv()));
  });

  it("کلیدهای نامربوط (حتی مشابهِ AUTH) نادیده‌اند و خوانده نمی‌شوند", () => {
    const reads: string[] = [];
    const target = goodEnv({ PATH: "/bin", AUTHOR: "x", AUTHENTICATION_URL: "y", DATABASE_URL: "unrelated-db-setting", MY_AUTH_X: "1" });
    const env = new Proxy(target, {
      get(t, k) {
        reads.push(String(k));
        return t[k as string];
      },
    });
    expect(resolveAuthEnv(env).ok).toBe(true);
    for (const k of ["PATH", "AUTHOR", "AUTHENTICATION_URL", "DATABASE_URL", "MY_AUTH_X"]) expect(reads).not.toContain(k);
  });

  it("هر کلیدِ AUTH_* و NODE_ENV دقیقاً یک‌بار خوانده می‌شود", () => {
    const counts = new Map<string, number>();
    const target = goodEnv({ [N.cookieSameSite]: "Lax", [N.cookieSecure]: "true" });
    const env = new Proxy(target, {
      get(t, k) {
        counts.set(String(k), (counts.get(String(k)) ?? 0) + 1);
        return t[k as string];
      },
    });
    expect(resolveAuthEnv(env).ok).toBe(true);
    for (const [k, c] of counts) expect(c, k).toBe(1);
    expect(counts.size).toBe(Object.keys(target).length);
  });
});

describe("identity-env · سخت‌گیریِ پیش‌فرض (شکست‌بسته)", () => {
  it.each([undefined, "production", "staging", "prod", "Production", "DEVELOPMENT", "", "dev"])("NODE_ENV=%j ⇒ secure=false رد", (ne) => {
    const issues = issuesOf(goodEnv({ NODE_ENV: ne, [N.cookieSecure]: "false", [N.allowedOrigins]: "https://a.example.ir" }));
    expect(issues.join("\n")).toContain(`${N.cookieSecure}: false فقط`);
  });

  it.each([undefined, "production", "staging", "Test", ""])("NODE_ENV=%j ⇒ مبدأِ http محلی رد", (ne) => {
    const issues = issuesOf(goodEnv({ NODE_ENV: ne, [N.allowedOrigins]: "http://localhost:3000" }));
    expect(issues.join("\n")).toContain(`${N.allowedOrigins}[0]:`);
  });

  it("NODE_ENV غیررشته ⇒ سخت", () => {
    for (const ne of [1, null, true, {}, ["development"]]) {
      expect(resolveAuthEnv(goodEnv({ NODE_ENV: ne, [N.cookieSecure]: "false" })).ok).toBe(false);
    }
  });

  it("secure=false در توسعه ولی با مبدأِ https مجاز؛ با http غیرمحلی رد", () => {
    expect(resolveAuthEnv(goodEnv({ NODE_ENV: "development", [N.cookieSecure]: "false" })).ok).toBe(true);
    expect(resolveAuthEnv(goodEnv({ NODE_ENV: "development", [N.cookieSecure]: "false", [N.allowedOrigins]: "http://app.example.ir" })).ok).toBe(false);
  });

  it("http محلی با secure=true (پیش‌فرض) حتی در توسعه رد", () => {
    expect(resolveAuthEnv(goodEnv({ NODE_ENV: "development", [N.allowedOrigins]: "http://localhost:3000" })).ok).toBe(false);
  });
});

describe("identity-env · الزامی‌ها، خالی و نوعِ مقدار", () => {
  it.each([N.sessionSecret, N.csrfSecret, N.allowedOrigins])("نبودنِ %s", (name) => {
    expect(issuesOf(goodEnv({ [name]: undefined }))).toContain(`${name}: الزامی است و تنظیم نشده.`);
  });

  it("نبودنِ هر دو منبعِ IP", () => {
    const issues = issuesOf(goodEnv({ [N.trustedProxies]: undefined }));
    expect(issues.join("\n")).toContain("دقیقاً یکی الزامی است");
  });

  it("کلیدِ موجود با مقدارِ undefined یعنی نبودن", () => {
    expect(issuesOf({ ...goodEnv(), [N.sessionSecret]: undefined })).toContain(`${N.sessionSecret}: الزامی است و تنظیم نشده.`);
  });

  it.each(Object.values(N))("رشتهٔ خالی برای %s هرگز پیش‌فرض نمی‌شود", (name) => {
    const issues = issuesOf(goodEnv({ [name]: "" }));
    expect(issues.join("\n")).toContain(`${name}: خالی است`);
  });

  it.each([
    [123],
    [true],
    [false],
    [null],
    [{}],
    [["a"]],
    [() => "x"],
    [Symbol("s")],
    [BigInt(1)],
  ])("مقدارِ غیررشته (%s) برای رازِ نشست", (v) => {
    expect(issuesOf(goodEnv({ [N.sessionSecret]: v }))).toContain(`${N.sessionSecret}: باید رشته باشد.`);
  });

  it.each(Object.values(N).filter((n) => n !== N.sessionSecret))("غیررشته برای %s", (name) => {
    expect(issuesOf(goodEnv({ [name]: 5 }))).toContain(`${name}: باید رشته باشد.`);
  });
});

describe("identity-env · کلیدِ ناشناختهٔ AUTH_*", () => {
  it.each([
    "AUTH_SESION_SECRET",
    "AUTH_SESSION_SECRETS",
    "AUTH_",
    "AUTH_X",
    "auth_session_secret",
    "Auth_Csrf_Secret",
    "AUTH_COOKIE_SAMESITE ",
    " AUTH_CSRF_SECRET",
    "AUTH_ALLOWED_ORIGIN",
    "AUTH_TRUSTED_PROXY",
    "AUTH_SECRET",
    "AUTH_URL",
  ])("%j رد می‌شود و بقیه خوانده می‌شوند", (k) => {
    const issues = issuesOf(goodEnv({ [k]: "whatever" }));
    expect(issues.join("\n")).toContain("متغیرِ ناشناخته");
    expect(issues.join("\n")).not.toContain("whatever");
  });

  it("کلیدِ بلند در پیام کوتاه می‌شود (۴۰ نویسه + …) و مقدارش درز نمی‌کند", () => {
    const key = `AUTH_${"K".repeat(100)}`;
    const issues = issuesOf(goodEnv({ [key]: "LEAKCANARY-VALUE" }));
    const line = issues.find((i) => i.includes("ناشناخته")) as string;
    expect(line).toContain(`${key.slice(0, ENV_LIMITS.keyEchoMax)}…`);
    expect(line).not.toContain(key);
    expect(issues.join("\n")).not.toContain("LEAKCANARY");
  });

  it("مقدارِ غیررشتهٔ کلیدِ ناشناخته خطای نوع نمی‌دهد (فقط ناشناخته)", () => {
    const issues = issuesOf(goodEnv({ AUTH_TYPO: 5 }));
    expect(issues).toHaveLength(1);
  });

  it("مجازها دقیقاً هفت‌تاست", () => {
    expect([...KNOWN_AUTH_ENV].sort()).toEqual(Object.values(N).sort());
    expect(KNOWN_AUTH_ENV.size).toBe(7);
  });
});

describe("identity-env · رازها", () => {
  it("همان رازِ نشست و CSRF ⇒ رد", () => {
    expect(issuesOf(goodEnv({ [N.csrfSecret]: SESSION_SECRET })).join("\n")).toContain(`${N.csrfSecret}: باید کاملاً جدا`);
  });

  it("یکی درونِ دیگری ⇒ رد (هر دو جهت)", () => {
    const long = `${seededString(3, 10, "ABCDEFGHJKLMNPQRSTUVWXYZ")}${SESSION_SECRET}${seededString(4, 10, "abcdefghjkmnpqrstuvwxyz")}`;
    expect(issuesOf(goodEnv({ [N.csrfSecret]: long })).join("\n")).toContain("باید کاملاً جدا");
    expect(issuesOf(goodEnv({ [N.sessionSecret]: long, [N.csrfSecret]: SESSION_SECRET })).join("\n")).toContain("باید کاملاً جدا");
  });

  it("رازِ ضعیفِ یکی، خطای هم‌پوشانی نمی‌افزاید (نام‌گذاریِ فقط همان متغیر)", () => {
    const issues = issuesOf(goodEnv({ [N.sessionSecret]: "short" }));
    expect(issues).toEqual([`${N.sessionSecret}: باید 32 تا 512 نویسه باشد.`]);
  });

  it.each([
    ["کوتاه", "abc"],
    ["جانگهدار", `${CSRF_SECRET}changeme`],
    ["تکراری", "z".repeat(48)],
    ["خطِ جدیدِ انتها", `${CSRF_SECRET}\n`],
    ["دنباله‌ای", "abcdefghijklmnopqrstuvwxyz0123456789"],
  ])("رازِ نشستِ نامعتبر: %s", (_n, v) => {
    const issues = issuesOf(goodEnv({ [N.sessionSecret]: v }));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(new RegExp(`^${N.sessionSecret}: `));
  });

  it("هر دو رازِ نامعتبر ⇒ دو خطای جدا", () => {
    expect(issuesOf(goodEnv({ [N.sessionSecret]: "a", [N.csrfSecret]: "b" }))).toHaveLength(2);
  });
});

describe("identity-env · کوکی", () => {
  it.each(["TRUE", "True", "1", "0", "yes", "no", " true", "true ", "on", "FALSE"])("AUTH_COOKIE_SECURE=%j نامعتبر", (v) => {
    expect(issuesOf(goodEnv({ NODE_ENV: "development", [N.cookieSecure]: v }))).toContain(`${N.cookieSecure}: فقط true یا false (دقیقاً با حروفِ کوچک).`);
  });

  it.each(["None", "none", "lax", "strict", "LAX", "Lax ", "relaxed"])("AUTH_COOKIE_SAMESITE=%j نامعتبر (None هرگز)", (v) => {
    expect(issuesOf(goodEnv({ [N.cookieSameSite]: v }))).toContain(`${N.cookieSameSite}: فقط Lax یا Strict (None هرگز).`);
  });
});

describe("identity-env · مبدأها", () => {
  it.each([
    ["اسلشِ پایانی", "https://a.example.ir/"],
    ["مسیر", "https://a.example.ir/x"],
    ["wildcard", "https://*.example.ir"],
    ["حروفِ بزرگ", "https://A.example.ir"],
    ["درگاهِ پیش‌فرض", "https://a.example.ir:443"],
    ["ویرگولِ انتها", "https://a.example.ir,"],
    ["ویرگولِ ابتدا", ",https://a.example.ir"],
    ["دو ویرگول", "https://a.example.ir,,https://b.example.ir"],
    ["فقط ویرگول", ","],
    ["فقط فاصله", "   "],
    ["فاصلهٔ داخلی", "https://a.example.ir https://b.example.ir"],
    ["نقطه‌ویرگول", "https://a.example.ir;https://b.example.ir"],
    ["http غیرمحلی", "http://a.example.ir"],
    ["null", "null"],
  ])("ردّ: %s", (_n, v) => {
    const issues = issuesOf(goodEnv({ [N.allowedOrigins]: v }));
    expect(issues.join("\n")).toContain(`${N.allowedOrigins}`);
  });

  it("خطای هر عضو شمارهٔ خودش را دارد", () => {
    const issues = issuesOf(goodEnv({ [N.allowedOrigins]: "https://ok.example.ir,https://bad.example.ir/,https://ok2.example.ir,Bad" }));
    expect(issues.map((i) => i.split(":")[0])).toEqual([`${N.allowedOrigins}[1]`, `${N.allowedOrigins}[3]`]);
  });

  it("تکراری", () => {
    expect(issuesOf(goodEnv({ [N.allowedOrigins]: "https://a.example.ir,https://a.example.ir" }))).toEqual([`${N.allowedOrigins}[1]: تکراری است.`]);
  });

  it("سقفِ تعداد: ۸ مجاز، ۹ رد", () => {
    const mk = (n: number): string => Array.from({ length: n }, (_, i) => `https://a${i}.example.ir`).join(",");
    expect(resolveAuthEnv(goodEnv({ [N.allowedOrigins]: mk(ENV_LIMITS.originsMax) })).ok).toBe(true);
    expect(issuesOf(goodEnv({ [N.allowedOrigins]: mk(ENV_LIMITS.originsMax + 1) }))).toEqual([`${N.allowedOrigins}: حداکثر ${ENV_LIMITS.originsMax} مبدأ.`]);
  });

  it("سقفِ طولِ خام پیش از شکستن (کارِ بی‌حد نمی‌شود)", () => {
    const big = `https://${"a".repeat(ENV_LIMITS.originsRawMax)}.example.ir`;
    expect(issuesOf(goodEnv({ [N.allowedOrigins]: big }))).toEqual([`${N.allowedOrigins}: بیش از ${ENV_LIMITS.originsRawMax} نویسه است.`]);
    expect(issuesOf(goodEnv({ [N.allowedOrigins]: ",".repeat(ENV_LIMITS.originsRawMax + 1) }))).toHaveLength(1);
  });

  it("مبدأ با secure=false و غیرِ توسعه: هر دو خطا گزارش می‌شود", () => {
    const issues = issuesOf(goodEnv({ [N.cookieSecure]: "false", [N.allowedOrigins]: "http://localhost:3000" }));
    expect(issues.some((i) => i.startsWith(`${N.cookieSecure}:`))).toBe(true);
    expect(issues.some((i) => i.startsWith(`${N.allowedOrigins}[0]:`))).toBe(true);
  });
});

describe("identity-env · منبعِ IPِ کلاینت", () => {
  it("هر دو ⇒ رد", () => {
    expect(issuesOf(goodEnv({ [N.clientIpHeader]: "x-real-ip" })).join("\n")).toContain("هم‌زمان نگذارید");
  });

  it.each(["X-Real-IP", "1abc", "-x", "a b", "a_b", "x".repeat(65), "هدر", "a:b", "a.b"])("نامِ سرایندِ نامعتبر %j", (h) => {
    expect(issuesOf(goodEnv({ [N.trustedProxies]: undefined, [N.clientIpHeader]: h }))).toEqual([`${N.clientIpHeader}: نامِ سرایندِ کوچک‌حرف (a-z، 0-9، -) تا ۶۴ نویسه.`]);
  });

  it.each(["x-forwarded-for", "forwarded", "via"])("سرایندِ فهرستیِ %s ممنوع", (h) => {
    expect(issuesOf(goodEnv({ [N.trustedProxies]: undefined, [N.clientIpHeader]: h })).join("\n")).toContain("سرایندِ فهرستی ممنوع");
  });

  it("۶۴ نویسه مجاز", () => {
    expect(resolveAuthEnv(goodEnv({ [N.trustedProxies]: undefined, [N.clientIpHeader]: `a${"b".repeat(63)}` })).ok).toBe(true);
  });

  it.each(["0", "9", "00", "01", "1.5", " 1", "1 ", "-1", "abc", "١", "1e0", "+1", "100", "NaN"])("trustedProxies=%j نامعتبر", (v) => {
    expect(issuesOf(goodEnv({ [N.trustedProxies]: v }))).toEqual([`${N.trustedProxies}: عددِ صحیحِ 1 تا 8.`]);
  });
});

describe("identity-env · شکلِ ورودی و پایداری", () => {
  it.each([null, undefined, 1, "x", true, [], [["AUTH_X", "1"]], () => ({})])("env غیرشیء (%s) ⇒ رد بی‌پرتاب", (e) => {
    expect(issuesOf(e)).toEqual(["env باید شیء ساده باشد."]);
  });

  it("env تهی ⇒ همهٔ الزامی‌ها گزارش می‌شوند", () => {
    const joined = issuesOf({}).join("\n");
    for (const n of [N.sessionSecret, N.csrfSecret, N.allowedOrigins]) expect(joined).toContain(n);
    expect(joined).toContain("دقیقاً یکی");
  });

  it("پروکسیِ ownKeys-پرتابگر ⇒ شکست‌بسته", () => {
    const env = new Proxy({}, { ownKeys: () => { throw new Error("LEAKCANARY"); } });
    const r = resolveAuthEnv(env);
    expect(r).toEqual({ ok: false, issues: ["خواندنِ env ناموفق بود."] });
    expect(JSON.stringify(r)).not.toContain("LEAKCANARY");
  });

  it("getterِ پرتابگر روی رازِ نشست ⇒ شکست‌بسته بی‌نشتِ متنِ استثنا", () => {
    const env = goodEnv();
    Object.defineProperty(env, N.sessionSecret, { enumerable: true, get() { throw new Error("LEAKCANARY-GETTER"); } });
    const r = resolveAuthEnv(env);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("LEAKCANARY");
  });

  it("getterِ پرتابگر روی کلیدِ نامربوط هرگز اجرا نمی‌شود", () => {
    const env = goodEnv();
    Object.defineProperty(env, "UNRELATED", { enumerable: true, get() { throw new Error("must-not-read"); } });
    expect(resolveAuthEnv(env).ok).toBe(true);
  });

  it("سقفِ ۲۰ خطا و حذفِ تکراری", () => {
    const env: Record<string, unknown> = goodEnv();
    for (let i = 0; i < 60; i++) env[`AUTH_TYPO_${i}`] = "x";
    expect(issuesOf(env)).toHaveLength(ENV_LIMITS.issuesMax);
    const dup = issuesOf({ AUTH_TYPO: "1", auth_typo: "2" });
    expect(new Set(dup).size).toBe(dup.length);
  });

  it("خطاها بی‌تکرارند و همیشه با نامِ متغیر یا «متغیرِ ناشناخته» شروع می‌شوند", () => {
    const issues = issuesOf({ AUTH_SESSION_SECRET: "x", AUTH_CSRF_SECRET: "y", AUTH_ALLOWED_ORIGINS: "z", AUTH_COOKIE_SECURE: "q", AUTH_TRUSTED_PROXIES: "w", AUTH_QQ: "1" });
    for (const i of issues) expect(i).toMatch(/^(AUTH_[A-Z_]+(\[\d+\])?( یا AUTH_[A-Z_]+)?:|متغیرِ ناشناخته)/);
  });
});

describe("identity-env · نشتِ راز", () => {
  const CANARY = "LEAKCANARY0xQ9zT4mB7vK2nW8pR5sD1fG";

  it("هیچ پیامِ خطا هیچ مقداری را بازتاب نمی‌دهد (همهٔ متغیرها با مقدارِ نامعتبرِ حاویِ canary)", () => {
    const bad: Record<string, string> = {
      [N.sessionSecret]: `${CANARY}\n`,
      [N.csrfSecret]: `${CANARY} x`,
      [N.allowedOrigins]: `https://${CANARY}.example.ir/x,${CANARY}`,
      [N.cookieSecure]: CANARY,
      [N.cookieSameSite]: CANARY,
      [N.clientIpHeader]: CANARY,
      [N.trustedProxies]: CANARY,
      AUTH_TYPO: CANARY,
    };
    const issues = issuesOf(bad);
    expect(issues.length).toBeGreaterThan(5);
    expect(JSON.stringify(issues)).not.toContain("LEAKCANARY");
    expect(JSON.stringify(issues)).not.toContain(CANARY.slice(8, 20));
  });

  it("رازِ معتبر هرگز در پیامِ خطای متغیرِ دیگر نمی‌آید", () => {
    const issues = issuesOf(goodEnv({ [N.allowedOrigins]: "bad", [N.trustedProxies]: "0" }));
    const text = JSON.stringify(issues);
    expect(text).not.toContain(SESSION_SECRET);
    expect(text).not.toContain(CSRF_SECRET);
  });

  it("JSON.stringify و قلابِ inspectِ سفارشی رازها را نشان نمی‌دهند (util.inspect واقعی در tooling/identity-env-e2e)", () => {
    const r = resolveAuthEnv(goodEnv());
    if (!r.ok) throw new Error("x");
    const custom = Symbol.for("nodejs.util.inspect.custom");
    const hook = (o: object): string => String((o as Record<symbol, () => unknown>)[custom]?.());
    for (const out of [JSON.stringify(r), JSON.stringify(r.value), JSON.stringify(r.value.http), JSON.stringify(r.value.identity), hook(r.value), hook(r.value.http), hook(r.value.identity), `${JSON.stringify({ nested: { r } })}`]) {
      expect(out).not.toContain(SESSION_SECRET);
      expect(out).not.toContain(CSRF_SECRET);
    }
    expect(JSON.stringify(r.value)).toContain("redacted");
    expect(hook(r.value.http)).toContain("redacted");
  });

  it("Object.keys همان کلیدهای دادهٔ مورد انتظار را می‌دهد (ویژگی‌های پنهان ناشمارا‌ند؛ اعتبارسنج‌های پایین‌دست آن‌ها را نمی‌بینند)", () => {
    const v = valueOf(goodEnv());
    expect(Object.keys(v)).toEqual(["identity", "http", "clientIp"]);
    expect(Object.keys(v.identity)).toEqual(["secret"]);
    expect(Object.keys(v.http)).toEqual(["csrfSecret", "allowedOrigins", "secure", "sameSite"]);
    expect(Object.getOwnPropertyDescriptor(v.http, "toJSON")?.enumerable).toBe(false);
    expect({ ...v.http }).toEqual({ csrfSecret: CSRF_SECRET, allowedOrigins: [ORIGIN], secure: true, sameSite: "Lax" });
  });
});
