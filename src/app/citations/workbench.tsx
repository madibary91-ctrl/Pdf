"use client";

import { useMemo, useState } from "react";
import { FICTIONAL_SAMPLE_CORPUS } from "@/modules/legal-kb-schema";
import { toPersianDigits } from "@/modules/persian-text";
import { Badge, Card, ErrorNote, Field, Stat, inputClass } from "../_components/ui";
import { MAX_CHECK_TEXT_CHARS, runCheck, type CheckView, type MentionItem, type Tone } from "./check-view";

const fa = (n: number | string) => toPersianDigits(String(n));
const SAMPLE_JSON = JSON.stringify(FICTIONAL_SAMPLE_CORPUS, null, 2);
/** نمونهٔ ساختگی: یک ارجاعِ معتبر، یک تأییدنشده، یک ماده‌ٔ ناموجود، یک ارجاعِ بی‌نامِ قانون و یک تبصره. */
const SAMPLE_TEXT =
  "طبق ماده ۲ قانون نمونه مهلت ثابت است و بنا بر ماده ۱ قانون نمونه نیز چنین است؛ ماده ۹ قانون نمونه هم این را تأیید می‌کند. " +
  "همچنین ماده ۱۰ آمده است و تبصره ۱ ماده ۲ قانون نمونه استثنا را بیان می‌کند.";

const TONE_MARK: Readonly<Record<Tone, string>> = {
  ok: "bg-emerald-100 text-emerald-900 ring-1 ring-emerald-300",
  warn: "bg-amber-100 text-amber-900 ring-1 ring-amber-300",
  risk: "bg-rose-100 text-rose-900 ring-1 ring-rose-300 line-through decoration-rose-500/70",
};
const TONE_BADGE: Readonly<Record<Tone, "ok" | "warn" | "risk">> = { ok: "ok", warn: "warn", risk: "risk" };

function Summary({ view }: { view: CheckView }) {
  const { summary, counts } = view;
  if (summary === "none") {
    return (
      <p role="status" className="rounded-xl border border-ink-200 bg-ink-50 px-4 py-3 text-xs leading-6 text-ink-800">
        هیچ ارجاعی شناسایی نشد. این <b>به‌معنی درست‌بودنِ متن نیست</b>: عددِ حروفی («ماده ده»)، «همین قانون»، ارجاعِ سند‌-نخست و «تبصره/بند» بدونِ ماده شناسایی نمی‌شوند.
      </p>
    );
  }
  if (summary === "all-accepted") {
    return (
      <p role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs leading-6 text-emerald-900">
        هر {fa(counts.total)} ارجاعِ شناسایی‌شده پذیرفته شد. (ارجاع‌های شناسایی‌نشده بررسی نشده‌اند.)
      </p>
    );
  }
  return (
    <p role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs leading-6 text-rose-900">
      {fa(counts.rejected)} از {fa(counts.total)} ارجاع <b>رد شد</b> و نباید به کاربر نمایش داده شود؛ در «متنِ پاک‌سازی‌شده» جایگزین شده‌اند.
    </p>
  );
}

function ItemRow({ item }: { item: MentionItem }) {
  return (
    <li className="rounded-lg border border-ink-100 bg-white px-3 py-2 text-xs leading-6 text-ink-800">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={TONE_BADGE[item.tone]}>{item.accepted ? "پذیرفته" : "رد شد"}</Badge>
        <b>{item.label}</b>
        {item.unverifiedEvidence && <Badge tone="warn">تأییدنشده توسط حقوقدان</Badge>}
      </div>
      <p className="mt-1 font-medium text-ink-900">«{item.text}»</p>
      <p className="mt-1 text-ink-700">{item.detail}</p>
      {item.validity !== null && <p className="mt-1 text-[11px] text-ink-500">بازهٔ اعتبارِ نسخهٔ منطبق: {item.validity}</p>}
    </li>
  );
}

function Result({ view }: { view: CheckView }) {
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(view.redacted);
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  };
  return (
    <div className="space-y-5">
      <Summary view={view} />
      <div className="grid grid-cols-3 gap-2">
        <Stat label="ارجاعِ شناسایی‌شده" value={fa(view.counts.total)} />
        <Stat label="پذیرفته" value={fa(view.counts.accepted)} />
        <Stat label="ردشده" value={fa(view.counts.rejected)} />
      </div>
      <Card title="متنِ علامت‌گذاری‌شده" hint="سبز: پذیرفته · زرد: پذیرفته‌شده با برچسبِ تأییدنشده یا منبعِ تأییدنشده · قرمز: رد">
        <p className="whitespace-pre-wrap text-sm leading-9 text-ink-900" data-testid="marked-text">
          {view.segments.map((s, i) =>
            s.kind === "plain" ? (
              <span key={i}>{s.text}</span>
            ) : (
              <mark key={i} title={`${s.item.label} — ${s.item.detail}`} className={`rounded px-1 py-0.5 ${TONE_MARK[s.item.tone]}`}>
                {s.text}
              </mark>
            ),
          )}
        </p>
      </Card>
      {view.items.length > 0 && (
        <Card title="حکمِ هر ارجاع">
          <ul className="space-y-2" aria-label="حکمِ هر ارجاع">
            {view.items.map((item) => (
              <ItemRow key={item.index} item={item} />
            ))}
          </ul>
        </Card>
      )}
      <Card title="متنِ پاک‌سازی‌شده" hint="ارجاع‌های ردشده با نشانهٔ «[ارجاع نامعتبر حذف شد]» عوض شده‌اند؛ این متن دوباره راستی‌آزمایی شده است.">
        <p className="whitespace-pre-wrap rounded-xl border border-ink-100 bg-ink-50/60 p-4 text-sm leading-8 text-ink-900" data-testid="redacted-text">
          {view.redacted}
        </p>
        <div className="mt-3 flex items-center gap-3">
          <button type="button" onClick={copy} className="rounded-lg border border-ink-200 px-3 py-1.5 text-xs text-ink-800 transition hover:bg-ink-50">
            کپی متنِ پاک‌سازی‌شده
          </button>
          <span role="status" className="text-[11px] text-ink-500">
            {copied === "done" ? "کپی شد." : copied === "failed" ? "کپی ممکن نشد؛ متن را دستی انتخاب کنید." : ""}
          </span>
        </div>
      </Card>
    </div>
  );
}

export function CitationsWorkbench({ today }: { today: string }) {
  const [corpusJson, setCorpusJson] = useState(SAMPLE_JSON);
  const [jalaliDate, setJalaliDate] = useState(today);
  const [text, setText] = useState(SAMPLE_TEXT);
  const [allowUnverified, setAllowUnverified] = useState(false);
  const [defaultDocumentId, setDefaultDocumentId] = useState("");

  const outcome = useMemo(() => runCheck({ corpusJson, jalaliDate, text, allowUnverified, defaultDocumentId }), [corpusJson, jalaliDate, text, allowUnverified, defaultDocumentId]);

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="space-y-5">
        <Card title="متنِ مورد بررسی" hint={`حداکثر ${fa(MAX_CHECK_TEXT_CHARS)} نویسه. نمونهٔ پیش‌فرض ساختگی است.`}>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="متنِ مورد بررسی"
            className={`${inputClass} h-48 resize-y leading-7`}
          />
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="تاریخِ سنجش (جلالی)" hint="ارجاع در همین روز سنجیده می‌شود.">
              <input value={jalaliDate} onChange={(e) => setJalaliDate(e.target.value)} dir="ltr" inputMode="numeric" className={`${inputClass} font-mono`} />
            </Field>
            <Field label="سندِ پیش‌فرض (اختیاری)" hint="شناسهٔ سندی که «ماده ۱۰» بدونِ نامِ قانون به آن نسبت داده شود.">
              <input value={defaultDocumentId} onChange={(e) => setDefaultDocumentId(e.target.value)} dir="ltr" placeholder="sample-law" className={`${inputClass} font-mono`} />
            </Field>
          </div>
          <label className="mt-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-6 text-amber-900">
            <input type="checkbox" checked={allowUnverified} onChange={(e) => setAllowUnverified(e.target.checked)} className="mt-1.5" />
            <span>
              <b>حالتِ بازبینیِ داخلی:</b> نسخه‌های تأییدنشده توسط حقوقدان هم پذیرفته شوند (با برچسبِ «تأییدنشده»). برای نمایش به کاربرِ نهایی <b>خاموش</b> بماند.
            </span>
          </label>
        </Card>

        <Card title="داده‌ی پایگاه (JSON)" hint="هر ویرایشی بلافاصله اعتبارسنجی می‌شود. نمونهٔ پیش‌فرض ساختگی است و هیچ ماده‌ٔ واقعی ندارد.">
          <textarea
            dir="ltr"
            spellCheck={false}
            value={corpusJson}
            onChange={(e) => setCorpusJson(e.target.value)}
            aria-label="JSON پایگاه دانش"
            className={`${inputClass} h-64 resize-y font-mono text-[11px] leading-5`}
          />
          <div className="mt-3">
            <button type="button" onClick={() => setCorpusJson(SAMPLE_JSON)} className="rounded-lg border border-ink-200 px-3 py-1.5 text-xs text-ink-800 transition hover:bg-ink-50">
              بازگرداندن نمونهٔ ساختگی
            </button>
          </div>
        </Card>
      </div>

      <div className="space-y-5">
        {outcome.ok ? (
          <Result view={outcome.value} />
        ) : outcome.error.kind === "corpus" ? (
          <Card title="پایگاهِ نامعتبر">
            <ErrorNote>پایگاه معتبر نیست ({fa(outcome.error.issues.length)} مسئله)؛ تا رفعِ آن‌ها هیچ ارجاعی سنجیده نمی‌شود.</ErrorNote>
            <ul className="mt-3 max-h-72 space-y-2 overflow-auto" aria-label="فهرست مسائل">
              {outcome.error.issues.map((i, k) => (
                <li key={k} className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs leading-6 text-rose-900">
                  <bdi dir="ltr" className="font-mono text-[11px]">{i.path}</bdi> — {i.message}
                </li>
              ))}
            </ul>
          </Card>
        ) : (
          <Card title="خطا">
            <ErrorNote>{outcome.error.message}</ErrorNote>
          </Card>
        )}
      </div>
    </div>
  );
}
