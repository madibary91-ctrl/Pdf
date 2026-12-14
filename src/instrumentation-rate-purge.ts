/**
 * ترکیبِ سمتِ Node برای حلقهٔ نگهداشتِ ذخیرهٔ نرخ (ADR-0105). تنها جایی که `process.env`، `globalThis`، `Date`، `Math.random`، `console`
 * و `@/db` برای این حلقه کنار هم می‌آیند؛ سیاست (env، اعتبارسنجی، singleton، خاموشی) همه در `rate-store-purge-bootstrap` آزموده است.
 *  - پیش‌فرضِ `RATE_PURGE_LOOP` خاموش است ⇒ بدونِ تنظیمِ صریح هیچ حلقه/اتصالِ تازه‌ای نیست و رفتارِ امروز بی‌تغییر می‌ماند.
 *  - اجارهٔ استخر همان `openSharedDatabase` است؛ خاموشیِ حلقه فقط `release` می‌کند (استخر را میزبان‌ها/Next می‌بندند) و **هرگز `exit` نمی‌زند**.
 */
import { startRatePurgeBootstrap } from "@/modules/rate-store-purge-bootstrap";
import type { PurgeBootstrapEvent } from "@/modules/rate-store-purge-bootstrap";
import { createNodeSignalSource } from "@/modules/settlement-host";
import { createNodeTimer } from "@/modules/settlement-runtime";
import { publishRatePurgeProbe } from "./instrumentation-rate-purge-probe";
import { openSharedDatabase } from "./instrumentation-shared";

export async function registerRatePurge(): Promise<void> {
  const outcome = await startRatePurgeBootstrap({
    env: process.env,
    store: globalThis,
    openDatabase: openSharedDatabase,
    timer: createNodeTimer(),
    clock: { now: () => Date.now() },
    random: () => Math.random(),
    signals: createNodeSignalSource(),
    // ناظرِ کهنگیِ «زنده ولی ساکت» (ADR-0109): هر ۳۰ ثانیه؛ هم‌مقیاسِ تأخیرِ مجازِ پروب. تنها وقتی `RATE_PURGE_LOOP=on` است زمان‌سنجی ساخته می‌شود.
    staleWatchEveryMs: 30_000,
    log: (event: PurgeBootstrapEvent) => console.log(JSON.stringify({ scope: "rate-purge", ...event })),
  });
  // منبعِ پروبِ `/api/health/rate-purge/*` (ADR-0106): انتشارش هرگز بوتِ سرور را نمی‌شکند؛ نصب‌نشدن ⇒ پروب unknown/۵۰۳.
  if (!publishRatePurgeProbe(globalThis, outcome)) console.error(JSON.stringify({ scope: "rate-purge", type: "probe.publish.skipped" }));
}
