/**
 * نگهبانِ سرتاسریِ «لاگِ شکستِ دسته‌های حلقهٔ نگهداشت» (ADR-0108؛ در tooling چون به پروب و فایل‌های مخزن هم می‌نگرد):
 *  - بوتِ واقعی ← حلقهٔ واقعی ← لاگِ دبونس‌شده: ۳، ۶ (نه ۱، ۲، ۴، ۵) و بازیابیِ یک‌باره؛ هم‌زمان با `LOOP_FAILING` ی پروب؛
 *  - لاگِ خراب/نبودِ لاگ حلقه را نمی‌شکند؛ هیچ مقدارِ بیگانه‌ای در لاگ نمی‌آید؛
 *  - `halted` سرتاسری؛ خاموشی؛ مستندات.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { publishRatePurgeProbe } from "../src/instrumentation-rate-purge-probe";
import { probeRatePurge } from "../src/modules/rate-purge-probe";
import { startRatePurgeBootstrap } from "../src/modules/rate-store-purge-bootstrap";
import type { PurgeBootstrapEvent } from "../src/modules/rate-store-purge-bootstrap";
import { flush, makeKit } from "../src/modules/rate-store-purge-bootstrap/test-kit";

const ROOT = join(__dirname, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

const CANARY = ["postgres:", "//user:LEAK-CANARY-pw@host/db"].join("");
const dbFailure = (pg = "42501") => Object.assign(new Error(CANARY), { error: { code: "DB_ERROR", message: CANARY, pgCode: pg } });

async function boot(mode: { v: "fail" | "ok" | "timeout" }, tweak: (c: ReturnType<typeof makeKit>["config"], k: ReturnType<typeof makeKit>) => ReturnType<typeof makeKit>["config"] = (c) => c) {
  const k = makeKit({ purge: () => (mode.v === "fail" ? Promise.reject(dbFailure()) : mode.v === "timeout" ? new Promise<number>(() => undefined) : Promise.resolve(0)) });
  const t = { v: 5_000_000 };
  const config = tweak({ ...k.config, clock: { now: () => t.v } }, k);
  const out = await startRatePurgeBootstrap(config);
  if (out.status !== "started") throw new Error(`not started: ${JSON.stringify(out)}`);
  await flush();
  /** زمان را برشِ‌برش (۵۰۰ms) جلو می‌برد و میانِ برش‌ها وعده‌ها را تخلیه می‌کند (وگرنه نگهبانِ مهلت پیش از نتیجه می‌زند). */
  const run = async (ms: number): Promise<void> => {
    for (let left = ms; left > 0; left -= 500) {
      const d = Math.min(500, left);
      t.v += d;
      k.timer.advance(d);
      await flush();
    }
  };
  const failures = (): number => (out.handle.status().loop?.consecutiveFailures ?? 0);
  /** تا شرط برقرار شود جلو می‌رود (سقفِ ۲ ساعتِ مجازی)؛ شرط هرگز برقرار نشود ⇒ خطا. */
  const until = async (pred: () => boolean): Promise<void> => {
    for (let spent = 0; !pred(); spent += 500) {
      if (spent > 7_200_000) throw new Error("until: condition never met");
      await run(500);
    }
  };
  const failing = (): Extract<PurgeBootstrapEvent, { type: "purge.loop.failing" }>[] => k.rec.events.filter((e): e is Extract<PurgeBootstrapEvent, { type: "purge.loop.failing" }> => e.type === "purge.loop.failing");
  return { k, t, out, run, until, failures, failing };
}

describe("rate-purge-failure-log · سرتاسری با بوتِ واقعی", () => {
  it("شکستِ پیاپی: بی‌لاگ در ۱ و ۲، یک failing در ۳، سپس ۶؛ با SQLSTATE و بی‌نشتِ متن", async () => {
    const mode = { v: "fail" as "fail" | "ok" };
    const { k, until, failures, failing } = await boot(mode);
    // دستهٔ ۱ هنگامِ بوت شکست خورد
    expect([failures(), failing().length]).toEqual([1, 0]);
    await until(() => failures() >= 2);
    expect(failing()).toHaveLength(0);
    await until(() => failures() >= 3);
    expect(failing().map((e) => e.consecutiveFailures)).toEqual([3]);
    await until(() => failures() >= 5);
    expect(failing().map((e) => e.consecutiveFailures)).toEqual([3]);
    await until(() => failures() >= 6);
    expect(failing().map((e) => e.consecutiveFailures)).toEqual([3, 6]);
    expect(failing()[0]).toMatchObject({ code: "DB_ERROR", pgCode: "42501" });
    expect(Object.keys(failing()[0]!).sort()).toEqual(["code", "consecutiveFailures", "pgCode", "sinceLastSuccessMs", "type"]);
    expect(JSON.stringify(k.rec.events)).not.toContain("LEAK-CANARY");
  });

  it("هم‌زمانی با پروب: لحظهٔ لاگِ نخست همان لحظهٔ LOOP_FAILING ی ready است", async () => {
    const mode = { v: "fail" as "fail" | "ok" };
    const { k, out, until, failures, failing } = await boot(mode);
    expect(publishRatePurgeProbe(k.store, out)).toBe(true);
    const ready = () => probeRatePurge(k.store, "ready");
    const trail: [number, number][] = [];
    for (let n = 1; n <= 4; n++) {
      await until(() => failures() >= n);
      trail.push([failing().length, ready().httpStatus]);
    }
    // پس از ۱ شکست: (۰،۲۰۰)؛ ۲: (۰،۲۰۰)؛ ۳: (۱،۵۰۳)؛ ۴: (۱،۵۰۳)
    expect(trail.map((x) => x[0])).toEqual([0, 0, 1, 1]);
    expect(trail[1]![1]).toBe(200);
    expect(trail[2]![1]).toBe(503);
  });

  it("بازیابی: recovered فقط یک بار و پس از failing؛ شکستِ گذرا بی‌لاگ", async () => {
    const mode = { v: "fail" as "fail" | "ok" };
    const { k, until, failures } = await boot(mode); // ۱ شکست
    mode.v = "ok";
    await until(() => failures() === 0); // موفقیت پس از ۱ شکست ⇒ بی‌لاگ
    expect(k.rec.events.map((e) => e.type)).toEqual(["purge.started"]);
    mode.v = "fail";
    await until(() => failures() >= 3); // ۳ شکستِ پیاپی ⇒ failing
    mode.v = "ok";
    await until(() => failures() === 0);
    expect(k.rec.events.map((e) => e.type)).toEqual(["purge.started", "purge.loop.failing", "purge.loop.recovered"]);
    const rec = k.rec.events[2]!;
    expect(rec).toMatchObject({ type: "purge.loop.recovered", failedBatches: 3 });
    expect((rec as { downMs: number | null }).downMs).toBeGreaterThan(0);
  });

  it("دستهٔ بی‌پاسخ (TIMED_OUT) هم شکستِ پیاپی است", async () => {
    const mode = { v: "timeout" as "fail" | "ok" | "timeout" };
    const { until, failures, failing } = await boot(mode);
    await until(() => failures() >= 3); // هر دسته با نگهبانِ مهلتِ ۱۰ثانیه‌ای تمام می‌شود
    expect(failing()).toHaveLength(1);
    expect(failing()[0]).toMatchObject({ code: "TIMED_OUT", pgCode: null, consecutiveFailures: 3 });
  });

  it("لاگِ خراب (می‌پرتابد / وعدهٔ ردشده): حلقه و بوت سالم می‌مانند", async () => {
    for (const bad of [
      () => {
        throw new Error("secret-log");
      },
      () => Promise.reject(new Error("secret-log")),
    ]) {
      const mode = { v: "fail" as "fail" | "ok" };
      const { k, out, until, failures } = await boot(mode, (c) => ({ ...c, log: bad }));
      await until(() => failures() >= 8);
      if (out.status !== "started") throw new Error("x");
      expect(k.fake.calls()).toBeGreaterThanOrEqual(8);
      expect((await out.handle.stop()).stopped).toBe(true);
    }
  });

  it("بدونِ log پیکربندی‌شده: همه‌چیز مثلِ پیش و بی‌پرتاب", async () => {
    const mode = { v: "fail" as "fail" | "ok" };
    const { out, until, failures } = await boot(mode, (c) => {
      const { log: _drop, ...rest } = c;
      void _drop;
      return rest as typeof c;
    });
    await until(() => failures() >= 7);
    if (out.status !== "started") throw new Error("x");
    expect(out.handle.status().loop?.state).toBe("running");
  });

  it("halted سرتاسری: شکستِ زمان‌سنج پس از یک دسته ⇒ purge.loop.halted (بی‌دبونس)", async () => {
    const mode = { v: "ok" as "fail" | "ok" };
    let calls = 0;
    const { k } = await boot(mode, (c, kit) => ({
      ...c,
      timer: {
        after: (fn: () => void, ms: number) => {
          calls += 1;
          if (calls === 3) throw new Error("secret-timer");
          return kit.timer.timer.after(fn, ms);
        },
        cancel: (h: unknown) => kit.timer.timer.cancel(h),
      },
    }));
    // after#1 = نگهبانِ دستهٔ نخست، #2 = تیکِ بعدی؛ پس از آن تیک ⇒ #3 (نگهبانِ دستهٔ دوم) می‌پرتابد.
    k.timer.advance(400_000);
    await flush();
    expect(k.rec.events.map((e) => e.type)).toEqual(["purge.started", "purge.loop.halted"]);
    expect(JSON.stringify(k.rec.events)).not.toContain("secret-timer");
  });

  it("خاموشی: stop() رویدادِ purge.stopped می‌دهد و پس از آن failingِ تازه‌ای نمی‌آید", async () => {
    const mode = { v: "fail" as "fail" | "ok" };
    const { k, out, until, run, failures, failing } = await boot(mode);
    await until(() => failures() >= 2);
    if (out.status !== "started") throw new Error("x");
    await out.handle.stop();
    const n = k.rec.events.length;
    await run(600_000);
    expect(k.rec.events).toHaveLength(n);
    expect(failing()).toHaveLength(0);
    expect(k.rec.events[n - 1]!.type).toBe("purge.stopped");
  });

  it("حلقهٔ آزمایشیِ اعتبارسنجی رویدادی نمی‌سازد: پیکربندیِ نامعتبر فقط purge.failed", async () => {
    const k = makeKit({ env: { RATE_PURGE_LOOP: "on", RATE_PURGE_INTERVAL_MS: "x" } });
    const out = await startRatePurgeBootstrap(k.config);
    expect(out.status).toBe("failed");
    expect(k.rec.events.map((e) => e.type)).toEqual(["purge.failed"]);
  });
});

describe("rate-purge-failure-log · مخزن و مستندات", () => {
  it("گلوی نصب‌شده لاگ را همان‌طور که هست JSON می‌کند و دست‌نخورده است (رویدادهای تازه خودکار می‌آیند)", () => {
    const glue = read("src/instrumentation-rate-purge.ts");
    expect(glue).toContain('JSON.stringify({ scope: "rate-purge", ...event })');
    expect(glue).not.toMatch(/purge\.loop/);
  });

  it("سه رویدادِ تازه در PurgeBootstrapEvent هستند و حلقه PurgeLoopEvent را اعلام می‌کند", () => {
    const bt = read("src/modules/rate-store-purge-bootstrap/types.ts");
    for (const t of ["purge.loop.failing", "purge.loop.recovered", "purge.loop.halted"]) expect(bt, t).toContain(`"${t}"`);
    const lt = read("src/modules/rate-store-purge/types.ts");
    expect(lt).toContain("export type PurgeLoopEvent");
    expect(read("src/modules/rate-store-purge/index.ts")).toContain("PurgeLoopEvent");
  });

  it("ماژولِ حلقه فایلِ تازه‌ای نگرفت و به ماژولِ بوت وابسته نیست (جهتِ وابستگی)", () => {
    expect(read("src/modules/rate-store-purge/loop.ts")).not.toMatch(/rate-store-purge-bootstrap/);
    expect(read("src/modules/rate-store-purge/loop.ts")).not.toMatch(/console\./);
    expect(read("src/modules/rate-store-purge-bootstrap/bootstrap.ts")).not.toMatch(/console\./);
  });

  it("ADR-0108 و handoff و task هستند و بندهای کلیدی را دارند", () => {
    const adr = read("docs/adr/0108-rate-purge-failure-log.md");
    for (const w of ["onEvent", "purge.loop.failing", "T=3", "2T", "ADR-0107"]) expect(adr, w).toContain(w);
    expect(read("docs/handoffs/0107-rate-purge-failure-log.md")).toContain("0108");
    expect(read("docs/tasks/0105-rate-purge-failure-log.md")).toContain("ADR-0108");
    expect(read("src/modules/rate-store-purge-bootstrap/README.md")).toContain("purge.loop.failing");
    expect(read("src/modules/rate-store-purge/README.md")).toContain("onEvent");
    expect(read("docs/known-pitfalls.md")).toContain("ADR-0108");
    expect(read("AGENTS.md")).toContain("ADR-0108");
  });
});
