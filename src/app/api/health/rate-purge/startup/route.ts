import { probeHttpResponse } from "@/modules/rate-purge-probe";

export const dynamic = "force-dynamic";

/** پروبِ «startup» حلقهٔ نگهداشتِ ذخیرهٔ نرخ (ADR-0106). `/api/health` و پروب‌های تسویه/سیاست بدونِ تغییر می‌مانند. */
export function GET(): Response {
  return probeHttpResponse(globalThis, "startup");
}
