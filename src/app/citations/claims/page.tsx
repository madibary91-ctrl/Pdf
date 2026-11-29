import { formatJalaliDate, jalaliFromInstant } from "@/modules/jalali-date";
import { CitationsModes } from "../modes-nav";
import { getStoredCorpusState } from "../stored-corpus-source";
import { ClaimsWorkbench } from "./claims-workbench";

// «امروز» باید در هر درخواست محاسبه شود، نه هنگام ساخت.
export const dynamic = "force-dynamic";

export default async function CitationsClaimsPage() {
  const stored = await getStoredCorpusState();
  const today = jalaliFromInstant(new Date());
  const formatted = today.ok ? formatJalaliDate(today.value, { digits: "latin" }) : null;
  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <CitationsModes current="claims" />
        <p className="text-xs font-medium text-gold-700">ماژول citation-verifier · لایهٔ ۱ (ارجاعِ ساختاریافته) · 🔴 بازبینی حقوقدان</p>
        <h1 className="text-2xl font-extrabold text-ink-900">راستی‌آزماییِ ارجاعِ ساختاریافته</h1>
        <p className="max-w-3xl text-sm leading-7 text-ink-700">
          خروجیِ ساختاریافتهٔ یک مدل (فهرستِ ارجاع‌هایی با شناسهٔ سند، ماده، تبصره/بند و نقل‌قولِ اختیاری) <b>در تاریخِ انتخابی</b> با پایگاهِ دانش سنجیده می‌شود.
          اصل: <b>ارجاعِ نامعتبر هرگز خروجی نمی‌شود</b> — کلیدِ ناشناخته (مثلاً غلطِ املاییِ <bdi dir="ltr">qoute</bdi>) و هر چیزِ نامعلوم یا تأییدنشده رد می‌شود.
          پایگاهِ پیش‌فرض <b>ساختگی</b> است و هیچ ارزشِ حقوقی ندارد؛ پردازش فقط در مرورگرِ شما انجام می‌شود؛ پایگاهِ ذخیره‌شده فقط خوانده می‌شود (هرگز نوشته یا مهاجرت نمی‌شود).
        </p>
      </header>
      <ClaimsWorkbench today={formatted !== null && formatted.ok ? formatted.value : "1404/01/01"} stored={stored} />
    </div>
  );
}
