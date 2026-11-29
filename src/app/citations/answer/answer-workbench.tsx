"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { FICTIONAL_SAMPLE_CORPUS } from "@/modules/legal-kb-schema";
import { toPersianDigits } from "@/modules/persian-text";
import { Badge, Card, ErrorNote, Field, Stat, inputClass } from "../../_components/ui";
import { describeStored, isoToJalaliText, prepareCorpus, type StoredCorpusState, type Tone } from "../check-view";
import { SAMPLE_ANSWER_JSON } from "../answer-sample";
import { MAX_ANSWER_CITATIONS, MAX_ANSWER_JSON_CHARS, runAnswerAudit, type AnswerAudit, type AuditOutcome, type AuditRow, type RowStatus } from "../answer-audit";

const fa = (n: number | string) => toPersianDigits(String(n));
const SAMPLE_CORPUS_JSON = JSON.stringify(FICTIONAL_SAMPLE_CORPUS, null, 2);

const TONE_BADGE: Readonly<Record<Tone, "ok" | "warn" | "risk">> = { ok: "ok", warn: "warn", risk: "risk" };
const ROW_TONE: Readonly<Record<RowStatus, string>> = {
  ok: "border-emerald-200 bg-emerald-50/50",
  drifted: "border-amber-200 bg-amber-50/60",
  "not-reproduced": "border-rose-200 bg-rose-50/60",
};
const ROW_LABEL: Readonly<Record<RowStatus, string>> = {
  ok: "بازتولید شد",
  drifted: "کهنه شده",
  "not-reproduced": "بازتولید نشد",
};
const ROW_BADGE: Readonly<Record<RowStatus, "ok" | "warn" | "risk">> = { ok: "ok", drifted: "warn", "not-reproduced": "risk" };

function Outcome({ audit }: { audit: AnswerAudit }) {
  const { outcome, counts } = audit;
  const box = "rounded-xl border px-4 py-3 text-xs leading-6";
  const map: Readonly<Record<AuditOutcome, { role: "status" | "alert"; cls: string; body: React.ReactNode }>> = {
    "nothing-to-audit": {
      role: "status",
      cls: `${box} border-ink-200 bg-ink-50 text-ink-800`,
      body: (
        <>
          این پاسخ نمایش داده نمی‌شود (وضعیت <bdi dir="ltr">{audit.status}</bdi>) و ارجاعی ندارد؛ <b>این «معتبر» بودن نیست</b>، فقط چیزی برای بازرسی نبوده است.
        </>
      ),
    },
    pass: {
      role: "status",
      cls: `${box} border-emerald-300 bg-emerald-50 text-emerald-900`,
      body: (
        <>
          هم‌خوانیِ درونی سالم است و هر {fa(counts.claims)} ادعای ارجاع {audit.sameDate ? "در تاریخِ پاسخ" : "هم در تاریخِ پاسخ و هم در تاریخِ بازرسی"} بازتولید شد.
          <b> این یعنی ارجاع‌ها هستند و معتبرند، نه اینکه جمله‌های پاسخ از آن‌ها نتیجه می‌شود.</b>
        </>
      ),
    },
    drifted: {
      role: "alert",
      cls: `${box} border-amber-300 bg-amber-50 text-amber-900`,
      body: (
        <>
          {fa(counts.drifted)} ارجاع در تاریخِ پاسخ معتبر بود ولی در تاریخِ بازرسی دیگر پذیرفته نمی‌شود (نسخهٔ ماده عوض شده، منسوخ شده یا تأییدش برداشته شده). <b>پاسخ کهنه است</b>؛ پیش از تکیه بازبینی شود.
        </>
      ),
    },
    fail: {
      role: "alert",
      cls: `${box} border-rose-300 bg-rose-50 text-rose-900`,
      body: (
        <>
          <b>این پاسخ نباید به کاربر نمایش داده شود.</b>{" "}
          {audit.findings.length > 0 ? `${fa(audit.findings.length)} ناهم‌خوانیِ درونی` : ""}
          {audit.findings.length > 0 && counts.notReproduced > 0 ? " و " : ""}
          {counts.notReproduced > 0 ? `${fa(counts.notReproduced)} ارجاعِ بازتولیدنشده` : ""} دیده شد.
        </>
      ),
    },
  };
  const m = map[outcome];
  return (
    <div className="space-y-2" data-testid="audit-outcome" data-outcome={outcome}>
      <p role={m.role} className={m.cls}>
        {m.body}
      </p>
      {outcome !== "nothing-to-audit" && counts.okWithoutQuote > 0 && (
        <p role="note" data-testid="no-quote-note" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs leading-6 text-amber-900">
          {fa(counts.okWithoutQuote)} ارجاعِ بازتولیدشده <b>نقل‌قول نداشت</b>؛ فقط وجود و اعتبارِ زمانیِ آن‌ها سنجیده شده، نه عبارتِ نقل‌شده.
        </p>
      )}
    </div>
  );
}

function VerdictLine({ title, item }: { title: string; item: AuditRow["replay"] }) {
  return (
    <p className="mt-1 flex flex-wrap items-center gap-2 text-ink-700">
      <span className="text-ink-500">{title}:</span>
      <Badge tone={TONE_BADGE[item.tone]}>{item.accepted ? "پذیرفته" : "رد شد"}</Badge>
      <b>{item.label}</b>
      {item.unverifiedEvidence && <Badge tone="warn">تأییدنشده توسط حقوقدان</Badge>}
    </p>
  );
}

function Row({ row }: { row: AuditRow }) {
  return (
    <li className={`rounded-lg border px-3 py-2 text-xs leading-6 text-ink-800 ${ROW_TONE[row.status]}`} data-testid="audit-row" data-status={row.status}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={ROW_BADGE[row.status]}>{ROW_LABEL[row.status]}</Badge>
        <bdi dir="ltr" className="font-mono text-[11px] text-ink-500">
          {row.citationId}
        </bdi>
        {row.replay.accepted && !row.replay.quoteChecked && <Badge tone="neutral">بدونِ سنجشِ نقل‌قول</Badge>}
        {row.replay.accepted && row.replay.quoteChecked && <Badge tone="ok">نقل‌قول سنجیده شد</Badge>}
      </div>
      <p className="mt-1 font-medium text-ink-900">
        <bdi>{row.replay.refText}</bdi>
      </p>
      {row.replay.quote !== null && <p className="mt-1 text-ink-700">نقل‌قول: «{row.replay.quote}»</p>}
      <VerdictLine title="در تاریخِ پاسخ" item={row.replay} />
      {row.now !== null && <VerdictLine title="در تاریخِ بازرسی" item={row.now} />}
      <p className="mt-1 text-ink-700">{row.status === "drifted" && row.now !== null ? row.now.detail : row.replay.detail}</p>
      {row.replay.validity !== null && <p className="mt-1 text-[11px] text-ink-500">بازهٔ اعتبارِ نسخهٔ منطبق (در تاریخِ پاسخ): {row.replay.validity}</p>}
    </li>
  );
}

/** `stale`: متنِ داخلِ کادر از متنِ بازرسی‌شده جلوتر است؛ نتیجه کهنه است و نباید به آن تکیه شود (ADR-0088). */
function Result({ audit, stale }: { audit: AnswerAudit; stale: boolean }) {
  return (
    <div className={`space-y-5 transition-opacity ${stale ? "opacity-50" : ""}`} aria-busy={stale} data-testid="result-region">
      {stale && (
        <p role="status" data-testid="stale-note" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs leading-6 text-amber-900">
          در حال به‌روزرسانیِ نتیجه… نتیجهٔ زیر مالِ ورودیِ پیشین است و تا پایانِ بررسی به آن تکیه نشود.
        </p>
      )}
      <Outcome audit={audit} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="ارجاعِ پاسخ" value={fa(audit.counts.citations)} />
        <Stat label="بازتولیدشده" value={fa(audit.counts.ok)} />
        <Stat label="کهنه‌شده" value={fa(audit.counts.drifted)} />
        <Stat label="بازتولیدنشده" value={fa(audit.counts.notReproduced)} />
      </div>
      <p className="flex flex-wrap items-center gap-2 text-[11px] text-ink-700" data-testid="dates">
        <span>تاریخِ پاسخ (asOf): <bdi>{isoToJalaliText(audit.asOf)}</bdi></span>
        <span>·</span>
        <span>تاریخِ بازرسی: <bdi>{isoToJalaliText(audit.checkedOn)}</bdi></span>
        {audit.sameDate && <Badge tone="neutral">هر دو یکی‌اند؛ رانش سنجیده نشد</Badge>}
      </p>
      {audit.findings.length > 0 && (
        <Card title="ناهم‌خوانیِ درونیِ پاسخ" hint="بی‌نیاز از پایگاه؛ هر مورد یعنی پاسخ معیوب یا دست‌کاری‌شده است.">
          <ul className="space-y-2" aria-label="ناهم‌خوانی‌ها">
            {audit.findings.map((f, k) => (
              <li key={k} className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs leading-6 text-rose-900" data-testid="finding" data-code={f.code}>
                <b>{f.label}</b> — {f.message}
                {f.ids.length > 0 && (
                  <>
                    {" "}
                    <bdi dir="ltr" className="font-mono text-[11px]">{f.ids.join(", ")}</bdi>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {audit.rows.length > 0 && (
        <Card title="حکمِ هر ادعای ارجاع" hint="به‌ازای هر نقل‌قول یک ردیف؛ هیچ ردیفی بی‌صدا حذف نمی‌شود.">
          <ul className="space-y-2" aria-label="حکمِ هر ادعای ارجاع">
            {audit.rows.map((row, k) => (
              <Row key={k} row={row} />
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

type SourceChoice = "sample" | "stored";

/** `stored`: وضعیتِ خواندنِ پایگاهِ ذخیره‌شده از سرور. پیش‌فرضِ میز همیشه نمونهٔ ساختگی است. */
export function AnswerWorkbench({ today, stored }: { today: string; stored?: StoredCorpusState }) {
  const [source, setSource] = useState<SourceChoice>("sample");
  const [corpusJson, setCorpusJson] = useState(SAMPLE_CORPUS_JSON);
  const [jalaliDate, setJalaliDate] = useState(today);
  const [answerJson, setAnswerJson] = useState(SAMPLE_ANSWER_JSON);
  const [allowUnverified, setAllowUnverified] = useState(false);

  const storedReady = stored !== undefined && stored.kind === "ready" ? stored : null;
  const usingStored = source === "stored" && storedReady !== null;
  const activeJson = usingStored ? storedReady.json : corpusJson;
  const notice = stored === undefined ? null : describeStored(stored);

  // ADR-0088: پایگاه فقط با تغییرِ JSON ساخته می‌شود و سنجش با اولویتِ پایین‌تر از تایپ انجام می‌شود.
  const prepared = useMemo(() => prepareCorpus(activeJson), [activeJson]);
  const deferredAnswer = useDeferredValue(answerJson);
  const stale = deferredAnswer !== answerJson;

  const outcome = useMemo(
    () => runAnswerAudit({ corpusJson: activeJson, prepared, jalaliDate, answerJson: deferredAnswer, allowUnverified }),
    [activeJson, prepared, jalaliDate, deferredAnswer, allowUnverified],
  );

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="space-y-5">
        <Card title="پاسخِ ارکستراتور (JSON)" hint={`شیءِ Answer یا Result پیچیده‌اش ({ ok: true, value }); status، text، citations و asOf الزامی‌اند؛ هر ارجاع باید quotes (ولو تهی) داشته باشد؛ حداکثر ${fa(MAX_ANSWER_CITATIONS)} ارجاع و ${fa(MAX_ANSWER_JSON_CHARS)} نویسه. نمونهٔ پیش‌فرض ساختگی است.`}>
          <textarea
            dir="ltr"
            spellCheck={false}
            value={answerJson}
            onChange={(e) => setAnswerJson(e.target.value)}
            aria-label="JSON پاسخ"
            className={`${inputClass} h-72 resize-y font-mono text-[11px] leading-5`}
          />
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="تاریخِ بازرسی (جلالی)" hint="ارجاع‌ها علاوه بر asOf در همین روز هم سنجیده می‌شوند (کهنه‌شدن).">
              <input value={jalaliDate} onChange={(e) => setJalaliDate(e.target.value)} dir="ltr" inputMode="numeric" className={`${inputClass} font-mono`} />
            </Field>
            <div className="flex items-end">
              <button type="button" onClick={() => setAnswerJson(SAMPLE_ANSWER_JSON)} className="rounded-lg border border-ink-200 px-3 py-2 text-xs text-ink-800 transition hover:bg-ink-50">
                بازگرداندن نمونهٔ ساختگی
              </button>
            </div>
          </div>
          <label className="mt-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-6 text-amber-900">
            <input type="checkbox" checked={allowUnverified} onChange={(e) => setAllowUnverified(e.target.checked)} className="mt-1.5" />
            <span>
              <b>حالتِ بازبینیِ داخلی:</b> نسخه‌های تأییدنشده توسط حقوقدان هم پذیرفته شوند (با برچسبِ «تأییدنشده»). ارکستراتور همیشه بدونِ آن کار می‌کند؛ برای بازرسیِ هم‌سنگ <b>خاموش</b> بماند.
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
            <Result audit={outcome.value} stale={stale} />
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
