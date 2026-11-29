import { formatJalaliDate, jalaliFromInstant } from "@/modules/jalali-date";
import { CitationsWorkbench } from "./workbench";

// «امروز» باید در هر درخواست محاسبه شود، نه هنگام ساخت.
export const dynamic = "force-dynamic";

export default function CitationsPage() {
  const today = jalaliFromInstant(new Date());
  const formatted = today.ok ? formatJalaliDate(today.value, { digits: "latin" }) : null;
  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-medium text-gold-700">ماژول citation-verifier · لایهٔ ۳ · خالص · 🔴 بازبینی حقوقدان</p>
        <h1 className="mt-1 text-2xl font-extrabold text-ink-900">راستی‌آزمایی ارجاع‌ها در متن</h1>
        <p className="mt-2 max-w-3xl text-sm leading-7 text-ink-700">
          هر ارجاع به ماده، تبصره یا بند در متنِ شما (مثلاً پاسخِ یک مدل) با پایگاهِ دانش و <b>در تاریخِ انتخابی</b> سنجیده می‌شود.
          اصل: <b>ارجاعِ نامعتبر هرگز خروجی نمی‌شود</b> — هر چیزِ نامعلوم، مبهم یا تأییدنشده رد می‌شود، نه «احتمالاً درست».
          پایگاهِ پیش‌فرض <b>ساختگی</b> است و هیچ ارزشِ حقوقی ندارد؛ پردازش فقط در مرورگرِ شما انجام می‌شود.
        </p>
      </header>
      <CitationsWorkbench today={formatted !== null && formatted.ok ? formatted.value : "1404/01/01"} />
    </div>
  );
}
