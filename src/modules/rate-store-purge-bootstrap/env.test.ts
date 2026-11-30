import { describe, expect, it } from "vitest";
import { ENV_LOOP, KNOWN_ENV, parseBootstrapEnv } from "./index";
import { GOOD_ENV } from "./test-kit";

const ok = (raw: unknown) => {
  const r = parseBootstrapEnv(raw);
  if (!r.ok) throw new Error(`expected ok: ${r.issues.join("|")}`);
  return r.value;
};
const bad = (raw: unknown) => {
  const r = parseBootstrapEnv(raw);
  if (r.ok) throw new Error("expected failure");
  return r.issues;
};

describe("rate-store-purge-bootstrap · env · خاموش به‌طورِ پیش‌فرض", () => {
  it.each([[{}], [{ RATE_PURGE_LOOP: "" }], [{ RATE_PURGE_LOOP: "off" }], [{ PATH: "/bin", HOME: "/root" }]])("%j ⇒ خاموش", (env) => {
    expect(ok(env)).toEqual({ enabled: false });
  });

  it("وقتی off است، متغیرهای معیوبِ دیگر نادیده می‌مانند (محیطِ نیمه‌تنظیم بوت را نمی‌شکند)", () => {
    expect(ok({ RATE_PURGE_LOOP: "off", RATE_PURGE_INTERVAL_MS: "abc", RATE_PURGE_TYPO: "1" })).toEqual({ enabled: false });
    expect(ok({ RATE_PURGE_INTERVAL_MS: "abc" })).toEqual({ enabled: false });
  });

  it.each(["ON", "On", "true", "1", "yes", " on", "on ", "enabled", "0"])("مقدارِ «%s» برای RATE_PURGE_LOOP رد می‌شود (نه روشن، نه خاموشِ حدسی)", (v) => {
    const issues = bad({ RATE_PURGE_LOOP: v });
    expect(issues).toEqual([`${ENV_LOOP} باید on یا off باشد.`]);
  });

  it("مقدارِ غیررشته‌ای (عدد/شیء) رد می‌شود", () => {
    bad({ RATE_PURGE_LOOP: 1 });
    bad({ RATE_PURGE_LOOP: true });
    bad({ RATE_PURGE_LOOP: {} });
  });
});

describe("rate-store-purge-bootstrap · env · روشن", () => {
  it("سه عددِ الزامی ⇒ تنظیماتِ منجمد با بقیه null", () => {
    const v = ok(GOOD_ENV);
    expect(v).toEqual({
      enabled: true,
      intervalMs: 60000,
      attemptDeadlineMs: 10000,
      storeStatementTimeoutMs: 2000,
      batchLimit: null,
      maxBatchesPerRun: null,
      drainPauseMs: null,
      retryMs: null,
      maxRetryMs: null,
      jitterPercent: null,
      schema: null,
    });
    expect(Object.isFrozen(v)).toBe(true);
  });

  it("همهٔ گزینه‌های اختیاری خوانده می‌شوند", () => {
    const v = ok({
      ...GOOD_ENV,
      RATE_PURGE_BATCH_LIMIT: "500",
      RATE_PURGE_MAX_BATCHES_PER_RUN: "7",
      RATE_PURGE_DRAIN_PAUSE_MS: "100",
      RATE_PURGE_RETRY_MS: "3000",
      RATE_PURGE_MAX_RETRY_MS: "90000",
      RATE_PURGE_JITTER_PERCENT: "25",
      RATE_PURGE_SCHEMA: "rate_limit",
    });
    expect(v).toMatchObject({ batchLimit: 500, maxBatchesPerRun: 7, drainPauseMs: 100, retryMs: 3000, maxRetryMs: 90000, jitterPercent: 25, schema: "rate_limit" });
  });

  it.each(["RATE_PURGE_INTERVAL_MS", "RATE_PURGE_ATTEMPT_DEADLINE_MS", "RATE_PURGE_STORE_STATEMENT_TIMEOUT_MS"])("نبودنِ %s الزامی‌ست (بی‌پیش‌فرضِ حدسی)", (name) => {
    const env: Record<string, string> = { ...GOOD_ENV };
    delete env[name];
    expect(bad(env)).toEqual([`${name} الزامی است.`]);
    expect(bad({ ...env, [name]: "" })).toEqual([`${name} الزامی است.`]);
  });

  it("هر سه الزامی نبودند ⇒ هر سه مشکل با هم گزارش می‌شود", () => {
    expect(bad({ RATE_PURGE_LOOP: "on" })).toHaveLength(3);
  });

  it.each(["0", "01", "-1", "+1", "1.5", "1e3", " 1", "1 ", "۱۲۳", "12345678901", "0x10", "abc"])("عددِ «%s» رد می‌شود (فقط رقمِ لاتینِ مثبتِ بی‌صفرِ آغازین)", (v) => {
    expect(bad({ ...GOOD_ENV, RATE_PURGE_INTERVAL_MS: v })).toEqual(["RATE_PURGE_INTERVAL_MS باید عددِ صحیحِ مثبتِ لاتین باشد."]);
  });

  it("عددِ غیررشته‌ای رد می‌شود", () => {
    bad({ ...GOOD_ENV, RATE_PURGE_INTERVAL_MS: 60000 });
  });

  it.each(["51", "100"])("RATE_PURGE_JITTER_PERCENT=%s از سقفِ ۵۰ بیشتر است", (v) => {
    expect(bad({ ...GOOD_ENV, RATE_PURGE_JITTER_PERCENT: v })).toEqual(["RATE_PURGE_JITTER_PERCENT باید ۱ تا 50 باشد."]);
  });

  it("RATE_PURGE_JITTER_PERCENT=50 مرزِ مجاز است و «۰» رد می‌شود (بی‌لرزش = نبودنِ متغیر)", () => {
    expect(ok({ ...GOOD_ENV, RATE_PURGE_JITTER_PERCENT: "50" })).toMatchObject({ jitterPercent: 50 });
    bad({ ...GOOD_ENV, RATE_PURGE_JITTER_PERCENT: "0" });
  });

  it("غلط‌یابِ نام: کلیدِ ناشناختهٔ RATE_PURGE_* خطاست (غلطِ املاییِ INTERVAL بی‌صدا پذیرفته نمی‌شود)", () => {
    const issues = bad({ ...GOOD_ENV, RATE_PURGE_INTERVAL_MSS: "5" });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain("RATE_PURGE_INTERVAL_MSS");
  });

  it("نامِ کلیدِ ناشناختهٔ بلند/غیرِ ASCII کوتاه و پاک‌سازی می‌شود و مقدارش هرگز نمی‌آید", () => {
    const issues = bad({ ...GOOD_ENV, ["RATE_PURGE_" + "é".repeat(100)]: "LEAK-CANARY-value" });
    expect(issues.join("")).not.toContain("LEAK-CANARY");
    expect(issues[0]!.length).toBeLessThan(140);
  });

  it("مقدارِ غلط هرگز در پیام نمی‌آید (رشتهٔ اتصال در متغیرِ اشتباه)", () => {
    const secret = ["postgres:", "//u:LEAK-CANARY-pw@h/db"].join(""); // (دورزدنِ عمدیِ نگهبانِ راز نیست؛ رشتهٔ ساختگیِ آزمونِ نشت)
    for (const k of KNOWN_ENV.filter((n) => n !== ENV_LOOP)) {
      const r = parseBootstrapEnv({ ...GOOD_ENV, [k]: secret });
      if (!r.ok) expect(r.issues.join("")).not.toContain("LEAK-CANARY");
    }
    const r2 = parseBootstrapEnv({ RATE_PURGE_LOOP: secret });
    if (!r2.ok) expect(r2.issues.join("")).not.toContain("LEAK-CANARY");
  });

  it("RATE_PURGE_SCHEMA غیررشته‌ای رد می‌شود؛ نامِ نامعتبرِ رشته‌ای را ذخیره می‌سنجد (منبعِ یگانه)", () => {
    bad({ ...GOOD_ENV, RATE_PURGE_SCHEMA: 5 });
    expect(ok({ ...GOOD_ENV, RATE_PURGE_SCHEMA: "Bad-Name" })).toMatchObject({ schema: "Bad-Name" });
  });
});

describe("rate-store-purge-bootstrap · env · مرزِ ورودی (ورودی unknown است)", () => {
  it.each([[null], [undefined], [5], ["on"], [[]], [() => 1]])("env=%j ⇒ شکستِ بسته، بی‌پرتاب", (raw) => {
    expect(bad(raw)).toEqual(["env باید یک شیء ساده باشد."]);
  });

  it("getterِ پرتاب‌کننده ⇒ شکستِ بسته نه پرتاب", () => {
    const env = { RATE_PURGE_LOOP: "on" } as Record<string, string>;
    Object.defineProperty(env, "RATE_PURGE_INTERVAL_MS", {
      enumerable: true,
      get() {
        throw new Error("boom");
      },
    });
    expect(bad(env)).toEqual(["خواندنِ env ناموفق بود."]);
  });

  it("هر کلید دقیقاً یک بار خوانده می‌شود (getterِ خصمانه دو پاسخ نمی‌دهد)", () => {
    const reads: Record<string, number> = {};
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(GOOD_ENV)) {
      Object.defineProperty(env, k, {
        enumerable: true,
        get() {
          reads[k] = (reads[k] ?? 0) + 1;
          return v;
        },
      });
    }
    ok(env);
    for (const k of Object.keys(GOOD_ENV)) expect(reads[k]).toBe(1);
  });

  it("کلیدهای بی‌پیشوند خوانده نمی‌شوند (PATH/DATABASE_URL لمس نمی‌شود)", () => {
    let touched = 0;
    const env: Record<string, string> = { ...GOOD_ENV };
    Object.defineProperty(env, "DATABASE_URL", {
      enumerable: true,
      get() {
        touched += 1;
        return "x";
      },
    });
    ok(env);
    expect(touched).toBe(0);
  });

  it("فهرستِ KNOWN_ENV بسته و منجمد است و همگی پیشوندِ RATE_PURGE_ دارند", () => {
    expect(Object.isFrozen(KNOWN_ENV)).toBe(true);
    expect(KNOWN_ENV.every((k) => k.startsWith("RATE_PURGE_"))).toBe(true);
    expect(new Set(KNOWN_ENV).size).toBe(KNOWN_ENV.length);
    expect(KNOWN_ENV).toHaveLength(11);
  });
});
