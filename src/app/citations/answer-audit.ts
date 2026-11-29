/**
 * مدل نمایشِ «بازرسیِ پاسخِ مدل» (ADR-0090) — منطقِ خالصِ صفحهٔ `/citations/answer`.
 * ورودی: خروجیِ `ai-orchestrator` (`Answer`، یا `Result` پیچیده‌شده‌اش) به‌صورتِ JSON. کار: بازرسیِ **مستقل** و بدونِ اعتماد به ادعای پاسخ:
 *  ۱) **هم‌خوانیِ درونی** (بی‌پایگاه): وضعیت ↔ متن ↔ ارجاع‌ها ↔ نشانه‌های `[S1]` در متن. پاسخی که نشانه‌ای بی‌پشتوانه یا ارجاعی بی‌نشانه دارد
 *     یا وضعیتش با متنش نمی‌خواند دست‌کاری‌شده/معیوب است؛ هرگز «معتبر» نمی‌شود.
 *  ۲) **بازتولید در `asOf`:** هر ارجاعِ پاسخ (به‌ازای هر نقل‌قول یک ادعا) با `verifyCitations`ِ ماژول و در تاریخِ خودِ پاسخ دوباره سنجیده می‌شود.
 *     ارجاعی که پذیرفته نشود «بازتولید نشد» است (پایگاهِ شما با پایگاهِ ارکستراتور فرق دارد، یا پاسخ دست‌کاری شده).
 *  ۳) **رانش (drift):** اگر تاریخِ بازرسی با `asOf` فرق کند، همان ارجاع‌ها در آن تاریخ هم سنجیده می‌شوند؛ پذیرفته در `asOf` و ردشده امروز = «کهنه شده».
 * اصولِ ثابتِ ماژول اینجا هم برقرارند: فقط `accepted` سبز است؛ نبودنِ هر چیزِ لازم = رد؛ هیچ حکمِ حقوقی از خودِ این فایل نیست
 * (همهٔ حکم‌ها از `buildClaimsView` ⇒ `verifyCitations` می‌آیند)؛ متنِ پاسخ هرگز در پیام‌ها بازتاب نمی‌یابد.
 *  - **کلیدِ ناشناخته در ارجاع رد می‌شود و `quotes` الزامی است:** نبودنِ `quotes` (یا غلطِ املاییِ آن) بی‌صدا «بدونِ سنجشِ نقل‌قول» می‌شد.
 *  - «پذیرفته» ≠ «پاسخ درست است»: راستی‌آزمایی وجود، اعتبارِ زمانی، تأیید و نقل‌قول را می‌سنجد، نه اینکه جمله از آن ماده نتیجه می‌شود.
 *  - پاسخِ «نمایش داده نشده» (`no-sources`/`model-abstained`/`withheld`) «معتبر» نیست؛ «چیزی برای بازرسی نبود» است.
 */
import type { CorpusIndex } from "@/modules/legal-kb-schema";
import type { Result } from "@/modules/shared-types";
import { indexFromJson, jalaliTextToIso, type CheckFailure, type PreparedCorpus } from "./check-view";
import { MAX_CLAIMS, MAX_CLAIM_QUOTE_CHARS, buildClaimsView, type ClaimItem } from "./claims-view";

/** سقف‌ها انتخابِ عامل‌اند (اندازه‌گیری‌نشده)؛ پردازش در مرورگر است. */
export const MAX_ANSWER_JSON_CHARS = 300_000;
export const MAX_ANSWER_TEXT_CHARS = 100_000;
export const MAX_ANSWER_CITATIONS = 50;
export const MAX_QUOTES_PER_CITATION = 10;

export const ANSWER_STATUSES = ["answered", "answered-redacted", "no-sources", "model-abstained", "withheld"] as const;
export type AnswerStatusName = (typeof ANSWER_STATUSES)[number];
const WITHHELD_REASONS = ["no-valid-citation", "citation-rejected"] as const;
export type WithheldReasonName = (typeof WITHHELD_REASONS)[number];

/** علامتِ جایگزینِ ارکستراتور (`REDACTION_MARK`)؛ هم‌خوانی‌اش با ماژول در `tooling/citations-answer-parity.test.ts` قفل است. */
export const ORCHESTRATOR_REDACTION_MARK = "[ارجاع نامعتبر حذف شد]";

export type AnswerCitationRead = Readonly<{
  id: string;
  documentId: string;
  article: string;
  label: string | null;
  quotes: readonly string[];
}>;

export type AnswerRead = Readonly<{
  status: AnswerStatusName;
  text: string | null;
  withheldReason: WithheldReasonName | null;
  /** `YYYY-MM-DD`، تاریخِ تقویمیِ معتبر. */
  asOf: string;
  citations: readonly AnswerCitationRead[];
}>;

const fail = (kind: "input" | "internal", message: string): Result<never, CheckFailure> => ({ ok: false, error: { kind, message } });

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}…` : s);

function unknownKey(rec: Record<string, unknown>, allowed: readonly string[]): string | null {
  for (const k of Object.keys(rec)) if (!allowed.includes(k)) return k;
  return null;
}

/** تاریخِ تقویمیِ میلادیِ معتبر `YYYY-MM-DD` (بی‌ساعت و بی‌Date). */
export function isCalendarIso(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m === null) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1 || mo < 1 || mo > 12 || d < 1) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const dim = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
  return dim !== undefined && d <= dim;
}

const CITATION_KEYS = ["id", "documentId", "article", "label", "quotes"] as const;
const ID_RE = /^S[1-9][0-9]{0,2}$/;

function readCitation(raw: unknown, at: number): Result<AnswerCitationRead, CheckFailure> {
  const where = `ارجاعِ ${at + 1}`;
  if (!isRecord(raw)) return fail("input", `${where}: باید شیء باشد.`);
  const extra = unknownKey(raw, CITATION_KEYS);
  if (extra !== null) return fail("input", `${where}: کلیدِ ناشناختهٔ «${clip(extra, 40)}»؛ فقط id، documentId، article، label و quotes مجازند (غلطِ املایی؟).`);
  const id = raw["id"];
  if (typeof id !== "string" || !ID_RE.test(id)) return fail("input", `${where}: id باید به شکلِ S1، S2، … باشد.`);
  const documentId = raw["documentId"];
  if (typeof documentId !== "string" || documentId === "") return fail("input", `${where}: documentId باید متنِ غیرتهی باشد.`);
  const article = raw["article"];
  if (typeof article !== "string") return fail("input", `${where}: article باید متن باشد.`);
  const label = raw["label"];
  if (label !== undefined && typeof label !== "string") return fail("input", `${where}: label باید متن باشد.`);
  const quotes = raw["quotes"];
  // الزامی: نبودنِ `quotes` بی‌صدا یعنی «بدونِ سنجشِ نقل‌قول»؛ ارکستراتور همیشه آن را می‌دهد (گاهی تهی).
  if (!Array.isArray(quotes)) return fail("input", `${where}: quotes الزامی است و باید آرایه (ولو تهی) باشد؛ نبودنش بی‌صدا یعنی نقل‌قول سنجیده نشود.`);
  if (quotes.length > MAX_QUOTES_PER_CITATION) return fail("input", `${where}: بیش از ${MAX_QUOTES_PER_CITATION} نقل‌قول دارد.`);
  const qs: string[] = [];
  for (const q of quotes as readonly unknown[]) {
    if (typeof q !== "string") return fail("input", `${where}: هر نقل‌قول باید متن باشد.`);
    if (q.length > MAX_CLAIM_QUOTE_CHARS) return fail("input", `${where}: نقل‌قول بیش از ${MAX_CLAIM_QUOTE_CHARS} نویسه است.`);
    qs.push(q);
  }
  return { ok: true, value: { id, documentId, article, label: typeof label === "string" ? label : null, quotes: qs } };
}

/**
 * JSONِ پاسخ ⇒ `AnswerRead` (مرزِ سخت‌گیرِ ورودی). `Result`ِ پیچیدهٔ ارکستراتور (`{ ok, value }`) هم پذیرفته می‌شود؛ `ok:false` خطا است.
 * کلیدهای ناشناختهٔ **سطحِ بالا** (retrieval، accounting، …) نادیده‌اند چون چیزی از آن‌ها خوانده نمی‌شود؛ کلیدهای لازم همه الزامی‌اند.
 */
export function readAnswer(answerJson: string): Result<AnswerRead, CheckFailure> {
  if (answerJson.length > MAX_ANSWER_JSON_CHARS) return fail("input", `JSONِ پاسخ بیش از ${MAX_ANSWER_JSON_CHARS} نویسه است.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(answerJson);
  } catch {
    return fail("input", "JSONِ پاسخ معتبر نیست؛ تا رفعِ آن چیزی بازرسی نمی‌شود.");
  }
  if (isRecord(parsed) && "ok" in parsed) {
    if (parsed["ok"] !== true) return fail("input", "این نتیجهٔ ارکستراتور خطا بود (ok:false)؛ پاسخی برای بازرسی نیست.");
    if (unknownKey(parsed, ["ok", "value"]) !== null || !("value" in parsed)) return fail("input", "شکلِ نتیجه باید دقیقاً { ok: true, value: Answer } باشد.");
    parsed = parsed["value"];
  }
  if (!isRecord(parsed)) return fail("input", "پاسخ باید یک شیء (Answer) باشد.");
  for (const k of ["status", "text", "citations", "asOf"] as const) {
    if (!(k in parsed)) return fail("input", `کلیدِ الزامیِ «${k}» در پاسخ نیست.`);
  }
  const status = parsed["status"];
  if (typeof status !== "string" || !(ANSWER_STATUSES as readonly string[]).includes(status)) return fail("input", "status باید یکی از مقادیرِ بستهٔ ارکستراتور باشد.");
  const text = parsed["text"];
  if (text !== null && typeof text !== "string") return fail("input", "text باید متن یا null باشد.");
  if (typeof text === "string" && text.length > MAX_ANSWER_TEXT_CHARS) return fail("input", `text بیش از ${MAX_ANSWER_TEXT_CHARS} نویسه است.`);
  const asOf = parsed["asOf"];
  if (typeof asOf !== "string" || !isCalendarIso(asOf)) return fail("input", "asOf باید تاریخِ تقویمیِ معتبرِ YYYY-MM-DD باشد.");
  const reason = parsed["withheldReason"];
  if (reason !== undefined && reason !== null && (typeof reason !== "string" || !(WITHHELD_REASONS as readonly string[]).includes(reason))) {
    return fail("input", "withheldReason باید null یا یکی از مقادیرِ بستهٔ ارکستراتور باشد.");
  }
  const rawCitations = parsed["citations"];
  if (!Array.isArray(rawCitations)) return fail("input", "citations باید آرایه باشد.");
  if (rawCitations.length > MAX_ANSWER_CITATIONS) return fail("input", `بیش از ${MAX_ANSWER_CITATIONS} ارجاع در یک پاسخ پذیرفته نمی‌شود.`);
  const citations: AnswerCitationRead[] = [];
  for (let i = 0; i < rawCitations.length; i += 1) {
    const c = readCitation(rawCitations[i], i);
    if (!c.ok) return c;
    citations.push(c.value);
  }
  const total = citations.reduce((n, c) => n + Math.max(1, c.quotes.length), 0);
  if (total > MAX_CLAIMS) return fail("input", `پاسخ بیش از ${MAX_CLAIMS} ادعای ارجاع (ارجاع × نقل‌قول) دارد.`);
  return {
    ok: true,
    value: {
      status: status as AnswerStatusName,
      text: text === null ? null : (text as string),
      withheldReason: typeof reason === "string" ? (reason as WithheldReasonName) : null,
      asOf,
      citations,
    },
  };
}

// ───────────── هم‌خوانیِ درونی ─────────────

export type FindingCode =
  | "status-text"
  | "status-citations"
  | "withheld-reason"
  | "duplicate-id"
  | "marker-malformed"
  | "marker-unbacked"
  | "citation-not-in-text"
  | "redaction-mark-unexpected";

/** برچسبِ فارسیِ هر یافته (فهرستِ بسته؛ `Record` کامل تا یافتهٔ تازه بی‌برچسب نماند). */
export const FINDING_LABEL: Readonly<Record<FindingCode, string>> = {
  "status-text": "وضعیت با متن نمی‌خواند",
  "status-citations": "وضعیت با ارجاع‌ها نمی‌خواند",
  "withheld-reason": "علتِ ممانعت با وضعیت نمی‌خواند",
  "duplicate-id": "شناسهٔ ارجاعِ تکراری",
  "marker-malformed": "نشانهٔ ارجاعِ مخدوش در متن",
  "marker-unbacked": "نشانه‌ای در متن که ارجاعی پشتوانه‌اش نیست",
  "citation-not-in-text": "ارجاعی که در متن نشانه‌ای ندارد",
  "redaction-mark-unexpected": "علامتِ حذف در پاسخی که «بی‌حذف» اعلام شده",
};

export type AnswerFinding = Readonly<{ code: FindingCode; label: string; message: string; ids: readonly string[] }>;

// همان دستورِ markers.ts در ai-orchestrator (کپیِ آگاهانه: وابستگیِ سنگینِ بستهٔ مرورگر ندارد؛ هم‌خوانی با آزمونِ parity قفل است).
const markerCandidate = (): RegExp => new RegExp("\\[\\s*[Ss]\\s*[0-9\\u06F0-\\u06F9\\u0660-\\u0669][^\\]\\n]{0,40}\\]", "g");
const VALID_MARKER = /^\[S([1-9][0-9]{0,2})(?:\s*[,\u060C]\s*S[1-9][0-9]{0,2})*\]$/;

/** شناسه‌های یکتای نشانه‌های معتبر (به ترتیبِ ورود) و شمارِ نشانه‌های مخدوش. */
export function scanMarkerIds(text: string): Readonly<{ ids: readonly string[]; malformed: number }> {
  const seen = new Set<string>();
  let malformed = 0;
  for (const m of text.matchAll(markerCandidate())) {
    const raw = m[0];
    if (!VALID_MARKER.test(raw)) {
      malformed += 1;
      continue;
    }
    for (const x of raw.matchAll(/S([1-9][0-9]{0,2})/g)) seen.add(`S${x[1] as string}`);
  }
  return { ids: [...seen], malformed };
}

const SHOWN: readonly AnswerStatusName[] = ["answered", "answered-redacted"];
export const isShownStatus = (s: AnswerStatusName): boolean => SHOWN.includes(s);

const finding = (code: FindingCode, message: string, ids: readonly string[] = []): AnswerFinding => ({ code, label: FINDING_LABEL[code], message, ids });

/** هم‌خوانیِ درونیِ پاسخ؛ فقط از خودِ پاسخ می‌خواند (بی‌پایگاه). تهی = هیچ ناهم‌خوانی‌ای دیده نشد. */
export function integrityFindings(a: AnswerRead): readonly AnswerFinding[] {
  const out: AnswerFinding[] = [];
  const shown = isShownStatus(a.status);
  if (shown) {
    if (a.text === null || a.text.trim() === "") out.push(finding("status-text", "وضعیتِ «نمایش‌داده‌شده» است ولی متنِ پاسخ تهی/null است."));
    if (a.citations.length === 0) out.push(finding("status-citations", "وضعیتِ «نمایش‌داده‌شده» است ولی هیچ ارجاعی ندارد؛ پاسخِ بی‌ارجاع هرگز نمایش داده نمی‌شود."));
  } else {
    if (a.text !== null) out.push(finding("status-text", "وضعیت می‌گوید پاسخی نمایش داده نمی‌شود ولی متن وجود دارد."));
    if (a.citations.length > 0) out.push(finding("status-citations", "وضعیت می‌گوید پاسخی نمایش داده نمی‌شود ولی ارجاع دارد."));
  }
  if (a.status === "withheld" ? a.withheldReason === null : a.withheldReason !== null) {
    out.push(finding("withheld-reason", a.status === "withheld" ? "وضعیتِ «ممانعت‌شده» است ولی علتی ندارد." : "علتِ ممانعت هست ولی وضعیت «ممانعت‌شده» نیست."));
  }
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const c of a.citations) (seen.has(c.id) ? dup : seen).add(c.id);
  if (dup.size > 0) out.push(finding("duplicate-id", "شناسهٔ یک ارجاع بیش از یک بار آمده است.", [...dup]));

  if (a.text !== null) {
    const { ids, malformed } = scanMarkerIds(a.text);
    if (malformed > 0) out.push(finding("marker-malformed", `${malformed} نشانهٔ ارجاعِ مخدوش در متن مانده است؛ ارکستراتور چنین نشانه‌ای را حذف می‌کند.`));
    const unbacked = ids.filter((id) => !seen.has(id));
    if (unbacked.length > 0) out.push(finding("marker-unbacked", "نشانه‌ای در متن هست که در فهرستِ ارجاع‌ها نیست؛ ارجاعِ راستی‌آزمایی‌نشده در متن مانده است.", unbacked));
    if (shown) {
      const inText = new Set(ids);
      const missing = [...seen].filter((id) => !inText.has(id));
      if (missing.length > 0) out.push(finding("citation-not-in-text", "ارجاع‌های خروجی باید همان نشانه‌های حاضر در متن باشند؛ این‌ها نشانه‌ای در متن ندارند.", missing));
    }
    if (a.status === "answered" && a.text.includes(ORCHESTRATOR_REDACTION_MARK)) {
      out.push(finding("redaction-mark-unexpected", "وضعیتِ «answered» یعنی چیزی حذف نشده، ولی علامتِ حذف در متن هست."));
    }
  }
  return out;
}

// ───────────── ادعاها ─────────────

export type ClaimOrigin = Readonly<{ citationId: string; quoteIndex: number | null }>;

/** هر نقل‌قول یک ادعا؛ ارجاعِ بی‌نقل‌قول یک ادعای بی‌`quote` (و در نتیجه «بدونِ سنجشِ نقل‌قول»). ارجاع به ماده است (پاسخ `subpart` ندارد). */
export function claimsOf(a: AnswerRead): Readonly<{ claims: readonly unknown[]; origins: readonly ClaimOrigin[] }> {
  const claims: unknown[] = [];
  const origins: ClaimOrigin[] = [];
  for (const c of a.citations) {
    const ref = { documentId: c.documentId, article: c.article, subpart: null };
    if (c.quotes.length === 0) {
      claims.push({ ref });
      origins.push({ citationId: c.id, quoteIndex: null });
    } else {
      c.quotes.forEach((quote, quoteIndex) => {
        claims.push({ ref, quote });
        origins.push({ citationId: c.id, quoteIndex });
      });
    }
  }
  return { claims, origins };
}

// ───────────── بازرسی ─────────────

export type RowStatus = "ok" | "drifted" | "not-reproduced";
export type AuditOutcome = "nothing-to-audit" | "pass" | "drifted" | "fail";

export type AuditRow = Readonly<{
  citationId: string;
  quoteIndex: number | null;
  /** حکمِ بازتولید در `asOf`. */
  replay: ClaimItem;
  /** حکم در تاریخِ بازرسی؛ `null` وقتی همان `asOf` است. */
  now: ClaimItem | null;
  status: RowStatus;
}>;

export type AnswerAudit = Readonly<{
  outcome: AuditOutcome;
  status: AnswerStatusName;
  asOf: string;
  checkedOn: string;
  sameDate: boolean;
  findings: readonly AnswerFinding[];
  rows: readonly AuditRow[];
  counts: Readonly<{ citations: number; claims: number; ok: number; drifted: number; notReproduced: number; okWithoutQuote: number }>;
}>;

/** موتورِ سنجش؛ فقط برای آزمونِ کمربندها تزریق‌پذیر است (پیش‌فرض: `buildClaimsView`). */
export type AuditEngine = Readonly<{ buildClaimsView: typeof buildClaimsView }>;
const DEFAULT_ENGINE: AuditEngine = { buildClaimsView };

function countsOf(a: AnswerRead, rows: readonly AuditRow[]): AnswerAudit["counts"] {
  return {
    citations: a.citations.length,
    claims: rows.length,
    ok: rows.filter((r) => r.status === "ok").length,
    drifted: rows.filter((r) => r.status === "drifted").length,
    notReproduced: rows.filter((r) => r.status === "not-reproduced").length,
    okWithoutQuote: rows.filter((r) => r.status === "ok" && !r.replay.quoteChecked).length,
  };
}

/** بازرسیِ یک پاسخِ خوانده‌شده روی یک پایگاهِ ساخته‌شده؛ بخشِ اصلیِ خالصِ میز. */
export function buildAnswerAudit(index: CorpusIndex, answer: AnswerRead, checkedOn: string, allowUnverified: boolean, engine: AuditEngine = DEFAULT_ENGINE): Result<AnswerAudit, CheckFailure> {
  const findings = integrityFindings(answer);
  const sameDate = checkedOn === answer.asOf;
  const base = { status: answer.status, asOf: answer.asOf, checkedOn, sameDate, findings };

  if (!isShownStatus(answer.status)) {
    return { ok: true, value: { ...base, outcome: findings.length === 0 ? "nothing-to-audit" : "fail", rows: [], counts: countsOf(answer, []) } };
  }
  const { claims, origins } = claimsOf(answer);
  if (claims.length === 0) {
    // پاسخِ نمایش‌داده‌شدهٔ بی‌ارجاع: همیشه ناهم‌خوانی است (`status-citations`)؛ هرگز «معتبر» نمی‌شود.
    return { ok: true, value: { ...base, outcome: "fail", rows: [], counts: countsOf(answer, []) } };
  }
  const claimsJson = JSON.stringify(claims);
  const replay = engine.buildClaimsView(index, claimsJson, answer.asOf, allowUnverified);
  if (!replay.ok) return replay;
  let nowItems: readonly ClaimItem[] | null = null;
  if (!sameDate) {
    const now = engine.buildClaimsView(index, claimsJson, checkedOn, allowUnverified);
    if (!now.ok) return now;
    nowItems = now.value.items;
  }
  if (replay.value.items.length !== claims.length || (nowItems !== null && nowItems.length !== claims.length)) {
    return fail("internal", "شمارِ حکم‌ها با شمارِ ادعاها نمی‌خواند؛ نتیجه نمایش داده نمی‌شود.");
  }

  const rows: AuditRow[] = [];
  for (let i = 0; i < claims.length; i += 1) {
    const r = replay.value.items[i];
    const o = origins[i];
    const n = nowItems === null ? null : (nowItems[i] ?? null);
    if (r === undefined || o === undefined || (nowItems !== null && n === null)) return fail("internal", "ردیفی گم شد؛ نتیجه نمایش داده نمی‌شود.");
    const status: RowStatus = !r.accepted ? "not-reproduced" : n === null || n.accepted ? "ok" : "drifted";
    rows.push({ citationId: o.citationId, quoteIndex: o.quoteIndex, replay: r, now: n, status });
  }
  const outcome: AuditOutcome = findings.length > 0 || rows.some((r) => r.status === "not-reproduced") ? "fail" : rows.some((r) => r.status === "drifted") ? "drifted" : "pass";
  return { ok: true, value: { ...base, outcome, rows, counts: countsOf(answer, rows) } };
}

export type AnswerAuditInput = Readonly<{
  corpusJson: string;
  /** تاریخِ جلالیِ بازرسی، مثلاً `1404/05/10`. */
  jalaliDate: string;
  answerJson: string;
  allowUnverified: boolean;
  /** راهنمای کش (ADR-0088)؛ فقط با برابریِ دقیقِ JSON به‌کار می‌رود. */
  prepared?: PreparedCorpus | undefined;
}>;

/** مسیرِ کامل از ورودیِ خامِ فرم تا نمایش: پایگاه ⇒ تاریخ ⇒ پاسخ ⇒ بازرسی. */
export function runAnswerAudit(input: AnswerAuditInput): Result<AnswerAudit, CheckFailure> {
  const index = input.prepared !== undefined && input.prepared.json === input.corpusJson ? input.prepared.index : indexFromJson(input.corpusJson);
  if (!index.ok) return { ok: false, error: { kind: "corpus", issues: index.error } };
  const iso = jalaliTextToIso(input.jalaliDate);
  if (!iso.ok) return { ok: false, error: { kind: "date", message: iso.error.message } };
  const answer = readAnswer(input.answerJson);
  if (!answer.ok) return answer;
  return buildAnswerAudit(index.value, answer.value, iso.value, input.allowUnverified);
}
