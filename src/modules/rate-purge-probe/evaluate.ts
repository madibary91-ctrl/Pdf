/**
 * rate-purge-probe — ارزیابیِ خالصِ سه پروب (ADR-0106). جدولِ تصمیم (هر «نمی‌دانم» ⇒ ۵۰۳ برای startup/ready):
 *   - منبع نیست / خواندنش پرتاب شد / نمایش نامعتبر ⇒ state `unknown` (NOT_BOOTED / SOURCE_ERROR / INVALID_SNAPSHOT)
 *   - `disabled` (خاموشیِ صریحِ پیکربندی) ⇒ startup و ready ۲۰۰ (بدنه state=disabled می‌گوید؛ این «خاموش» است نه «سالم»)
 *   - `failed` (بوت شکست خورد) ⇒ ۵۰۳ با کدِ بسته
 *   - دستگیره starting/stopping/stopped ⇒ ۵۰۳
 *   - running بی‌حلقه ⇒ ۵۰۳ (LOOP_MISSING)؛ حلقهٔ halted ⇒ ۵۰۳ (LOOP_HALTED)؛ حلقهٔ stopping ⇒ ۵۰۳ (LOOP_STOPPING)
 *   - running و حلقهٔ idle/running: startup ۲۰۰؛ ready ۲۰۰ مگر `consecutiveFailures ≥ آستانه` (LOOP_FAILING)
 *   - `saturated` فقط هشدار در detail است (ready را ۵۰۳ نمی‌کند)
 * `live` برای هر نوعِ معتبر ۲۰۰ است: ریستارتِ فرایند خطای مجوزِ DELETE یا مهاجرت‌نشدن را درمان نمی‌کند و وبِ سالم را نباید کشت؛
 * وضعیت همچنان در بدنه می‌آید.
 */
import { parseSnapshot } from "./snapshot";
import { readSlot } from "./slot";
import type { Freshness, LoopView, ProbeBody, ProbeDetail, ProbeKind, ProbeReason, ProbeResult, ProbeState, Timing } from "./types";

/** حلقه با این‌همه شکستِ پیاپی «ناسالم» است و ready ۵۰۳ می‌شود (۳ = همان شمارِ آستانهٔ ADR-0104 برای «چند بارِ پیاپی»؛ تصمیمِ عامل، قابل‌بازبینی). */
export const FAILING_THRESHOLD = 3;

/**
 * تأخیرِ مجازِ زمان‌سنج پس از سررسیدِ پیشرفتِ حلقه (ADR-0107): تا ۳۰ ثانیه گذشته از `dueAtMs` هنوز «تازه» است (تأخیرِ حلقهٔ رویداد/GC/تیکِ دیرهنگام)؛
 * بیشتر ⇒ «زنده ولی ساکت». ثابتِ کد، نه env (همان دلیلِ آستانهٔ ۳ شکست: هر env سطحِ شکست‌بستهٔ تازه می‌خواهد)؛ کمترین `intervalMs` حلقه ۱ ثانیه است.
 */
export const STALE_GRACE_MS = 30_000;

export const PROBE_KINDS: readonly ProbeKind[] = Object.freeze(["live", "startup", "ready"] as const);
export const isProbeKind = (v: unknown): v is ProbeKind => typeof v === "string" && (PROBE_KINDS as readonly string[]).includes(v);

type Classified = Readonly<{ state: ProbeState; reason: ProbeReason | null; detail: ProbeDetail | null; startupOk: boolean; readyOk: boolean }>;

const unknownState = (reason: ProbeReason): Classified => ({ state: "unknown", reason, detail: null, startupOk: false, readyOk: false });

/** فقط برای حلقهٔ `running` و منبعِ مهرزده؛ وگرنه `undefined` (بدونِ سنجش). ساعتِ منبع از پشت‌افتادگیِ منفی محافظت می‌شود (`overdue ≥ 0`). */
function freshnessOf(loop: LoopView, timing: Timing | undefined): Freshness | undefined {
  if (timing === undefined || loop.state !== "running") return undefined;
  const lastSuccessAgeMs = timing.lastSuccessAtMs === null ? null : Math.max(0, timing.nowMs - timing.lastSuccessAtMs);
  if (timing.dueAtMs === null) return { status: "unknown", overdueMs: 0, lastSuccessAgeMs };
  const overdueMs = Math.max(0, timing.nowMs - timing.dueAtMs);
  return { status: overdueMs > STALE_GRACE_MS ? "stale" : "fresh", overdueMs, lastSuccessAgeMs };
}

function classify(store: unknown): Classified {
  const slot = readSlot(store);
  if (slot.kind !== "source") return unknownState("NOT_BOOTED");
  // خواندن و اعتبارسنجی هر دو در یک try: getterِ پرتابگرِ درونِ نمایش هم «SOURCE_ERROR» است، نه پرتاب به فراخوان.
  let snap: ReturnType<typeof parseSnapshot>;
  try {
    snap = parseSnapshot(slot.source.read());
  } catch {
    return unknownState("SOURCE_ERROR");
  }
  if (snap === null) return unknownState("INVALID_SNAPSHOT");
  if (snap.phase === "disabled") return { state: "disabled", reason: null, detail: null, startupOk: true, readyOk: true };
  if (snap.phase === "failed") return { state: "failed", reason: snap.code, detail: null, startupOk: false, readyOk: false };
  const loop = snap.loop;
  const detail: ProbeDetail | null =
    loop === null
      ? null
      : {
          loopState: loop.state,
          haltReason: loop.haltReason,
          runs: loop.runs,
          consecutiveFailures: loop.consecutiveFailures,
          lastFailure: loop.lastFailure,
          lastPgCode: loop.lastPgCode,
          saturated: loop.saturated,
        };
  if (snap.handle !== "running") return { state: snap.handle, reason: null, detail, startupOk: false, readyOk: false };
  if (loop === null) return { state: "running", reason: "LOOP_MISSING", detail, startupOk: false, readyOk: false };
  if (loop.state === "halted") return { state: "running", reason: "LOOP_HALTED", detail, startupOk: false, readyOk: false };
  if (loop.state === "stopping") return { state: "running", reason: "LOOP_STOPPING", detail, startupOk: false, readyOk: false };
  const fresh = freshnessOf(loop, snap.timing);
  const full: ProbeDetail | null = detail === null || fresh === undefined ? detail : { ...detail, freshness: fresh };
  // ترتیب: halted/stopping ⇒ failing (علتِ کدی‌تر) ⇒ stale (ساکت)؛ هر دو startup را نمی‌پرانند (بوت شد، سالم نیست).
  if (loop.consecutiveFailures >= FAILING_THRESHOLD) return { state: "running", reason: "LOOP_FAILING", detail: full, startupOk: true, readyOk: false };
  if (fresh?.status === "stale") return { state: "running", reason: "LOOP_STALE", detail: full, startupOk: true, readyOk: false };
  return { state: "running", reason: null, detail: full, startupOk: true, readyOk: true };
}

/** هرگز نمی‌پرتابد؛ نوعِ ناشناخته را فراخوان باید پیش‌تر رد کند (`isProbeKind`). */
export function probeRatePurge(store: unknown, kind: ProbeKind): ProbeResult {
  const c = classify(store);
  const ok = kind === "live" ? true : kind === "startup" ? c.startupOk : c.readyOk;
  const body: ProbeBody = { probe: kind, ok, state: c.state, reason: c.reason, detail: c.detail };
  return { httpStatus: ok ? 200 : 503, body };
}
