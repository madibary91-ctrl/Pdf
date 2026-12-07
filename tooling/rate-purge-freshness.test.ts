/**
 * نگهبانِ مخزن و سرتاسریِ «کهنگیِ حلقهٔ نگهداشت» (ADR-0107؛ در tooling چون ماژول نباید node:fs بخواند):
 *  - برابریِ کپی‌های عمدی: کلیدهای زمانیِ `PurgeStatus` ↔ گلوی انتشار ↔ `Timing` ی پروب؛
 *  - **سرتاسری با بوتِ واقعی**: بوت ← حلقهٔ واقعی با ساعتِ تزریقی ← گلوی انتشار ← پروب: «زنده ولی ساکت» ⇒ ۵۰۳، بازیابی، ناسالم‌بودن، توقف؛
 *  - ساعتِ خرابِ بوت حلقه را بی‌مهر می‌سازد و رفتارِ پیشین می‌ماند؛
 *  - مستندات.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { publishRatePurgeProbe } from "../src/instrumentation-rate-purge-probe";
import { probeRatePurge } from "../src/modules/rate-purge-probe";
import { STALE_GRACE_MS } from "../src/modules/rate-purge-probe/evaluate";
import { startRatePurgeBootstrap } from "../src/modules/rate-store-purge-bootstrap";
import { flush, makeKit } from "../src/modules/rate-store-purge-bootstrap/test-kit";

const ROOT = join(__dirname, "..");
const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");
const block = (src: string, name: string): string => new RegExp(`export type ${name} = Readonly<\\{([\\s\\S]*?)\\n\\}>;`).exec(src)?.[1] ?? "";
const keys = (b: string): string[] => [...b.matchAll(/^\s{2}(\w+)\??:/gm)].map((m) => m[1]!);

const START = 2_000_000;
/** بوتِ واقعی با ساعتِ دستیِ جدا از زمان‌سنج: «ساعت جلو می‌رود ولی زمان‌سنج نمی‌زند» = حلقهٔ زنده ولی ساکت. */
async function boot(over: Parameters<typeof makeKit>[0] = {}, clockOf?: (t: { v: number }) => unknown) {
  const k = makeKit(over);
  const t = { v: START };
  const config = { ...k.config, clock: clockOf !== undefined ? (clockOf(t) as never) : { now: () => t.v } };
  const out = await startRatePurgeBootstrap(config);
  if (out.status !== "started") throw new Error(`not started: ${JSON.stringify(out)}`);
  expect(publishRatePurgeProbe(k.store, out)).toBe(true);
  await flush();
  const ready = () => probeRatePurge(k.store, "ready");
  const codes = (): [number, number, number] => [probeRatePurge(k.store, "live").httpStatus, probeRatePurge(k.store, "startup").httpStatus, ready().httpStatus];
  /** هم ساعت و هم زمان‌سنج (و تخلیهٔ نتیجه‌ها) — «زمانِ عادی». */
  const tick = async (ms: number): Promise<void> => {
    t.v += ms;
    k.timer.advance(ms);
    await flush();
  };
  return { k, t, out, ready, codes, tick };
}

describe("rate-purge-freshness · برابریِ کپی‌های عمدی", () => {
  const loopTypes = read("src/modules/rate-store-purge/types.ts");
  const probeTypes = read("src/modules/rate-purge-probe/types.ts");
  const glue = read("src/instrumentation-rate-purge-probe.ts");

  it("PurgeStatus سه کلیدِ زمانی را (اختیاری) اعلام می‌کند و LoopViewِ پروب هنوز همان هشت‌کلیدِ قفل‌شده است", () => {
    const status = keys(block(loopTypes, "PurgeStatus"));
    for (const k of ["lastSuccessAtMs", "dueAtMs", "observedAtMs"]) expect(status, k).toContain(k);
    expect(/^\s{2}(lastSuccessAtMs|dueAtMs|observedAtMs)\?:/gm.exec(block(loopTypes, "PurgeStatus")), "اختیاری بودن (بی‌ساعت ⇒ بی‌کلید)").not.toBeNull();
    expect(keys(block(probeTypes, "LoopView")).sort()).toEqual(["consecutiveFailures", "haltReason", "inFlight", "lastFailure", "lastPgCode", "runs", "saturated", "state"]);
  });

  it("گلوی انتشار دقیقاً همین سه کلیدِ حلقه را می‌خواند و به Timingِ پروب (nowMs/dueAtMs/lastSuccessAtMs) می‌نگارد", () => {
    const body = glue.replace(/\/\*[\s\S]*?\*\//g, "");
    const read3 = [...body.matchAll(/Object\.hasOwn\(loop, "(\w+)"\)/g)].map((m) => m[1]).sort();
    expect(read3).toEqual(["dueAtMs", "lastSuccessAtMs", "observedAtMs"]);
    const status = keys(block(loopTypes, "PurgeStatus"));
    for (const k of read3) expect(status, k).toContain(k);
    expect(keys(block(probeTypes, "Timing")).sort()).toEqual(["dueAtMs", "lastSuccessAtMs", "nowMs"]);
  });

  it("حلقه ساعتِ سراسری نمی‌شناسد (Date/performance/process) و ساعت را فقط از گزینهٔ clock می‌گیرد", () => {
    const src = ["loop.ts", "config.ts", "types.ts"].map((f) => read(`src/modules/rate-store-purge/${f}`)).join("\n").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(src).not.toMatch(/\bDate\b|\bperformance\b|\bprocess\b|\bglobalThis\b|hrtime/);
  });

  it("مرزِ تأخیر ثابتِ کد است (نه env) و کمتر از کمینهٔ intervalMs حلقه نیست که ساکت‌بودن را بپوشاند", () => {
    expect(read("src/modules/rate-purge-probe/evaluate.ts")).not.toMatch(/process\.env/);
    expect(STALE_GRACE_MS).toBeGreaterThanOrEqual(1_000);
    expect(STALE_GRACE_MS).toBeLessThanOrEqual(300_000);
  });
});

describe("rate-purge-freshness · سرتاسری با بوتِ واقعی", () => {
  it("حلقهٔ سالم با ساعتِ تزریقی: مهرها در status و freshness=fresh در پروب (۲۰۰)", async () => {
    const x = await boot();
    const loop = x.out.handle.status().loop;
    expect(loop).toMatchObject({ lastSuccessAtMs: START, dueAtMs: START + 60_000, observedAtMs: START });
    expect(x.codes()).toEqual([200, 200, 200]);
    expect(x.ready().body.detail?.freshness).toEqual({ status: "fresh", overdueMs: 0, lastSuccessAgeMs: 0 });
    await x.out.handle.stop();
  });

  it("زمانِ عادی (ساعت و زمان‌سنج با هم) هرگز ساکت نمی‌شود — ده‌ها دور", async () => {
    const x = await boot();
    for (let i = 0; i < 120; i++) {
      await x.tick(5_000);
      expect(x.ready().httpStatus, `گام ${i}`).toBe(200);
    }
    expect(x.out.handle.status().loop?.runs).toBeGreaterThan(5);
    await x.out.handle.stop();
  });

  it("زنده ولی ساکت: ساعت جلو می‌رود و زمان‌سنج نمی‌زند ⇒ پس از مرز ready ۵۰۳ (LOOP_STALE)، live/startup ۲۰۰", async () => {
    const x = await boot();
    x.t.v = START + 60_000 + STALE_GRACE_MS; // دقیقاً روی مرز ⇒ هنوز تازه
    expect(x.codes()).toEqual([200, 200, 200]);
    x.t.v += 1;
    expect(x.codes()).toEqual([200, 200, 503]);
    expect(x.ready().body).toMatchObject({ ok: false, state: "running", reason: "LOOP_STALE", detail: { loopState: "running", consecutiveFailures: 0, freshness: { status: "stale", overdueMs: STALE_GRACE_MS + 1 } } });
    await x.out.handle.stop();
  });

  it("بازیابی: وقتی زمان‌سنج سرانجام می‌زند و دسته موفق می‌شود، بی‌کش دوباره ۲۰۰ و lastSuccessAtMs جلو رفته", async () => {
    const x = await boot();
    x.t.v = START + 200_000;
    expect(x.ready().httpStatus).toBe(503);
    k_advance(x, 60_000);
    await flush();
    expect(x.ready().httpStatus).toBe(200);
    expect(x.out.handle.status().loop?.lastSuccessAtMs).toBe(START + 200_000);
    expect(x.ready().body.detail?.freshness).toMatchObject({ status: "fresh", lastSuccessAgeMs: 0 });
    await x.out.handle.stop();
  });

  it("دسته‌ای که تا مهلت جواب نمی‌دهد ساکت نیست: نگهبانِ مهلت سررسید را ‹آغاز+مهلت› می‌گذارد و پس از آن timed_out/پس‌رو", async () => {
    const never = (): Promise<number> => new Promise<number>(() => undefined);
    const x = await boot({ purge: never });
    expect(x.out.handle.status().loop).toMatchObject({ inFlight: true, dueAtMs: START + 10_000, lastSuccessAtMs: null });
    await x.tick(9_000);
    expect(x.codes()).toEqual([200, 200, 200]);
    await x.tick(1_001);
    expect(x.out.handle.status().loop).toMatchObject({ lastOutcome: "timed_out", consecutiveFailures: 1, inFlight: false });
    expect(x.ready().httpStatus).toBe(200);
    await x.out.handle.stop();
  });

  it("پیاپیِ بی‌پاسخ ⇒ ناسالم (LOOP_FAILING) و freshness تازه است: دو پروب دو علتِ جدا را می‌گویند", async () => {
    const never = (): Promise<number> => new Promise<number>(() => undefined);
    const x = await boot({ purge: never });
    for (let i = 0; i < 400 && (x.out.handle.status().loop?.consecutiveFailures ?? 0) < 3; i++) await x.tick(1_000);
    expect(x.ready().body).toMatchObject({ reason: "LOOP_FAILING", detail: { freshness: { status: "fresh" } } });
    await x.out.handle.stop();
  });

  it("پس از stop: دستگیره stopped ⇒ ۵۰۳ بی‌freshness", async () => {
    const x = await boot();
    await x.out.handle.stop();
    expect(x.codes()).toEqual([200, 503, 503]);
    expect(x.ready().body.detail).not.toHaveProperty("freshness");
  });

  it("ساعتِ بوتِ بی‌now: حلقه بی‌مهر ساخته می‌شود، بوت و پروب مثلِ پیش (۲۰۰، بی‌freshness)", async () => {
    const x = await boot({}, () => ({}));
    const loop = x.out.handle.status().loop;
    expect(Object.keys(loop ?? {})).not.toContain("dueAtMs");
    expect(x.codes()).toEqual([200, 200, 200]);
    expect(x.ready().body.detail).not.toHaveProperty("freshness");
    await x.out.handle.stop();
  });

  it("ساعتِ پرتاب‌کنندهٔ بوت: حلقه ادامه می‌دهد؛ مهرها تهی ⇒ پروب INVALID_SNAPSHOT/۵۰۳ (نمی‌دانم ≠ سالم) نه پرتاب", async () => {
    const x = await boot({}, () => ({
      now: () => {
        throw new Error("LEAK-CANARY-clock");
      },
    }));
    expect(x.out.handle.status().loop).toMatchObject({ observedAtMs: null, dueAtMs: null, lastSuccessAtMs: null, state: "running" });
    const r = x.ready();
    expect(r.httpStatus).toBe(503);
    expect(r.body.reason).toBe("INVALID_SNAPSHOT");
    expect(JSON.stringify(r)).not.toContain("LEAK-CANARY");
    expect(probeRatePurge(x.k.store, "live").httpStatus).toBe(200);
    await x.out.handle.stop();
  });
});

function k_advance(x: Awaited<ReturnType<typeof boot>>, ms: number): void {
  x.k.timer.advance(ms);
}

describe("rate-purge-freshness · مستندات", () => {
  it("README ی پروب و حلقه، ADR-0107، task، known-pitfalls و AGENTS.md کهنگی را ثبت کرده‌اند", () => {
    const probeReadme = read("src/modules/rate-purge-probe/README.md");
    for (const w of ["LOOP_STALE", "freshness", "STALE_GRACE_MS", "observedAtMs"]) expect(probeReadme, w).toContain(w);
    const loopReadme = read("src/modules/rate-store-purge/README.md");
    for (const w of ["lastSuccessAtMs", "dueAtMs", "observedAtMs", "clock"]) expect(loopReadme, w).toContain(w);
    expect(read("docs/adr/0107-rate-purge-freshness.md")).toContain("LOOP_STALE");
    expect(read("docs/tasks/0104-rate-purge-freshness.md")).toContain("LOOP_STALE");
    expect(read("docs/known-pitfalls.md")).toContain("LOOP_STALE");
    expect(read("AGENTS.md")).toContain("ADR-0107");
  });
});
