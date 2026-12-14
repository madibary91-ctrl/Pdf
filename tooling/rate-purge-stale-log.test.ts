/**
 * نگهبانِ سرتاسریِ «لاگِ زنده‌ولی‌ساکت» برای حلقهٔ نگهداشتِ ذخیرهٔ نرخ (ADR-0109؛ در tooling چون به پروب و فایل‌های مخزن هم می‌نگرد):
 *  - بوتِ واقعی ← حلقهٔ واقعی ← ناظر: تایمرِ گم‌شده/حلقهٔ رویدادِ مسدود ⇒ `purge.loop.stalled` هم‌لحظه با `LOOP_STALE` ی پروب؛
 *  - حلقهٔ سالم و حلقهٔ شکست‌خورده (در پس‌رو) هرگز «ساکت» نیستند؛ ناظر رفتارِ حلقه را عوض نمی‌کند؛
 *  - خاموشی، نشتِ مقدارِ بیگانه، برابریِ ثابتِ ۳۰ثانیه با پروب، سیم‌کشیِ گلو و مستندات.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { publishRatePurgeProbe } from "../src/instrumentation-rate-purge-probe";
import { probeRatePurge } from "../src/modules/rate-purge-probe";
import { startRatePurgeBootstrap } from "../src/modules/rate-store-purge-bootstrap";
import type { PurgeBootstrapEvent } from "../src/modules/rate-store-purge-bootstrap";
import { STALE_LOG_GRACE_MS, isValidStaleWatchEvery } from "../src/modules/rate-store-purge-bootstrap/bootstrap";
import { flush, makeKit } from "../src/modules/rate-store-purge-bootstrap/test-kit";

const ROOT = join(__dirname, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

const CANARY = [ "postgres:", "//user:LEAK-CANARY-pw@host/db" ].join("");
const WATCH_MS = 7_000; // عمداً با هیچ تأخیرِ حلقه (۵۰۰۰ پس‌رو، ۱۰٬۰۰۰ مهلت، ۶۰٬۰۰۰ دور) برابر نیست

type Mode = { v: "ok" | "fail" };
type Timer = ReturnType<typeof makeKit>["config"]["timer"];

/** `lose(ms)` درست باشد ⇒ تایمرِ آن تأخیر هرگز نمی‌زند (callbackِ گم‌شده). زمان‌سنجِ ناظر هرگز گم نمی‌شود. */
async function boot(opts: { mode?: Mode; lose?: (ms: number) => boolean; watchMs?: number | null; env?: Record<string, string> } = {}) {
  const mode: Mode = opts.mode ?? { v: "ok" };
  const k = makeKit({
    env: opts.env,
    purge: () => (mode.v === "fail" ? Promise.reject(Object.assign(new Error(CANARY), { error: { code: "DB_ERROR", message: CANARY, pgCode: "42501" } })) : Promise.resolve(0)),
  });
  const t = { v: 5_000_000 };
  const calls: number[] = [];
  const watchMs = opts.watchMs === undefined ? WATCH_MS : opts.watchMs;
  const timer: Timer = {
    after: (fn, ms) => {
      calls.push(ms);
      if (ms !== watchMs && opts.lose?.(ms)) return {};
      return k.timer.timer.after(fn, ms);
    },
    cancel: (h) => k.timer.timer.cancel(h),
  };
  const config = { ...k.config, timer, clock: { now: () => t.v }, ...(watchMs === null ? {} : { staleWatchEveryMs: watchMs }) };
  const out = await startRatePurgeBootstrap(config);
  if (out.status !== "started") throw new Error(`not started: ${JSON.stringify(out)}`);
  await flush();
  /** زمان را قدم‌به‌قدم (۵۰۰ms) جلو می‌برد و میانِ قدم‌ها وعده‌ها را تخلیه می‌کند. */
  const run = async (ms: number): Promise<void> => {
    for (let left = ms; left > 0; left -= 500) {
      const d = Math.min(500, left);
      t.v += d;
      k.timer.advance(d);
      await flush();
    }
  };
  const ofType = <T extends PurgeBootstrapEvent["type"]>(type: T) => k.rec.events.filter((e): e is Extract<PurgeBootstrapEvent, { type: T }> => e.type === type);
  return { k, t, out, run, calls, ofType, mode };
}

describe("rate-purge-stale-log · سرتاسری با بوتِ واقعی", () => {
  it("تایمرِ حلقه گم شود ⇒ stalled با مقدارِ درست؛ هم‌لحظه با LOOP_STALE ی ready", async () => {
    // ۶۰ثانیه = intervalMs (GOOD_ENV)
    const b = await boot({ lose: (ms) => ms === 60_000 });
    expect(publishRatePurgeProbe(b.k.store, b.out)).toBe(true);
    const ready = () => probeRatePurge(b.k.store, "ready");
    const trail: [boolean, number][] = [];
    for (let i = 0; i < 14; i++) {
      await b.run(WATCH_MS);
      trail.push([ready().httpStatus === 503, b.ofType("purge.loop.stalled").length]);
    }
    // t=۱۰..۱۴۰ثانیه؛ سررسید ۶۰ + مرز ۳۰ ⇒ ساکت از t>۹۰
    const firstStaleProbe = trail.findIndex((x) => x[0]);
    const firstLog = trail.findIndex((x) => x[1] > 0);
    expect(firstStaleProbe).toBeGreaterThan(-1);
    expect(firstLog).toBe(firstStaleProbe); // دقیقاً همان بررسی
    expect(probeRatePurge(b.k.store, "ready").body).toMatchObject({ reason: "LOOP_STALE" });
    expect(b.ofType("purge.loop.stalled").map((e) => e.consecutiveChecks)).toEqual([1, 2, 4, 8].slice(0, b.ofType("purge.loop.stalled").length));
    const first = b.ofType("purge.loop.stalled")[0]!;
    expect(first.overdueMs).toBeGreaterThan(STALE_LOG_GRACE_MS);
    expect(first.overdueMs).toBeLessThanOrEqual(STALE_LOG_GRACE_MS + WATCH_MS);
    expect(first.lastSuccessAgeMs).toBeGreaterThan(0);
  });

  it("حلقهٔ رویدادِ مسدود (ساعت می‌پرد، تایمرها نمی‌زنند) ⇒ stalled؛ با رسیدنِ تایمرها unstalled", async () => {
    const b = await boot({ watchMs: 30_000 });
    b.t.v += 600_000; // ده دقیقه مسدود: ساعت رفته، هیچ تایمری اجرا نشده
    b.k.timer.advance(30_000); // فقط ناظر (۳۰ثانیه) سررسید دارد؛ تایمرِ حلقه ۶۰ثانیه
    expect(b.ofType("purge.loop.stalled")).toHaveLength(1);
    expect(b.ofType("purge.loop.stalled")[0]!.overdueMs).toBeGreaterThan(500_000);
    b.k.timer.advance(30_000); // تایمرِ حلقه می‌زند و ناظر پس از آن
    await flush();
    await b.run(30_000);
    expect(b.ofType("purge.loop.unstalled")).toHaveLength(1);
    expect(b.ofType("purge.loop.unstalled")[0]).toMatchObject({ staleChecks: expect.any(Number) as number });
  });

  it("حلقهٔ سالم ۲ ساعت ⇒ هیچ stalled/unstalled/halted", async () => {
    const b = await boot();
    await b.run(7_200_000);
    expect(b.k.rec.events.map((e) => e.type)).toEqual(["purge.started"]);
  });

  it("حلقهٔ شکست‌خورده در پس‌روی ۵ دقیقه‌ای ساکت نیست (failing هست، stalled نیست)", async () => {
    const b = await boot({ mode: { v: "fail" } });
    await b.run(3_600_000);
    expect(b.ofType("purge.loop.failing").length).toBeGreaterThan(0);
    expect(b.ofType("purge.loop.stalled")).toHaveLength(0);
    expect(b.out.status === "started" && b.out.handle.status().loop?.consecutiveFailures).toBeGreaterThan(5);
  });

  it("ناظر رفتارِ حلقه را عوض نمی‌کند: فاصله‌های زمان‌بندیِ حلقه با و بی‌ناظر یکسان‌اند", async () => {
    const withWatch = await boot({ mode: { v: "fail" }, watchMs: 7_000 });
    const without = await boot({ mode: { v: "fail" }, watchMs: null });
    await withWatch.run(1_800_000);
    await without.run(1_800_000);
    const loopDelays = (c: number[]): number[] => c.filter((ms) => ms !== 7_000);
    expect(loopDelays(withWatch.calls)).toEqual(loopDelays(without.calls));
    expect(withWatch.out.status === "started" && withWatch.out.handle.status().loop).toMatchObject({
      batches: without.out.status === "started" ? (without.out.handle.status().loop?.batches ?? -1) : -2,
    });
  });

  it("ساکتیِ طولانی: حجمِ لاگ لگاریتمی (یک روزِ مجازی ≈ ۸۶۴۰ بررسی ⇒ ≤ ۱۴ خط)", async () => {
    const b = await boot({ lose: (ms) => ms === 60_000 });
    b.t.v += 0;
    for (let i = 0; i < 8_640; i++) {
      b.t.v += WATCH_MS;
      b.k.timer.advance(WATCH_MS);
    }
    const n = b.ofType("purge.loop.stalled").length;
    expect(n).toBeGreaterThanOrEqual(10);
    expect(n).toBeLessThanOrEqual(14);
  });

  it("خاموشی: stop() ناظر را برمی‌دارد و پس از آن رویدادِ ساکتی نمی‌آید", async () => {
    const b = await boot({ lose: (ms) => ms === 60_000 });
    await b.run(120_000);
    expect(b.ofType("purge.loop.stalled").length).toBeGreaterThan(0);
    if (b.out.status !== "started") throw new Error("x");
    await b.out.handle.stop();
    const n = b.k.rec.events.length;
    await b.run(600_000);
    expect(b.k.rec.events).toHaveLength(n);
    expect(b.k.timer.pending()).toBe(0);
    expect(b.k.rec.events[n - 1]!.type).toBe("purge.stopped");
  });

  it("هیچ مقدارِ بیگانه‌ای در لاگ نیست؛ کلیدهای رویدادها بسته‌اند", async () => {
    const b = await boot({ mode: { v: "fail" }, lose: (ms) => ms === 5_000 }); // نخستین پس‌رو گم می‌شود
    await b.run(900_000);
    expect(JSON.stringify(b.k.rec.events)).not.toContain("LEAK-CANARY");
    const keys = new Set(b.ofType("purge.loop.stalled").map((e) => Object.keys(e).sort().join(",")));
    expect([...keys]).toEqual(["consecutiveChecks,lastSuccessAgeMs,overdueMs,type"]);
  });

  it("زمان‌سنجِ ناظر پس از بوت نپذیرفت ⇒ halted(SCHEDULE_FAILED) و حلقه سالم می‌ماند", async () => {
    const k = makeKit();
    let calls = 0;
    const timer: Timer = {
      after: (fn, ms) => {
        calls += 1;
        if (ms === WATCH_MS) throw new Error("secret-timer-failure");
        return k.timer.timer.after(fn, ms);
      },
      cancel: (h) => k.timer.timer.cancel(h),
    };
    const out = await startRatePurgeBootstrap({ ...k.config, timer, staleWatchEveryMs: WATCH_MS });
    await flush();
    expect(out.status).toBe("started");
    expect(k.rec.events.map((e) => e.type)).toEqual(["purge.watch.halted", "purge.started"]);
    expect(JSON.stringify(k.rec.events)).not.toContain("secret-timer");
    expect(out.status === "started" && out.handle.status().state).toBe("running");
    expect(calls).toBeGreaterThan(1);
  });
});

describe("rate-purge-stale-log · مخزن و مستندات", () => {
  it("ثابتِ ۳۰ثانیهٔ بوت برابرِ STALE_GRACE_MS ی پروب است (دو منبعِ حقیقت نمی‌توانند ناهمگام شوند)", () => {
    const m = /export const STALE_GRACE_MS = ([0-9_]+);/.exec(read("src/modules/rate-purge-probe/evaluate.ts"));
    expect(m).not.toBeNull();
    expect(Number(m![1]!.replaceAll("_", ""))).toBe(STALE_LOG_GRACE_MS);
  });

  it("گلو ناظر را با مقدارِ معتبر روشن می‌کند و همچنان لاگ را بی‌پالایش JSON می‌کند", () => {
    const glue = read("src/instrumentation-rate-purge.ts");
    const m = /staleWatchEveryMs: ([0-9_]+),/.exec(glue);
    expect(m).not.toBeNull();
    expect(isValidStaleWatchEvery(Number(m![1]!.replaceAll("_", "")))).toBe(true);
    expect(glue).toContain('JSON.stringify({ scope: "rate-purge", ...event })');
    expect(glue).not.toMatch(/purge\.(loop|watch)/);
  });

  it("سه رویدادِ تازه در PurgeBootstrapEvent هستند و گزینهٔ config مستند است", () => {
    const bt = read("src/modules/rate-store-purge-bootstrap/types.ts");
    for (const t of ["purge.loop.stalled", "purge.loop.unstalled", "purge.watch.halted"]) expect(bt, t).toContain(`"${t}"`);
    expect(bt).toContain("staleWatchEveryMs");
  });

  it("ماژولِ بوت فایلِ تازه نگرفت، به پروب وابسته نیست و console/Date/setTimeout ندارد", () => {
    const src = read("src/modules/rate-store-purge-bootstrap/bootstrap.ts");
    expect(src).not.toMatch(/from "[^"]*rate-purge-probe/);
    expect(src).not.toMatch(/console\.|Date\.now|new Date|setTimeout|setInterval/);
    expect(src).not.toMatch(/export \{[^}]*createPurgeStaleWatch/);
  });

  it("ADR-0109 و handoff و task هستند و بندهای کلیدی را دارند", () => {
    const adr = read("docs/adr/0109-rate-purge-stale-log.md");
    for (const w of ["staleWatchEveryMs", "purge.loop.stalled", "LOOP_STALE", "NO_TIMING", "ADR-0108"]) expect(adr, w).toContain(w);
    expect(read("docs/handoffs/0108-rate-purge-stale-log.md")).toContain("0109");
    expect(read("docs/tasks/0106-rate-purge-stale-log.md")).toContain("ADR-0109");
    expect(read("src/modules/rate-store-purge-bootstrap/README.md")).toContain("purge.loop.stalled");
    expect(read("docs/known-pitfalls.md")).toContain("ADR-0109");
    expect(read("AGENTS.md")).toContain("ADR-0109");
  });
});
