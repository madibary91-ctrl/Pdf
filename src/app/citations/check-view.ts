/**
 * مدل نمایشِ «میز راستی‌آزمایی ارجاع» (ADR-0086) — منطقِ خالصِ صفحهٔ `/citations`.
 * فقط مصرف‌کنندهٔ رابطِ عمومیِ `citation-verifier`، `legal-kb-schema` و `jalali-date` است؛ هیچ قانون، ماده یا حکمی از خودش ندارد.
 * اصول (همان اصلِ ماژول: «ارجاع نامعتبر هرگز خروجی نمی‌شود»):
 *  - **فقط `accepted` سبز/زرد است.** هر حکم/وضعیتِ دیگر رد و قرمز/هشدار نشان داده می‌شود؛ فهرستِ برچسب‌ها `Record` کامل است تا
 *    افزودنِ حکمِ تازه به ماژول بدونِ برچسب در زمانِ کامپایل بشکند.
 *  - **بخش‌بندیِ متن اثبات‌پذیر است:** الحاقِ همهٔ بخش‌ها = متنِ اصلی. اگر بازه‌ها با متن نخوانند (هم‌پوشان، خارج از متن، ناهمخوان)
 *    نتیجه خطا است و هیچ «پاک/سبزی» نمایش داده نمی‌شود.
 *  - **متنِ پاک‌سازی‌شده دوباره راستی‌آزمایی می‌شود**؛ اگر هنوز ارجاعِ ردشده دارد، به‌جای نمایشِ آن خطا برمی‌گردد (کمربندِ دوم).
 *  - «هیچ ارجاعی شناسایی نشد» با «همه معتبرند» یکی نیست: حالتِ جدا (`none`) با هشدارِ محدودیت‌های شناسایی.
 *  - حالتِ «تأییدنشده هم بپذیر» فقط برای بازبینیِ داخلی است؛ پیش‌فرض خاموش (ADR-0003)، و نتیجه‌اش همیشه با برچسبِ «تأییدنشده» می‌آید.
 */
import { checkText, redactRejected, type MentionStatus, type TextCheck, type VerdictCode } from "@/modules/citation-verifier";
import { buildCorpusIndex, loadCorpusFromJson, type CorpusIndex, type CorpusIssue } from "@/modules/legal-kb-schema";
import { formatJalaliDate, gregorianToJalali, jalaliToGregorian, parseJalaliDate } from "@/modules/jalali-date";
import { err, ok, type Result } from "@/modules/shared-types";

/** سقفِ طولِ متنِ ورودی؛ پردازش در مرورگر است و متنِ بسیار بلند صفحه را قفل می‌کند. */
export const MAX_CHECK_TEXT_CHARS = 20_000;

export type Tone = "ok" | "warn" | "risk";

/** برچسبِ فارسیِ هر حکمِ نهایی (فهرستِ بسته؛ `Record` کامل). */
export const VERDICT_LABEL: Readonly<Record<VerdictCode, string>> = {
  valid: "معتبر و تأییدشده",
  "unverified-source": "منبعِ تأییدنشده",
  "unknown-document": "سند در پایگاه نیست",
  "unknown-article": "ماده در پایگاه نیست",
  "unknown-subpart": "تبصره/بند در پایگاه نیست",
  "not-yet-in-force": "هنوز لازم‌الاجرا نبوده",
  "no-longer-in-force": "دیگر معتبر نیست",
  gap: "شکافِ اعتبار",
  "quote-mismatch": "نقل‌قول نمی‌خواند",
  malformed: "شکلِ ارجاع نامعتبر",
};

/** برچسبِ فارسیِ وضعیتِ شناساییِ ارجاع در متنِ آزاد (پیش از سنجش با پایگاه). */
export const MENTION_STATUS_LABEL: Readonly<Record<MentionStatus, string>> = {
  resolved: "شناسایی‌شده",
  "no-document": "بدونِ نامِ قانون",
  "ambiguous-document": "نامِ قانونِ مبهم",
  "unknown-document": "قانونِ ناشناخته",
  malformed: "شمارهٔ نامعتبر",
  "unsupported-form": "شکلِ پشتیبانی‌نشده",
};

export type MentionItem = Readonly<{
  index: number;
  text: string;
  accepted: boolean;
  tone: Tone;
  /** برچسبِ کوتاهِ نتیجه (حکم یا وضعیتِ شناسایی). */
  label: string;
  /** توضیحِ فارسیِ ماژول (حکم یا دلیلِ شناسایی)؛ از خودِ ماژول می‌آید. */
  detail: string;
  /** بازهٔ اعتبارِ نسخهٔ منطبق به‌صورتِ متنِ جلالی (اگر ارجاع به نسخه‌ای واقعی رسیده). */
  validity: string | null;
  /** نسخه‌ای که تطبیق یافته هنوز حقوقدان تأیید نکرده است. */
  unverifiedEvidence: boolean;
}>;

export type Segment =
  | Readonly<{ kind: "plain"; text: string }>
  | Readonly<{ kind: "mention"; text: string; item: MentionItem }>;

export type CheckSummary = "none" | "all-accepted" | "has-rejected";

export type CheckView = Readonly<{
  summary: CheckSummary;
  counts: Readonly<{ total: number; accepted: number; rejected: number }>;
  segments: readonly Segment[];
  items: readonly MentionItem[];
  /** متنِ بدونِ ارجاعِ ردشده؛ فقط وقتی دوباره‌راستی‌آزمایی‌اش پاک بود. */
  redacted: string;
}>;

export type CheckInput = Readonly<{
  corpusJson: string;
  /** تاریخِ جلالیِ سنجش، مثلاً `1404/05/10`. */
  jalaliDate: string;
  text: string;
  allowUnverified: boolean;
  /** سندِ پیش‌فرضِ ارجاع‌های بدونِ نامِ قانون؛ خالی = ندارد. */
  defaultDocumentId: string;
  /**
   * پایگاهِ آماده‌شده (ADR-0088): فقط **راهنمای کش** است، نه منبعِ حقیقت. فقط وقتی به‌کار می‌رود که `prepared.json === corpusJson` باشد؛
   * در غیرِ این صورت (یا نبودن) پایگاه از `corpusJson` دوباره ساخته می‌شود. پس نتیجه همیشه حکمِ همان `corpusJson` است.
   */
  prepared?: PreparedCorpus | undefined;
}>;

/** پایگاهِ پارس‌شده و اعتبارسنجی‌شده همراهِ JSONِ مبدأ؛ پس از هر تغییرِ متن دوباره ساخته نمی‌شود (ADR-0088). */
export type PreparedCorpus = Readonly<{ json: string; index: Result<CorpusIndex, readonly CorpusIssue[]> }>;

export type CheckFailure =
  | Readonly<{ kind: "corpus"; issues: readonly CorpusIssue[] }>
  | Readonly<{ kind: "date" | "input" | "internal"; message: string }>;

const fail = <E>(error: E): Result<never, E> => ({ ok: false, error });
const pad = (n: number, w: number): string => String(n).padStart(w, "0");

/** تاریخِ جلالیِ متنی → ISO میلادی (`YYYY-MM-DD`)، با پیامِ فارسیِ خطا. */
export function jalaliTextToIso(text: string): Result<string> {
  const p = parseJalaliDate(text);
  if (!p.ok) return err(p.error.code, p.error.message);
  const g = jalaliToGregorian(p.value);
  if (!g.ok) return err(g.error.code, g.error.message);
  return ok(`${pad(g.value.year, 4)}-${pad(g.value.month, 2)}-${pad(g.value.day, 2)}`);
}

/** ISO میلادی → متنِ جلالی برای نمایش؛ اگر نشد همان ISO (هرگز نمی‌پرتابد). */
export function isoToJalaliText(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (m === null) return iso;
  const j = gregorianToJalali({ year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) });
  if (!j.ok) return iso;
  const f = formatJalaliDate(j.value);
  return f.ok ? f.value : iso;
}

/** متنِ فارسیِ بازهٔ اعتبارِ یک نسخه (مشترک با میزِ ارجاعِ ساختاریافته؛ ADR-0089). */
export function validityText(from: string, to: string | null): string {
  return to === null
    ? `از ${isoToJalaliText(from)} تا کنون`
    : `از ${isoToJalaliText(from)} تا ${isoToJalaliText(to)} (روزِ پایان دیگر معتبر نیست)`;
}

function toItems(check: TextCheck): readonly MentionItem[] {
  return check.mentions.map((c, index): MentionItem => {
    const { mention, verdict } = c;
    if (verdict === null) {
      // شناسایی‌نشده/نسبت‌ناپذیر: همیشه رد (شکست‌به‌سمت‌ایمنی).
      return { index, text: mention.text, accepted: false, tone: "risk", label: MENTION_STATUS_LABEL[mention.status], detail: mention.reason, validity: null, unverifiedEvidence: false };
    }
    // پذیرش فقط وقتی هر دو منبعِ حقیقت (نتیجهٔ متن و حکم) هم‌نظرند.
    const accepted = c.accepted && verdict.accepted;
    const ev = verdict.evidence;
    const unverifiedEvidence = ev !== null && !ev.verified;
    const tone: Tone = accepted ? (unverifiedEvidence ? "warn" : "ok") : verdict.code === "unverified-source" ? "warn" : "risk";
    return {
      index,
      text: mention.text,
      accepted,
      tone,
      label: VERDICT_LABEL[verdict.code],
      detail: verdict.message,
      validity: ev === null ? null : validityText(ev.validFrom, ev.validTo),
      unverifiedEvidence,
    };
  });
}

/** بخش‌بندیِ اثبات‌پذیر: الحاقِ بخش‌ها دقیقاً متنِ اصلی است، وگرنه خطا. */
export function buildSegments(text: string, check: TextCheck, items: readonly MentionItem[]): Result<readonly Segment[]> {
  const order = check.mentions.map((c, i) => ({ c, i })).sort((a, b) => a.c.mention.start - b.c.mention.start);
  const out: Segment[] = [];
  let cursor = 0;
  for (const { c, i } of order) {
    const { start, end, text: mt } = c.mention;
    const item = items[i];
    if (item === undefined || !Number.isInteger(start) || !Number.isInteger(end) || start < cursor || end <= start || end > text.length || text.slice(start, end) !== mt) {
      return err("INVALID_INPUT", "بازهٔ ارجاع‌های یافت‌شده با متن نمی‌خواند؛ نتیجه نمایش داده نمی‌شود.");
    }
    if (start > cursor) out.push({ kind: "plain", text: text.slice(cursor, start) });
    out.push({ kind: "mention", text: mt, item });
    cursor = end;
  }
  if (cursor < text.length) out.push({ kind: "plain", text: text.slice(cursor) });
  return ok(out);
}

/** پایگاه را از JSON می‌سازد؛ مسائلِ اعتبارسنجی را برمی‌گرداند. */
export function indexFromJson(corpusJson: string): Result<CorpusIndex, readonly CorpusIssue[]> {
  const loaded = loadCorpusFromJson(corpusJson);
  if (!loaded.ok) return fail(loaded.error);
  return ok(buildCorpusIndex(loaded.value));
}

/** پایگاه را یک‌بار پارس/اعتبارسنجی/ایندکس می‌کند؛ نتیجه را برای هر بررسیِ متن با `CheckInput.prepared` بدهید (ADR-0088). */
export function prepareCorpus(corpusJson: string): PreparedCorpus {
  return { json: corpusJson, index: indexFromJson(corpusJson) };
}

/** موتورِ راستی‌آزمایی؛ فقط برای آزمونِ کمربندِ دوم تزریق‌پذیر است (پیش‌فرض: خودِ ماژول). */
export type CheckEngine = Readonly<{ checkText: typeof checkText; redactRejected: typeof redactRejected }>;
const DEFAULT_ENGINE: CheckEngine = { checkText, redactRejected };

/** راستی‌آزمایی روی یک پایگاهِ ساخته‌شده؛ بخشِ اصلیِ خالصِ میز. */
export function buildCheckView(
  index: CorpusIndex,
  input: Pick<CheckInput, "text" | "allowUnverified" | "defaultDocumentId">,
  isoDate: string,
  engine: CheckEngine = DEFAULT_ENGINE,
): Result<CheckView, CheckFailure> {
  if (input.text.length > MAX_CHECK_TEXT_CHARS) {
    return fail<CheckFailure>({ kind: "input", message: `متن بیش از ${MAX_CHECK_TEXT_CHARS} نویسه است.` });
  }
  const defaultDocumentId = input.defaultDocumentId.trim() === "" ? null : input.defaultDocumentId.trim();
  const options = { allowUnverified: input.allowUnverified, defaultDocumentId };
  const check = engine.checkText(index, input.text, isoDate, options);
  const items = toItems(check);
  const segments = buildSegments(input.text, check, items);
  if (!segments.ok) return fail<CheckFailure>({ kind: "internal", message: segments.error.message });

  const redacted = engine.redactRejected(input.text, check);
  if (!redacted.ok) return fail<CheckFailure>({ kind: "internal", message: redacted.error.message });
  // کمربندِ دوم: متنِ پاک‌سازی‌شده نباید خودش ارجاعِ ردشده داشته باشد.
  const again = engine.checkText(index, redacted.value, isoDate, options);
  if (!again.ok) return fail<CheckFailure>({ kind: "internal", message: "متنِ پاک‌سازی‌شده هنوز ارجاعِ ردشده دارد؛ نمایش داده نمی‌شود." });

  const accepted = items.filter((i) => i.accepted).length;
  const rejected = items.length - accepted;
  const summary: CheckSummary = items.length === 0 ? "none" : rejected === 0 ? "all-accepted" : "has-rejected";
  return ok({ summary, counts: { total: items.length, accepted, rejected }, segments: segments.value, items, redacted: redacted.value });
}

/** مسیرِ کامل از ورودیِ خامِ فرم تا نمایش: پایگاه ⇒ تاریخ ⇒ بررسی. */
export function runCheck(input: CheckInput): Result<CheckView, CheckFailure> {
  // کش فقط با برابریِ دقیقِ JSON معتبر است؛ ناهمخوانی بی‌صدا نادیده گرفته می‌شود (شکست‌به‌سمت‌ایمنی).
  const index = input.prepared !== undefined && input.prepared.json === input.corpusJson ? input.prepared.index : indexFromJson(input.corpusJson);
  if (!index.ok) return fail<CheckFailure>({ kind: "corpus", issues: index.error });
  const iso = jalaliTextToIso(input.jalaliDate);
  if (!iso.ok) return fail<CheckFailure>({ kind: "date", message: iso.error.message });
  return buildCheckView(index.value, input, iso.value);
}

// ───────── منبعِ «پایگاهِ ذخیره‌شده» (ADR-0087) ─────────
// سرور (`stored-corpus.ts`) پایگاهِ `legal-kb-store` را فقط می‌خواند و یکی از این حالت‌ها را به میز می‌دهد؛ میز هیچ‌گاه خودش به پایگاه وصل نمی‌شود.
// هر حالتِ غیرِ `ready` یعنی «این منبع در دسترس نیست»؛ هرگز به‌معنی «پایگاهِ خالی ⇒ همه چیز معتبر» نیست.

/** سقفِ اندازهٔ JSONِ پایگاه که به مرورگر فرستاده می‌شود (هر ویرایشِ متن آن را دوباره اعتبارسنجی می‌کند). */
export const MAX_STORED_JSON_BYTES = 1_000_000;

/** کدهای بستهٔ شکستِ خواندنِ پایگاه؛ پیامِ خامِ خطا (SQL، نشانیِ اتصال، رکورد) هرگز به رابط نمی‌رسد. */
export type StoredFailureCode = "NO_DATABASE" | "TIMEOUT" | "DB_ERROR" | "CORRUPT" | "INTERNAL";

export const STORED_FAILURE_LABEL: Readonly<Record<StoredFailureCode, string>> = {
  NO_DATABASE: "اتصالِ پایگاهِ داده تنظیم نشده است.",
  TIMEOUT: "خواندنِ پایگاه از مهلت گذشت.",
  DB_ERROR: "خواندنِ پایگاه با خطای اتصال/پایگاه شکست خورد.",
  CORRUPT: "دادهٔ ذخیره‌شده از اعتبارسنجیِ شما نگذشت و برای ایمنی نمایش داده نمی‌شود.",
  INTERNAL: "خطای داخلی در خواندنِ پایگاه.",
};

export type StoredCounts = Readonly<{ documents: number; articles: number; versions: number; verifiedVersions: number }>;

export type StoredCorpusState =
  | Readonly<{ kind: "ready"; json: string; fingerprint: string; bytes: number; counts: StoredCounts }>
  | Readonly<{ kind: "empty" }>
  | Readonly<{ kind: "not-migrated" }>
  | Readonly<{ kind: "too-large"; bytes: number; maxBytes: number }>
  | Readonly<{ kind: "unavailable"; code: StoredFailureCode }>;

export type StoredNotice = Readonly<{ tone: Tone; title: string; detail: string; usable: boolean }>;

/** متنِ فارسیِ هر حالت. فقط `ready` قابل‌استفاده است؛ `ready` بدونِ نسخهٔ تأییدشده هشدار می‌دهد (همه‌چیز رد می‌شود). */
export function describeStored(state: StoredCorpusState): StoredNotice {
  switch (state.kind) {
    case "ready":
      return state.counts.verifiedVersions > 0
        ? { tone: "ok", title: "پایگاهِ ذخیره‌شده آماده است", detail: "فقط نسخه‌هایی که حقوقدان تأیید کرده است پذیرفته می‌شوند.", usable: true }
        : {
            tone: "warn",
            title: "پایگاهِ ذخیره‌شده هیچ نسخهٔ تأییدشده‌ای ندارد",
            detail: "بدونِ «حالتِ بازبینیِ داخلی» هر ارجاع رد می‌شود؛ با آن روشن، فقط با برچسبِ «تأییدنشده» پذیرفته می‌شود.",
            usable: true,
          };
    case "empty":
      return { tone: "warn", title: "پایگاهِ ذخیره‌شده خالی است", detail: "هنوز هیچ سندی در پایگاه نیست؛ تا بارگذاریِ دادهٔ تأییدشده از نمونهٔ ساختگی یا JSON دستی استفاده کنید.", usable: false };
    case "not-migrated":
      return { tone: "warn", title: "پایگاهِ ذخیره‌شده هنوز ساخته نشده است", detail: "مهاجرتِ legal-kb-store اجرا نشده؛ این صفحه هرگز خودش مهاجرت یا درج نمی‌کند.", usable: false };
    case "too-large":
      return { tone: "warn", title: "پایگاهِ ذخیره‌شده برای نمایشِ مرورگری بزرگ است", detail: "برای جلوگیری از کندیِ مرورگر فرستاده نشد؛ راستی‌آزماییِ سمتِ سرور برشِ بعدی است.", usable: false };
    case "unavailable":
      return { tone: "risk", title: "پایگاهِ ذخیره‌شده در دسترس نیست", detail: STORED_FAILURE_LABEL[state.code], usable: false };
  }
}
