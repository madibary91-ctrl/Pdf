"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { FICTIONAL_SAMPLE_CORPUS } from "@/modules/legal-kb-schema";
import { toPersianDigits } from "@/modules/persian-text";
import { Badge, Card, ErrorNote, Field, Stat, inputClass } from "../../_components/ui";
import { describeStored, prepareCorpus, type StoredCorpusState, type Tone } from "../check-view";
import { SAMPLE_CLAIMS_JSON } from "../claims-sample";
import { MAX_CLAIMS, MAX_CLAIMS_JSON_CHARS, runClaimsCheck, type ClaimItem, type ClaimsView } from "../claims-view";

const fa = (n: number | string) => toPersianDigits(String(n));
const SAMPLE_CORPUS_JSON = JSON.stringify(FICTIONAL_SAMPLE_CORPUS, null, 2);

const TONE_BADGE: Readonly<Record<Tone, "ok" | "warn" | "risk">> = { ok: "ok", warn: "warn", risk: "risk" };
const TONE_ROW: Readonly<Record<Tone, string>> = {
  ok: "border-emerald-200 bg-emerald-50/50",
  warn: "border-amber-200 bg-amber-50/60",
  risk: "border-rose-200 bg-rose-50/60",
};

function Summary({ view }: { view: ClaimsView }) {
  const { summary, counts } = view;
  if (summary === "none") {
    return (
      <p role="status" className="rounded-xl border border-ink-200 bg-ink-50 px-4 py-3 text-xs leading-6 text-ink-800">
        هیچ ارجاعی وارد نشده است. فهرستِ تهی <b>به‌معنی معتبر بودنِ پاسخ نیست</b>؛ فقط چیزی برای سنجیدن نبوده است.
      </p>
    );
  }
  if (summary === "all-accepted") {
    return (
      <div className="space-y-2">
        <p role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs leading-6 text-emerald-900">
          هر {fa(counts.total)} ارجاع پذیرفته شد.
        </p>
        {counts.acceptedWithoutQuote > 0 && (
          <p role="note" data-testid="no-quote-note" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs leading-6 text-amber-900">
            {fa(counts.acceptedWithoutQuote)} ارجاعِ پذیرفته‌شده <b>نقل‌قول نداشت</b>؛ فقط وجود و اعتبارِ زمانیِ آن‌ها سنجیده شده، نه درستیِ عبارتِ نقل‌شده.
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <p role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs leading-6 text-rose-900">
        {fa(counts.rejected)} از {fa(counts.total)} ارجاع <b>رد شد</b> و نباید به کاربر نمایش داده شود؛ فقط «خروجیِ امن» (ارجاع‌های پذیرفته) قابلِ استفاده است.
      </p>
      {counts.acceptedWithoutQuote > 0 && (
        <p role="note" data-testid="no-quote-note" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs leading-6 text-amber-900">
          {fa(counts.acceptedWithoutQuote)} ارجاعِ پذیرفته‌شده <b>نقل‌قول نداشت</b>؛ فقط وجود و اعتبارِ زمانیِ آن‌ها سنجیده شده.
        </p>
      )}
    </div>
  );
}

function Row({ item }: { item: ClaimItem }) {
  return (
    <li className={`rounded-lg border px-3 py-2 text-xs leading-6 text-ink-800 ${TONE_ROW[item.tone]}`} data-testid="claim-row">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={TONE_BADGE[item.tone]}>{item.accepted ? "پذیرفته" : "رد شد"}</Badge>
        <b>{item.label}</b>
        {item.unverifiedEvidence && <Badge tone="warn">تأییدنشده توسط حقوقدان</Badge>}
        {item.accepted && !item.quoteChecked && <Badge tone="neutral">بدونِ سنجشِ نقل‌قول</Badge>}
        {item.accepted && item.quoteChecked && <Badge tone="ok">نقل‌قول سنجیده شد</Badge>}
      </div>
      <p className="mt-1 font-medium text-ink-900">
        <span className="text-ink-500">{fa(item.index + 1)}.</span> <bdi>{item.refText}</bdi>
      </p>
      {item.quote !== null && <p className="mt-1 text-ink-700">نقل‌قول: «{item.quote}»</p>}
      <p className="mt-1 text-ink-700">{item.detail}</p>
      {item.validity !== null && <p className="mt-1 text-[11px] text-ink-500">بازهٔ اعتبارِ نسخهٔ منطبق: {item.validity}</p>}
    </li>
  );
}

/** `stale`: متنِ داخلِ کادر از متنِ بررسی‌شده جلوتر است؛ نتیجه کهنه است و نباید کپی/تکیه شود (ADR-0088). */
function Result({ view, stale }: { view: ClaimsView; stale: boolean }) {
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const copy = async () => {
    if (stale) return;
    try {
      await navigator.clipboard.writeText(view.acceptedJson);
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  };
  return (
    <div className={`space-y-5 transition-opacity ${stale ? "opacity-50" : ""}`} aria-busy={stale} data-testid="result-region">
      {stale && (
        <p role="status" data-testid="stale-note" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs leading-6 text-amber-900">
          در حال به‌روزرسانیِ نتیجه… نتیجهٔ زیر مالِ ورودیِ پیشین است و تا پایانِ بررسی قابلِ کپی نیست.
        </p>
      )}
      <Summary view={view} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="ارجاعِ واردشده" value={fa(view.counts.total)} />
        <Stat label="پذیرفته" value={fa(view.counts.accepted)} />
        <Stat label="ردشده" value={fa(view.counts.rejected)} />
        <Stat label="ورودیِ نامعتبر" value={fa(view.counts.malformedInput)} />
      </div>
      {view.items.length > 0 && (
        <Card title="حکمِ هر ارجاع" hint="به‌ترتیبِ ورودی؛ هیچ ردیفی بی‌صدا حذف نمی‌شود.">
          <ul className="space-y-2" aria-label="حکمِ هر ارجاع">
            {view.items.map((item) => (
              <Row key={item.index} item={item} />
            ))}
          </ul>
        </Card>
      )}
      <Card title="خروجیِ امن (فقط ارجاع‌های پذیرفته)" hint="شکلِ متعارفِ ارجاع‌های پذیرفته‌شده؛ این فهرست دوباره راستی‌آزمایی شده است و فقط در همان تاریخِ سنجش معتبر است.">
        <pre dir="ltr" className="max-h-72 overflow-auto whitespace-pre-wrap rounded-xl border border-ink-100 bg-ink-50/60 p-4 font-mono text-[11px] leading-5 text-ink-900" data-testid="accepted-json">
          {view.acceptedJson}
        </pre>
        <div className="mt-3 flex items-center gap-3">
          <button type="button" onClick={copy} disabled={stale} className="rounded-lg disabled:cursor-not-allowed disabled:opacity-50 border border-ink-200 px-3 py-1.5 text-xs text-ink-800 transition hover:bg-ink-50">
            کپی خروجیِ امن
          </button>
          <span role="status" className="text-[11px] text-ink-500">
            {copied === "done" ? "کپی شد." : copied === "failed" ? "کپی ممکن نشد؛ متن را دستی انتخاب کنید." : ""}
          </span>
        </div>
      </Card>
    </div>
  );
}

type SourceChoice = "sample" | "stored";

/** `stored`: وضعیتِ خواندنِ پایگاهِ ذخیره‌شده از سرور. پیش‌فرضِ میز همیشه نمونهٔ ساختگی است. */
export function ClaimsWorkbench({ today, stored }: { today: string; stored?: StoredCorpusState }) {
  const [source, setSource] = useState<SourceChoice>("sample");
  const [corpusJson, setCorpusJson] = useState(SAMPLE_CORPUS_JSON);
  const [jalaliDate, setJalaliDate] = useState(today);
  const [claimsJson, setClaimsJson] = useState(SAMPLE_CLAIMS_JSON);
  const [allowUnverified, setAllowUnverified] = useState(false);

  const storedReady = stored !== undefined && stored.kind === "ready" ? stored : null;
  const usingStored = source === "stored" && storedReady !== null;
  const activeJson = usingStored ? storedReady.json : corpusJson;
  const notice = stored === undefined ? null : describeStored(stored);

  // ADR-0088: پایگاه فقط با تغییرِ JSON ساخته می‌شود و سنجش با اولویتِ پایین‌تر از تایپ انجام می‌شود.
  const prepared = useMemo(() => prepareCorpus(activeJson), [activeJson]);
  const deferredClaims = useDeferredValue(claimsJson);
  const stale = deferredClaims !== claimsJson;

  const outcome = useMemo(
    () => runClaimsCheck({ corpusJson: activeJson, prepared, jalaliDate, claimsJson: deferredClaims, allowUnverified }),
    [activeJson, prepared, jalaliDate, deferredClaims, allowUnverified],
  );

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="space-y-5">
        <Card title="ارجاع‌های مورد بررسی (JSON)" hint={`آرایه‌ای از { ref: { documentId, article, subpart }, quote? }؛ حداکثر ${fa(MAX_CLAIMS)} ارجاع و ${fa(MAX_CLAIMS_JSON_CHARS)} نویسه. نمونهٔ پیش‌فرض ساختگی است.`}>
          <textarea
            dir="ltr"
            spellCheck={false}
            value={claimsJson}
            onChange={(e) => setClaimsJson(e.target.value)}
            aria-label="JSON ارجاع‌ها"
            className={`${inputClass} h-72 resize-y font-mono text-[11px] leading-5`}
          />
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="تاریخِ سنجش (جلالی)" hint="ارجاع در همین روز سنجیده می‌شود.">
              <input value={jalaliDate} onChange={(e) => setJalaliDate(e.target.value)} dir="ltr" inputMode="numeric" className={`${inputClass} font-mono`} />
            </Field>
            <div className="flex items-end">
              <button type="button" onClick={() => setClaimsJson(SAMPLE_CLAIMS_JSON)} className="rounded-lg border border-ink-200 px-3 py-2 text-xs text-ink-800 transition hover:bg-ink-50">
                بازگرداندن نمونهٔ ساختگی
              </button>
            </div>
          </div>
          <label className="mt-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-6 text-amber-900">
            <input type="checkbox" checked={allowUnverified} onChange={(e) => setAllowUnverified(e.target.checked)} className="mt-1.5" />
            <span>
              <b>حالتِ بازبینیِ داخلی:</b> نسخه‌های تأییدنشده توسط حقوقدان هم پذیرفته شوند (با برچسبِ «تأییدنشده»). برای نمایش به کاربرِ نهایی <b>خاموش</b> بماند.
            </span>
          </label>
        </Card>

        {stored !== undefined && notice !== null && (
          <Card title="منبعِ پایگاه" hint="پیش‌فرض نمونهٔ ساختگی است؛ پایگاهِ ذخیره‌شده فقط با انتخابِ صریح به‌کار می‌رود.">
            <div className="flex flex-wrap gap-2" role="group" aria-label="منبعِ پایگاه">
              <button
                type="button"
                aria-pressed={!usingStored}
                onClick={() => setSource("sample")}
                className={`rounded-lg border px-3 py-1.5 text-xs transition ${!usingStored ? "border-ink-900 bg-ink-900 text-white" : "border-ink-200 text-ink-800 hover:bg-ink-50"}`}
              >
                نمونهٔ ساختگی / JSON دستی
              </button>
              <button
                type="button"
                aria-pressed={usingStored}
                disabled={storedReady === null}
                onClick={() => setSource("stored")}
                className={`rounded-lg border px-3 py-1.5 text-xs transition disabled:cursor-not-allowed disabled:opacity-50 ${usingStored ? "border-ink-900 bg-ink-900 text-white" : "border-ink-200 text-ink-800 hover:bg-ink-50"}`}
              >
                پایگاهِ ذخیره‌شده
              </button>
            </div>
            <div className="mt-3 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone={TONE_BADGE[notice.tone]}>{notice.title}</Badge>
              </div>
              <p className="text-[11px] leading-6 text-ink-700">{notice.detail}</p>
              {storedReady !== null && (
                <p className="text-[11px] text-ink-500">
                  اثرِ انگشت: <bdi dir="ltr" className="font-mono">{storedReady.fingerprint}</bdi>
                </p>
              )}
            </div>
          </Card>
        )}

        {usingStored ? null : (
          <Card title="داده‌ی پایگاه (JSON)" hint="هر ویرایشی بلافاصله اعتبارسنجی می‌شود. نمونهٔ پیش‌فرض ساختگی است و هیچ ماده‌ٔ واقعی ندارد.">
            <textarea
              dir="ltr"
              spellCheck={false}
              value={corpusJson}
              onChange={(e) => setCorpusJson(e.target.value)}
              aria-label="JSON پایگاه دانش"
              className={`${inputClass} h-56 resize-y font-mono text-[11px] leading-5`}
            />
            <div className="mt-3">
              <button type="button" onClick={() => setCorpusJson(SAMPLE_CORPUS_JSON)} className="rounded-lg border border-ink-200 px-3 py-1.5 text-xs text-ink-800 transition hover:bg-ink-50">
                بازگرداندن نمونهٔ ساختگی
              </button>
            </div>
          </Card>
        )}
      </div>

      <div className="space-y-5">
        {outcome.ok ? (
          <>
            <p className="flex flex-wrap items-center gap-2 text-[11px] text-ink-700" data-testid="source-tag">
              <span>پایگاهِ این نتیجه:</span>
              {usingStored && storedReady !== null ? (
                <Badge tone="ok">{`پایگاهِ ذخیره‌شده · اثرِ انگشت ${storedReady.fingerprint}`}</Badge>
              ) : corpusJson === SAMPLE_CORPUS_JSON ? (
                <Badge tone="warn">نمونهٔ ساختگی — بدونِ ارزشِ حقوقی</Badge>
              ) : (
                <Badge tone="warn">JSON دستی — تأییدنشده</Badge>
              )}
            </p>
            <Result view={outcome.value} stale={stale} />
          </>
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
