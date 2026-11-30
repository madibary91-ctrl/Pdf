/**
 * rate-store-purge-bootstrap — سیاستِ محیط (ADR-0105). تابعِ خالص و بی‌پرتاب؛ ورودی `unknown`. هم‌الگوی `tool-policy-bootstrap/env.ts`:
 *  - **شکست‌بسته:** `RATE_PURGE_LOOP` فقط `on` یا `off` (یا نبودن/خالی = off)؛ هر مقدارِ دیگر (`ON`، `true`، `1`) رد می‌شود، نه حدس.
 *  - **غلط‌یابِ نام:** وقتی `on` است هر کلیدِ ناشناختهٔ `RATE_PURGE_*` خطاست؛ وقتی `off` است محیط نادیده می‌ماند.
 *  - **بی‌پیش‌فرضِ حدسی:** سه عددِ `INTERVAL_MS`، `ATTEMPT_DEADLINE_MS`، `STORE_STATEMENT_TIMEOUT_MS` الزامی‌اند (ADR-0104 بند ۵)؛ بازه و
 *    رابطه‌ها را `createRatePurgeLoop` و `createPgRateStore` می‌سنجند (منبعِ حقیقتِ یگانه؛ این‌جا کپی نمی‌شوند).
 *  - **اعداد:** فقط رقمِ لاتین و مثبت، بی‌صفرِ آغازین/علامت/نماد/فاصله. `JITTER_PERCENT` عددِ صحیحِ ۱..۵۰ است (اعشار در env نیست).
 *  - **هر کلید فقط یک بار خوانده می‌شود** (getterِ خصمانه دو پاسخ نمی‌دهد). مشکل‌ها فقط نامِ متغیرند، هرگز مقدار.
 */
import type { EnvResult } from "./types";

export const ENV_PREFIX = "RATE_PURGE_";
export const ENV_LOOP = "RATE_PURGE_LOOP";
export const ENV_INTERVAL_MS = "RATE_PURGE_INTERVAL_MS";
export const ENV_ATTEMPT_DEADLINE_MS = "RATE_PURGE_ATTEMPT_DEADLINE_MS";
export const ENV_STORE_STATEMENT_TIMEOUT_MS = "RATE_PURGE_STORE_STATEMENT_TIMEOUT_MS";
export const ENV_BATCH_LIMIT = "RATE_PURGE_BATCH_LIMIT";
export const ENV_MAX_BATCHES_PER_RUN = "RATE_PURGE_MAX_BATCHES_PER_RUN";
export const ENV_DRAIN_PAUSE_MS = "RATE_PURGE_DRAIN_PAUSE_MS";
export const ENV_RETRY_MS = "RATE_PURGE_RETRY_MS";
export const ENV_MAX_RETRY_MS = "RATE_PURGE_MAX_RETRY_MS";
export const ENV_JITTER_PERCENT = "RATE_PURGE_JITTER_PERCENT";
export const ENV_SCHEMA = "RATE_PURGE_SCHEMA";

/** فهرستِ بستهٔ متغیرها (آزمونِ منبع آن را با README و AGENTS.md هم‌خوان نگه می‌دارد). */
export const KNOWN_ENV: readonly string[] = Object.freeze([
  ENV_LOOP,
  ENV_INTERVAL_MS,
  ENV_ATTEMPT_DEADLINE_MS,
  ENV_STORE_STATEMENT_TIMEOUT_MS,
  ENV_BATCH_LIMIT,
  ENV_MAX_BATCHES_PER_RUN,
  ENV_DRAIN_PAUSE_MS,
  ENV_RETRY_MS,
  ENV_MAX_RETRY_MS,
  ENV_JITTER_PERCENT,
  ENV_SCHEMA,
]);

const DIGITS = /^[1-9][0-9]{0,9}$/;
export const JITTER_PERCENT_MAX = 50;

/** نامِ کلیدِ ناشناخته (نه مقدارش) با نویسه‌های قابل‌چاپ و کوتاه‌شده در پیام می‌آید. */
const safeName = (k: string): string => JSON.stringify(k.replace(/[^\x20-\x7e]/g, "?").slice(0, 48));

export function parseBootstrapEnv(raw: unknown): EnvResult {
  try {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, issues: ["env باید یک شیء ساده باشد."] };
    const src = raw as Record<string, unknown>;
    // عکسِ یک‌باره: هر کلید دقیقاً یک بار خوانده می‌شود.
    const snap = new Map<string, unknown>();
    for (const k of Object.keys(src)) if (k.startsWith(ENV_PREFIX)) snap.set(k, src[k]);
    const read = (name: string): unknown => snap.get(name);

    const loop = read(ENV_LOOP);
    if (loop === undefined || loop === "" || loop === "off") return { ok: true, value: Object.freeze({ enabled: false as const }) };
    if (loop !== "on") return { ok: false, issues: [`${ENV_LOOP} باید on یا off باشد.`] };

    const issues: string[] = [];
    for (const k of snap.keys()) if (!KNOWN_ENV.includes(k)) issues.push(`متغیرِ ناشناختهٔ ${safeName(k)} (پیشوندِ ${ENV_PREFIX} رزرو است).`);

    const intVar = (name: string, required: boolean): number | null => {
      const v = read(name);
      if (v === undefined || v === "") {
        if (required) issues.push(`${name} الزامی است.`);
        return null;
      }
      if (typeof v !== "string" || !DIGITS.test(v)) {
        issues.push(`${name} باید عددِ صحیحِ مثبتِ لاتین باشد.`);
        return null;
      }
      return Number(v);
    };

    const intervalMs = intVar(ENV_INTERVAL_MS, true);
    const attemptDeadlineMs = intVar(ENV_ATTEMPT_DEADLINE_MS, true);
    const storeStatementTimeoutMs = intVar(ENV_STORE_STATEMENT_TIMEOUT_MS, true);
    const batchLimit = intVar(ENV_BATCH_LIMIT, false);
    const maxBatchesPerRun = intVar(ENV_MAX_BATCHES_PER_RUN, false);
    const drainPauseMs = intVar(ENV_DRAIN_PAUSE_MS, false);
    const retryMs = intVar(ENV_RETRY_MS, false);
    const maxRetryMs = intVar(ENV_MAX_RETRY_MS, false);
    const jitterPercent = intVar(ENV_JITTER_PERCENT, false);
    if (jitterPercent !== null && jitterPercent > JITTER_PERCENT_MAX) issues.push(`${ENV_JITTER_PERCENT} باید ۱ تا ${JITTER_PERCENT_MAX} باشد.`);

    const schemaRaw = read(ENV_SCHEMA);
    let schema: string | null = null;
    if (schemaRaw !== undefined && schemaRaw !== "") {
      if (typeof schemaRaw !== "string") issues.push(`${ENV_SCHEMA} باید رشته باشد.`);
      else schema = schemaRaw;
    }

    if (issues.length > 0 || intervalMs === null || attemptDeadlineMs === null || storeStatementTimeoutMs === null) {
      return { ok: false, issues: Object.freeze([...issues]) };
    }
    return {
      ok: true,
      value: Object.freeze({
        enabled: true as const,
        intervalMs,
        attemptDeadlineMs,
        storeStatementTimeoutMs,
        batchLimit,
        maxBatchesPerRun,
        drainPauseMs,
        retryMs,
        maxRetryMs,
        jitterPercent,
        schema,
      }),
    };
  } catch {
    return { ok: false, issues: ["خواندنِ env ناموفق بود."] };
  }
}
