/**
 * نگهبانِ مخزن و سیم‌کشیِ rate-purge-probe (ADR-0106؛ در tooling چون ماژول نباید node:fs بخواند یا ماژولِ دیگری را import کند):
 *  - registry: لایهٔ ۶، بی‌وابستگی، خالص، `humanReview:false`؛
 *  - مصرف‌کنندگانِ بیرونیِ ماژول در src دقیقاً همین فهرستِ بسته‌اند (سه مسیرِ app + گلوی انتشار)؛
 *  - **برابریِ کپی‌های عمدی با منبعِ حقیقت** (کدهای شکستِ بوت، حالت‌های حلقه/دستگیره، کلیدهای وضعیت، کدهای شکستِ حلقه)؛
 *  - **سرتاسری با بوتِ واقعی**: بوتِ واقعی ← گلوی انتشار ← پروب (خاموش، شکست، شروع، ناسالم‌شدن، بازیابی، توقف)؛
 *  - مستندات.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { publishRatePurgeProbe } from "../src/instrumentation-rate-purge-probe";
import * as probe from "../src/modules/rate-purge-probe";
import { RATE_PURGE_PROBE_KEY, probeRatePurge } from "../src/modules/rate-purge-probe";
import { startRatePurgeBootstrap } from "../src/modules/rate-store-purge-bootstrap";
import { GOOD_ENV, flush, makeKit } from "../src/modules/rate-store-purge-bootstrap/test-kit";
import { MODULES } from "../src/modules/registry";

const ROOT = join(__dirname, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const walk = (dir: string, out: string[] = []): string[] => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
};
const literals = (src: string, typeName: string): string[] => {
  const m = new RegExp(`export type ${typeName}\\s*=\\s*([^;]+);`).exec(src);
  if (!m) throw new Error(`type ${typeName} not found`);
  return [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!);
};

describe("rate-purge-probe · مخزن و سیم‌کشی", () => {
  it("registry: لایهٔ ۶، بی‌وابستگی، خالص، humanReview:false", () => {
    expect(MODULES.find((x) => x.name === "rate-purge-probe")).toMatchObject({ layer: 6, step: 8, dependsOn: [], pure: true, humanReview: false });
  });

  it("مصرف‌کنندگانِ بیرونیِ ماژول در src دقیقاً فهرستِ بسته‌اند (مصرف‌کنندهٔ تازه باید آگاهانه اضافه شود)", () => {
    const users = walk(join(ROOT, "src"))
      .map((f) => relative(ROOT, f).split(sep).join("/"))
      .filter((p) => !p.startsWith("src/modules/rate-purge-probe/") && !p.endsWith("registry.ts"))
      .filter((p) => /rate-purge-probe/.test(read(p)));
    expect(users.sort()).toEqual([
      "src/app/api/health/rate-purge/live/route.ts",
      "src/app/api/health/rate-purge/probes.test.ts",
      "src/app/api/health/rate-purge/ready/route.ts",
      "src/app/api/health/rate-purge/startup/route.ts",
      "src/instrumentation-rate-purge-probe.test.ts",
      "src/instrumentation-rate-purge-probe.ts",
      "src/instrumentation-rate-purge.ts",
    ]);
  });

  it("گلوی انتشار بی‌importِ ماژولِ بوت/حلقه/ذخیره است و `process`/`Date`/`console` ندارد (ساختاری، بی‌I/O)", () => {
    const glue = read("src/instrumentation-rate-purge-probe.ts").replace(/\/\*[\s\S]*?\*\//g, "");
    expect([...glue.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1])).toEqual(["@/modules/rate-purge-probe"]);
    expect(glue).not.toMatch(/\bprocess\b|\bDate\b|\bconsole\b|\bglobalThis\b|exit/);
  });

  it("instrumentation-rate-purge: انتشارِ منبع پس از بوت و با globalThis؛ ناموفق‌بودنش فقط یک خطِ ثابتِ بی‌متن لاگ می‌کند و بوت را نمی‌شکند", () => {
    const glue = read("src/instrumentation-rate-purge.ts");
    expect(glue).toMatch(/const outcome = await startRatePurgeBootstrap\(/);
    expect(glue.indexOf("publishRatePurgeProbe(globalThis, outcome)")).toBeGreaterThan(glue.indexOf("startRatePurgeBootstrap({"));
    expect(glue).toMatch(/type: "probe\.publish\.skipped"/);
  });

  it("src/instrumentation.ts دست‌نخورده است: هیچ ذکری از پروب (بوتِ حلقه همان try/catchِ ADR-0105)", () => {
    expect(read("src/instrumentation.ts")).not.toMatch(/probe/);
  });
});

describe("rate-purge-probe · برابریِ کپی‌های عمدی با منبعِ حقیقت", () => {
  const bootTypes = read("src/modules/rate-store-purge-bootstrap/types.ts");
  const loopTypes = read("src/modules/rate-store-purge/types.ts");
  const probeTypes = read("src/modules/rate-purge-probe/types.ts");

  it("BootFailureCode ≡ PurgeBootstrapErrorCode (و فهرستِ زمانِ اجرای اعتبارسنج)", () => {
    expect(literals(probeTypes, "BootFailureCode")).toEqual(literals(bootTypes, "PurgeBootstrapErrorCode"));
    for (const code of literals(bootTypes, "PurgeBootstrapErrorCode")) {
      const store: Record<symbol, unknown> = {};
      probe.installProbeSource(store, { read: () => ({ phase: "failed", code }) });
      expect(probeRatePurge(store, "ready").body, code).toMatchObject({ state: "failed", reason: code });
    }
  });

  it("HandleState ≡ PurgeHandleState و LoopState ≡ PurgeState", () => {
    expect(literals(probeTypes, "HandleState")).toEqual(literals(bootTypes, "PurgeHandleState"));
    expect(literals(probeTypes, "LoopState")).toEqual(literals(loopTypes, "PurgeState"));
  });

  it("هر فیلدِ LoopView در PurgeStatusِ واقعی هست (حذف/تغییرِ نامِ فیلد ⇒ قرمز)", () => {
    const block = /export type PurgeStatus = Readonly<\{([\s\S]*?)\n\}>;/.exec(loopTypes)?.[1] ?? "";
    const statusKeys = [...block.matchAll(/^\s{2}(\w+):/gm)].map((m) => m[1]);
    const viewBlock = /export type LoopView = Readonly<\{([\s\S]*?)\n\}>;/.exec(probeTypes)?.[1] ?? "";
    const viewKeys = [...viewBlock.matchAll(/^\s{2}(\w+):/gm)].map((m) => m[1]);
    expect(viewKeys.sort()).toEqual(["consecutiveFailures", "haltReason", "inFlight", "lastFailure", "lastPgCode", "runs", "saturated", "state"]);
    for (const k of viewKeys) expect(statusKeys, k).toContain(k);
  });

  it("هر PurgeFailureCodeِ واقعی از الگوی اعتبارسنجِ lastFailure می‌گذرد (کدِ تازهٔ حلقه بی‌صدا INVALID_SNAPSHOT نشود)", () => {
    const codes = literals(loopTypes, "PurgeFailureCode");
    expect(codes.length).toBeGreaterThanOrEqual(8);
    for (const code of codes) {
      const store: Record<symbol, unknown> = {};
      const loop = { state: "idle", haltReason: null, inFlight: false, runs: 1, consecutiveFailures: 1, lastFailure: code, lastPgCode: null, saturated: false };
      probe.installProbeSource(store, { read: () => ({ phase: "active", handle: "running", loop }) });
      expect(probeRatePurge(store, "ready").body.reason, code).not.toBe("INVALID_SNAPSHOT");
    }
  });

  it("کلیدِ جایگاه با Symbol.for از نوعِ جدا و نامِ ماژولِ پروب است (نه کلیدِ حلقه)", () => {
    expect(RATE_PURGE_PROBE_KEY).toBe(Symbol.for("legal-platform.rate-purge-probe"));
    expect(RATE_PURGE_PROBE_KEY).not.toBe(Symbol.for("legal-platform.rate-store-purge"));
  });
});

describe("rate-purge-probe · سرتاسری با بوتِ واقعی", () => {
  const codes = (s: unknown): [number, number, number] => [probeRatePurge(s, "live").httpStatus, probeRatePurge(s, "startup").httpStatus, probeRatePurge(s, "ready").httpStatus];

  it("RATE_PURGE_LOOP=off ⇒ disabled ⇒ هر سه ۲۰۰", async () => {
    const k = makeKit({ env: { RATE_PURGE_LOOP: "off" } });
    const out = await startRatePurgeBootstrap(k.config);
    expect(out.status).toBe("disabled");
    expect(publishRatePurgeProbe(k.store, out)).toBe(true);
    expect(codes(k.store)).toEqual([200, 200, 200]);
    expect(probeRatePurge(k.store, "ready").body.state).toBe("disabled");
  });

  it("نبودِ env ⇒ همان خاموش (پیش‌فرضِ امروز)", async () => {
    const k = makeKit({ env: {} });
    const out = await startRatePurgeBootstrap(k.config);
    expect(publishRatePurgeProbe(k.store, out)).toBe(true);
    expect(probeRatePurge(k.store, "ready").body).toMatchObject({ ok: true, state: "disabled" });
  });

  it("env نامعتبر (ON) ⇒ failed/INVALID_ENV ⇒ startup و ready ۵۰۳؛ هیچ پایگاهی باز نشد", async () => {
    const k = makeKit({ env: { RATE_PURGE_LOOP: "ON" } });
    const out = await startRatePurgeBootstrap(k.config);
    expect(out.status).toBe("failed");
    expect(publishRatePurgeProbe(k.store, out)).toBe(true);
    expect(codes(k.store)).toEqual([200, 503, 503]);
    expect(probeRatePurge(k.store, "ready").body).toMatchObject({ state: "failed", reason: "INVALID_ENV" });
    expect(k.database.opens()).toBe(0);
  });

  it("پیکربندیِ ناسازگار ⇒ failed/INVALID_CONFIG؛ نشتِ نامِ متغیر/مقدار به پروب نیست", async () => {
    const k = makeKit({ env: { ...GOOD_ENV, RATE_PURGE_STORE_STATEMENT_TIMEOUT_MS: "9000" } });
    const out = await startRatePurgeBootstrap(k.config);
    expect(publishRatePurgeProbe(k.store, out)).toBe(true);
    const text = JSON.stringify(probeRatePurge(k.store, "ready"));
    expect(text).toContain("INVALID_CONFIG");
    expect(text).not.toMatch(/RATE_PURGE|9000/);
  });

  it("پایگاه در دسترس نیست ⇒ failed/DATABASE_UNAVAILABLE", async () => {
    const k = makeKit({ databaseOpts: { rejectOpen: true } });
    const out = await startRatePurgeBootstrap(k.config);
    expect(publishRatePurgeProbe(k.store, out)).toBe(true);
    expect(probeRatePurge(k.store, "ready").body).toMatchObject({ state: "failed", reason: "DATABASE_UNAVAILABLE" });
    expect(JSON.stringify(probeRatePurge(k.store, "ready"))).not.toContain("LEAK-CANARY");
  });

  it("زمان‌سنج پرتاب کند ⇒ failed/START_FAILED", async () => {
    const k = makeKit({ timerOpts: { throwOnAfter: true } });
    const out = await startRatePurgeBootstrap(k.config);
    expect(publishRatePurgeProbe(k.store, out)).toBe(true);
    expect(probeRatePurge(k.store, "ready").body).toMatchObject({ state: "failed", reason: "START_FAILED" });
  });

  it("شروعِ سالم ⇒ ۲۰۰؛ حلقه پس از آستانه ناسالم ⇒ ready ۵۰۳؛ بازیابی ⇒ دوباره ۲۰۰؛ stop ⇒ ۵۰۳", async () => {
    let failing = true;
    const k = makeKit({ purge: () => (failing ? Promise.reject(Object.assign(new Error("LEAK-CANARY-sql"), { code: "42501" })) : Promise.resolve(0)) });
    const out = await startRatePurgeBootstrap(k.config);
    if (out.status !== "started") throw new Error("not started");
    expect(publishRatePurgeProbe(k.store, out)).toBe(true);
    await flush();
    // یک شکست (کمتر از آستانه) هنوز ready است.
    expect(out.handle.status().loop?.consecutiveFailures).toBe(1);
    expect(codes(k.store)).toEqual([200, 200, 200]);
    // زمان را خرد جلو می‌بریم و هر گام نتیجه‌ها را تخلیه می‌کنیم (پرشِ بزرگ مهلتِ دسته را پیش از نتیجه می‌زند: TIMED_OUT).
    const tick = async (until: () => boolean): Promise<void> => {
      for (let i = 0; i < 2000 && !until(); i++) {
        k.timer.advance(1000);
        await flush();
      }
    };
    await tick(() => (out.handle.status().loop?.consecutiveFailures ?? 0) >= probe.FAILING_THRESHOLD);
    expect(out.handle.status().loop?.consecutiveFailures).toBeGreaterThanOrEqual(probe.FAILING_THRESHOLD);
    expect(codes(k.store)).toEqual([200, 200, 503]);
    const r = probeRatePurge(k.store, "ready");
    expect(r.body).toMatchObject({ ok: false, state: "running", reason: "LOOP_FAILING", detail: { lastFailure: "PURGE_THREW", lastPgCode: null } });
    expect(JSON.stringify(r)).not.toContain("LEAK-CANARY");
    // بازیابی: نخستین دورِ موفق شمارندهٔ پیاپی را صفر می‌کند.
    failing = false;
    await tick(() => probeRatePurge(k.store, "ready").httpStatus === 200);
    expect(codes(k.store)).toEqual([200, 200, 200]);
    await out.handle.stop();
    expect(codes(k.store)).toEqual([200, 503, 503]);
    expect(probeRatePurge(k.store, "ready").body.state).toBe("stopped");
  });

  it("دو بوتِ هم‌زمان: دستگیرهٔ دوم created:false است و پروب همان یک حلقه را می‌بیند", async () => {
    const k = makeKit();
    const [a, b] = await Promise.all([startRatePurgeBootstrap(k.config), startRatePurgeBootstrap(k.config)]);
    expect([a.status, b.status]).toEqual(["started", "started"]);
    expect(publishRatePurgeProbe(k.store, a)).toBe(true);
    expect(publishRatePurgeProbe(k.store, b)).toBe(true);
    await flush();
    expect(probeRatePurge(k.store, "ready")).toMatchObject({ httpStatus: 200, body: { state: "running" } });
    expect(k.database.opens()).toBe(1);
    if (a.status === "started") await a.handle.stop();
  });
});

describe("rate-purge-probe · مستندات", () => {
  it("README: ناورداها، جدولِ تصمیم و محدودیت‌های صادقانه", () => {
    const readme = read("src/modules/rate-purge-probe/README.md");
    for (const w of ["LOOP_FAILING", "LOOP_HALTED", "LOOP_MISSING", "NOT_BOOTED", "INVALID_SNAPSHOT", "SOURCE_ERROR", "saturated", "/api/health/rate-purge/ready", "محدودیت"]) expect(readme, w).toContain(w);
  });

  it("AGENTS.md بند دارد؛ ADR و task و known-pitfalls ردیف دارند", () => {
    expect(read("AGENTS.md")).toContain("src/modules/rate-purge-probe/");
    expect(read("docs/adr/0106-rate-purge-probe.md")).toContain("rate-purge-probe");
    expect(read("docs/tasks/0103-rate-purge-probe.md")).toContain("rate-purge-probe");
    expect(read("docs/known-pitfalls.md")).toContain("/api/health/rate-purge");
  });
});
