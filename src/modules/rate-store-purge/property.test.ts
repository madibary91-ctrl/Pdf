/** آزمونِ مدل‌محور: دنباله‌های تصادفیِ رویداد (زمان، پاسخِ موفق/نامعتبر/شکست، stop/start) و ناورداهای حلقه. */
import { describe, expect, it } from "vitest";
import { createRatePurgeLoop } from "./index";
import { controlledStore, DEADLINE, DRAIN, fakeTimer, flush, goodOptions, INTERVAL, LIMIT, MAX_RETRY, prng, RETRY, storeFailure } from "./test-kit";

const ALLOWED = new Set<number>([DEADLINE, INTERVAL, DRAIN, RETRY, 2 * RETRY, 4 * RETRY, MAX_RETRY]);
const valid = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= LIMIT;

describe("rate-store-purge · ناورداهای مدل‌محور (۴۰۰ دنبالهٔ تصادفی)", () => {
  for (let seed = 1; seed <= 4; seed++) {
    it(`دسته ${seed}/۴: شمارش، مهلت، تک‌دسته‌ای و توقفِ قطعی`, async () => {
      for (let k = 0; k < 100; k++) {
        const rnd = prng(seed * 1000 + k);
        const c = controlledStore();
        const t = fakeTimer();
        const used = new Set<number>();
        const spy = { after: (fn: () => void, ms: number): unknown => (used.add(ms), t.timer.after(fn, ms)), cancel: (h: unknown): void => t.timer.cancel(h) };
        const made = createRatePurgeLoop(goodOptions(c.store, spy));
        if (!made.ok) throw new Error("config");
        const loop = made.value;
        let expectedTotal = 0;
        let prevTotal = 0;
        loop.start();
        for (let step = 0; step < 60; step++) {
          const a = rnd();
          const s0 = loop.status();
          if (a < 0.3) t.advance(Math.floor(rnd() * 2 * INTERVAL));
          else if (a < 0.7 && c.pending.length > 0) {
            const call = c.pending[Math.floor(rnd() * c.pending.length)]!;
            c.pending.splice(c.pending.indexOf(call), 1);
            const pick = rnd();
            const v: unknown = pick < 0.6 ? Math.floor(rnd() * (LIMIT + 1)) : pick < 0.7 ? LIMIT : pick < 0.8 ? -1 : pick < 0.9 ? LIMIT + 1 : "x";
            if (pick < 0.9 && rnd() < 0.15) call.reject(storeFailure("DB_ERROR", "42501"));
            else {
              const live = s0.inFlight && call.id === c.calls() && s0.state !== "idle";
              if (live && valid(v) && s0.state !== "halted") expectedTotal += v;
              call.resolve(v);
            }
          } else if (a < 0.8) void loop.stop();
          else if (a < 0.9) loop.start();
          await flush();
          const s = loop.status();
          expect(s.batches, "batches == فراخوانی‌های ذخیره").toBe(c.calls());
          expect(s.totalPurged, "totalPurged == جمعِ نتایجِ پذیرفته").toBe(expectedTotal);
          expect(s.totalPurged).toBeGreaterThanOrEqual(prevTotal);
          prevTotal = s.totalPurged;
          expect(t.pending(), "حداکثر یک زمان‌سنج").toBeLessThanOrEqual(1);
          if (s.inFlight) expect(t.pending(), "دستهٔ در جریان همیشه نگهبان دارد").toBe(1);
          for (const d of used) expect(ALLOWED.has(d), `فاصلهٔ زمان‌بندی‌شدهٔ غیرِمجاز ${d}`).toBe(true);
          if (s.lastOutcome === "ok") expect(s.lastFailure).toBeNull();
          if (s.consecutiveFailures > 0) expect(s.lastFailure).not.toBeNull();
          expect(s.lastRunPurged).toBeLessThanOrEqual(s.totalPurged);
        }
        // توقفِ قطعی: پس از stop (و گذشتنِ مهلت) هیچ دسته‌ای نمی‌آید
        const stopped = loop.stop();
        t.advance(DEADLINE);
        await stopped;
        const calls = c.calls();
        t.advance(INTERVAL * 20);
        await flush();
        expect(c.calls(), "پس از stop دسته‌ای نمی‌آید").toBe(calls);
        expect(loop.status().state).toBe("idle");
        expect(loop.status().inFlight).toBe(false);
      }
    });
  }
});
