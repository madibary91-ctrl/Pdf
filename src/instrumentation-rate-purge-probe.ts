/**
 * انتشارِ منبعِ پروبِ حلقهٔ نگهداشتِ نرخ (ADR-0106). گلوی بی‌I/O: نتیجهٔ بوتِ حلقه را (ساختاری، بی‌importِ ماژولِ بوت) به «منبعِ پروب»
 * روی ظرف تبدیل می‌کند تا `/api/health/rate-purge/*` وضعیتِ زنده را ببیند.
 *  - نتیجهٔ ناشناخته ⇒ چیزی نصب نمی‌شود ⇒ پروب `unknown`/۵۰۳ (شکست‌بسته)؛ هرگز نمی‌پرتابد.
 *  - منبع **هر بار** وضعیتِ دستگیره را می‌خواند (نه عکسِ لحظهٔ بوت).
 */
import { installProbeSource } from "@/modules/rate-purge-probe";

type StatusReader = { status: () => { state: unknown; loop: unknown } };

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
          return { phase: "active", handle: s.state, loop: s.loop };
        },
      });
    }
    return false;
  } catch {
    return false;
  }
}
