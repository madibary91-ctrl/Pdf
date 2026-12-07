/**
 * انتشارِ منبعِ پروبِ حلقهٔ نگهداشتِ نرخ (ADR-0106). گلوی بی‌I/O: نتیجهٔ بوتِ حلقه را (ساختاری، بی‌importِ ماژولِ بوت) به «منبعِ پروب»
 * روی ظرف تبدیل می‌کند تا `/api/health/rate-purge/*` وضعیتِ زنده را ببیند.
 *  - نتیجهٔ ناشناخته ⇒ چیزی نصب نمی‌شود ⇒ پروب `unknown`/۵۰۳ (شکست‌بسته)؛ هرگز نمی‌پرتابد.
 *  - منبع **هر بار** وضعیتِ دستگیره را می‌خواند (نه عکسِ لحظهٔ بوت).
 */
import { installProbeSource } from "@/modules/rate-purge-probe";

type StatusReader = { status: () => { state: unknown; loop: unknown } };

/**
 * مهرهای زمانِ کهنگی (ADR-0107): فقط اگر حلقه هر سه کلیدِ `dueAtMs`، `lastSuccessAtMs` و `observedAtMs` را (به‌عنوان ویژگیِ خودِ شیء) گزارش کرده باشد؛
 * وگرنه `undefined` ⇒ «گزارش‌نشده» و پروب سنجشی نمی‌کند. مقدارها خام می‌روند و اعتبارسنجی با پروب است (مقدارِ نامعتبر ⇒ ۵۰۳، نه نادیده).
 * ساعت از **خودِ حلقه** می‌آید (`observedAtMs`: همان ساعتِ تزریقیِ لحظهٔ خواندن)؛ این گلو ساعتی نمی‌شناسد و دو ساعتِ ناهم‌مقیاس را نمی‌سنجد.
 */
function timingOf(loop: unknown): { nowMs: unknown; dueAtMs: unknown; lastSuccessAtMs: unknown } | undefined {
  if (typeof loop !== "object" || loop === null) return undefined;
  if (!Object.hasOwn(loop, "dueAtMs") || !Object.hasOwn(loop, "lastSuccessAtMs") || !Object.hasOwn(loop, "observedAtMs")) return undefined;
  const l = loop as { dueAtMs: unknown; lastSuccessAtMs: unknown; observedAtMs: unknown };
  return { nowMs: l.observedAtMs, dueAtMs: l.dueAtMs, lastSuccessAtMs: l.lastSuccessAtMs };
}

export function publishRatePurgeProbe(store: unknown, outcome: unknown): boolean {
  try {
    if (typeof outcome !== "object" || outcome === null) return false;
    const o = outcome as { status?: unknown; code?: unknown; handle?: unknown };
    if (o.status === "disabled") return installProbeSource(store, { read: () => ({ phase: "disabled" }) });
    if (o.status === "failed") return installProbeSource(store, { read: () => ({ phase: "failed", code: o.code }) });
    if (o.status === "started") {
      const h = o.handle as StatusReader | null | undefined;
      if (typeof h !== "object" || h === null || typeof h.status !== "function") return false;
      return installProbeSource(store, {
        read: () => {
          const s = h.status();
          const timing = timingOf(s.loop);
          return timing === undefined ? { phase: "active", handle: s.state, loop: s.loop } : { phase: "active", handle: s.state, loop: s.loop, timing };
        },
      });
    }
    return false;
  } catch {
    return false;
  }
}
