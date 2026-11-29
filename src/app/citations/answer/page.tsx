import { formatJalaliDate, jalaliFromInstant } from "@/modules/jalali-date";
import { CitationsModes } from "../modes-nav";
import { getStoredCorpusState } from "../stored-corpus-source";
import { AnswerWorkbench } from "./answer-workbench";

// «امروز» باید در هر درخواست محاسبه شود، نه هنگام ساخت.
export const dynamic = "force-dynamic";

export default async function CitationsAnswerPage() {
  const stored = await getStoredCorpusState();
  const today = jalaliFromInstant(new Date());
  const formatted = today.ok ? formatJalaliDate(today.value, { digits: "latin" }) : null;
  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <CitationsModes current="answer" />
        <p className="text-xs font-medium text-gold-700">ماژول citation-verifier · بازرسیِ خروجیِ ai-orchestrator · 🔴 بازبینی حقوقدان</p>
        <h1 className="text-2xl font-extrabold text-ink-900">بازرسیِ مستقلِ پاسخِ مدل</h1>
        <p className="max-w-3xl text-sm leading-7 text-ink-700">
          خروجیِ ارکستراتور (<bdi dir="ltr">Answer</bdi>) به ادعای خودش اعتماد نمی‌شود: <b>هم‌خوانیِ درونیِ</b> وضعیت، متن، ارجاع‌ها و نشانه‌های <bdi dir="ltr">[S1]</bdi>، سپس <b>بازتولیدِ هر ارجاع در تاریخِ خودِ پاسخ</b> (<bdi dir="ltr">asOf</bdi>) و در تاریخِ بازرسی (تا «کهنه‌شدن» دیده شود) با پایگاهِ دانش سنجیده می‌شود.
          «پذیرفته» یعنی ارجاع هست، در آن تاریخ معتبر است، تأییدشده است و نقل‌قول (اگر هست) درست است؛ <b>نه اینکه جملهٔ پاسخ از آن ماده نتیجه می‌شود</b> — خواندنِ پاسخ با حقوقدان است.
          پایگاهِ پیش‌فرض <b>ساختگی</b> است و هیچ ارزشِ حقوقی ندارد؛ پردازش فقط در مرورگرِ شما انجام می‌شود؛ پایگاهِ ذخیره‌شده فقط خوانده می‌شود (هرگز نوشته یا مهاجرت نمی‌شود).
        </p>
      </header>
      <AnswerWorkbench today={formatted !== null && formatted.ok ? formatted.value : "1404/01/01"} stored={stored} />
    </div>
  );
}
