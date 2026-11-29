/**
 * مدل نمایشِ «میز ارجاعِ ساختاریافته» (ADR-0089) — منطقِ خالصِ صفحهٔ `/citations/claims`.
 * لایهٔ ۱ی `citation-verifier` (`verifyCitations`): مدل/کاربر ارجاع را به‌صورتِ شیء می‌دهد، نه متنِ آزاد. اصولِ ثابتِ ماژول اینجا هم برقرارند:
 *  - **فقط `accepted` سبز/زرد است**؛ هر چیزِ دیگر (از جمله ورودیِ ناقص) رد است. برچسب‌ها همان `VERDICT_LABEL`ِ میزِ متن‌اند.
 *  - **مرزِ ورودی سخت‌گیر است:** کلیدِ ناشناخته رد می‌شود. دلیلِ واقعی: `verifyCitation` کلیدِ اضافه را نادیده می‌گیرد، پس غلطِ املاییِ
 *    `qoute` بی‌صدا «بدونِ سنجشِ نقل‌قول» می‌پذیرفتش و کاربر خیال می‌کرد نقل‌قولش راستی‌آزمایی شده است.
 *  - **ردیفِ نامعتبر ردیفِ ردشده است، نه افتادن:** خطای یک ارجاع بقیه را از بین نمی‌برد و هرگز بی‌صدا حذف نمی‌شود (شمارش با ورودی می‌خواند).
 *  - «فهرستِ تهی» با «همه معتبرند» یکی نیست (`verifyCitations([])` می‌گوید `allAccepted: true`؛ اینجا حالتِ جدا `none` است).
 *  - «پذیرفته» بدونِ نقل‌قول یعنی فقط وجود و اعتبارِ زمانی سنجیده شده؛ این در هر ردیف (`quoteChecked`) صریح است.
 *  - **خروجیِ امن** (`acceptedJson`): فقط ارجاع‌های پذیرفته‌شده، به شکلِ متعارف؛ دوباره راستی‌آزمایی می‌شود (کمربندِ دوم) و اگر
 *    هر کدام رد شد، به‌جای نمایش خطا برمی‌گردد.
 */
import { verifyCitations, type CitationClaim, type CitationVerdict } from "@/modules/citation-verifier";
import type { CorpusIndex } from "@/modules/legal-kb-schema";
import type { Result } from "@/modules/shared-types";
import { VERDICT_LABEL, indexFromJson, jalaliTextToIso, validityText, type CheckFailure, type PreparedCorpus, type Tone } from "./check-view";

/** سقفِ تعدادِ ارجاع و اندازهٔ JSON؛ پردازش در مرورگر است. */
export const MAX_CLAIMS = 200;
export const MAX_CLAIMS_JSON_CHARS = 200_000;
export const MAX_CLAIM_QUOTE_CHARS = 2_000;
/** سقفِ نمایشِ نقل‌قول و نامِ ارجاع در ردیف (نمایش کوتاه می‌شود، سنجش نه). */
export const DISPLAY_QUOTE_CHARS = 160;
const DISPLAY_REF_CHARS = 120;

export type ClaimItem = Readonly<{
  /** جایگاهِ ارجاع در آرایهٔ ورودی (از صفر). */
  index: number;
  /** نامِ خوانای ارجاع؛ از ورودیِ خام ساخته می‌شود و حتی برای ردیفِ نامعتبر هم هست. */
  refText: string;
  quote: string | null;
  /** نقل‌قول داده شد و سنجیده شد؛ `false` یعنی «پذیرفته» فقط وجود/اعتبارِ زمانی را می‌گوید. */
  quoteChecked: boolean;
  accepted: boolean;
  tone: Tone;
  label: string;
  detail: string;
  validity: string | null;
  unverifiedEvidence: boolean;
}>;

export type ClaimsSummary = "none" | "all-accepted" | "has-rejected";

export type ClaimsView = Readonly<{
  summary: ClaimsSummary;
  counts: Readonly<{ total: number; accepted: number; rejected: number; malformedInput: number; acceptedWithoutQuote: number }>;
  items: readonly ClaimItem[];
  /** آرایهٔ JSONِ ارجاع‌های پذیرفته‌شده (متعارف، دوباره راستی‌آزمایی‌شده)؛ برای هیچ پذیرفته‌ای `[]`. */
  acceptedJson: string;
}>;

export type ClaimsCheckInput = Readonly<{
  corpusJson: string;
  /** تاریخِ جلالیِ سنجش، مثلاً `1404/05/10`. */
  jalaliDate: string;
  /** متنِ JSON: آرایه‌ای از `{ ref: {documentId, article, subpart}, quote? }`. */
  claimsJson: string;
  allowUnverified: boolean;
  /** راهنمای کش (ADR-0088)؛ فقط با برابریِ دقیقِ JSON به‌کار می‌رود. */
  prepared?: PreparedCorpus | undefined;
}>;

/** موتورِ سنجش؛ فقط برای آزمونِ کمربندها تزریق‌پذیر است (پیش‌فرض: خودِ ماژول). */
export type ClaimsEngine = Readonly<{ verifyCitations: typeof verifyCitations }>;
const DEFAULT_ENGINE: ClaimsEngine = { verifyCitations };

const fail = (kind: "input" | "internal", message: string): Result<never, CheckFailure> => ({ ok: false, error: { kind, message } });

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}…` : s);

function unknownKey(rec: Record<string, unknown>, allowed: readonly string[]): string | null {
  for (const k of Object.keys(rec)) if (!allowed.includes(k)) return k;
  return null;
}

export type ReadClaim = Readonly<{ ok: true; claim: CitationClaim }> | Readonly<{ ok: false; problem: string }>;
const bad = (problem: string): ReadClaim => ({ ok: false, problem });

/**
 * ورودیِ خامِ یک ارجاع ⇒ ادعای متعارف یا مسئله. مرزِ اعتبارسنجی: فقط کلیدهای شناخته‌شده، نوع‌های دقیق.
 * کلیدِ ناشناخته رد می‌شود (نه نادیده): غلطِ املایی نباید یک سنجش را بی‌صدا حذف کند.
 */
export function readClaim(raw: unknown): ReadClaim {
  if (!isRecord(raw)) return bad("هر ارجاع باید یک شیء باشد.");
  const extra = unknownKey(raw, ["ref", "quote"]);
  if (extra !== null) return bad(`کلیدِ ناشناختهٔ «${clip(extra, 40)}» در ارجاع؛ فقط ref و quote مجازند (غلطِ املایی؟).`);
  const ref = raw["ref"];
  if (!isRecord(ref)) return bad("ref باید شیء باشد.");
  const extraRef = unknownKey(ref, ["documentId", "article", "subpart"]);
  if (extraRef !== null) return bad(`کلیدِ ناشناختهٔ «${clip(extraRef, 40)}» در ref؛ فقط documentId، article و subpart مجازند.`);
  const documentId = ref["documentId"];
  if (typeof documentId !== "string" || documentId === "") return bad("documentId باید متنِ غیرتهی باشد.");
  const article = ref["article"];
  if (typeof article !== "string") return bad("article باید متن باشد.");

  let subpart: { kind: "note" | "clause"; label: string } | null = null;
  const sub = ref["subpart"];
  if (sub !== undefined && sub !== null) {
    if (!isRecord(sub)) return bad("subpart باید {kind,label} یا null باشد.");
    const extraSub = unknownKey(sub, ["kind", "label"]);
    if (extraSub !== null) return bad(`کلیدِ ناشناختهٔ «${clip(extraSub, 40)}» در subpart؛ فقط kind و label مجازند.`);
    const kind = sub["kind"];
    const label = sub["label"];
    if (kind !== "note" && kind !== "clause") return bad("subpart.kind باید «note» یا «clause» باشد.");
    if (typeof label !== "string") return bad("subpart.label باید متن باشد.");
    subpart = { kind, label };
  }

  const q = raw["quote"];
  if (q !== undefined && q !== null) {
    if (typeof q !== "string") return bad("quote باید متن یا null باشد.");
    if (q.length > MAX_CLAIM_QUOTE_CHARS) return bad(`quote بیش از ${MAX_CLAIM_QUOTE_CHARS} نویسه است.`);
    return { ok: true, claim: { ref: { documentId, article, subpart }, quote: q } };
  }
  return { ok: true, claim: { ref: { documentId, article, subpart } } };
}

/** نامِ خوانای ارجاع از ورودیِ خام؛ هرگز نمی‌پرتابد و هر مقدارِ نامتنی را «؟» می‌نویسد. */
export function describeRef(raw: unknown): string {
  const s = (v: unknown): string => (typeof v === "string" ? v : "؟");
  if (!isRecord(raw) || !isRecord(raw["ref"])) return "(ارجاعِ نامفهوم)";
  const ref = raw["ref"];
  const sub = ref["subpart"];
  const subText = isRecord(sub) ? ` · ${sub["kind"] === "note" ? "تبصره" : sub["kind"] === "clause" ? "بند" : "زیربخش"} ${clip(s(sub["label"]), 30)}` : "";
  return clip(`${clip(s(ref["documentId"]), 60)} · ماده ${clip(s(ref["article"]), 30)}${subText}`, DISPLAY_REF_CHARS);
}

function quoteOf(claim: CitationClaim): string | null {
  return claim.quote === undefined || claim.quote === null ? null : claim.quote;
}

const shapeItem = (index: number, raw: unknown, problem: string): ClaimItem => ({
  index,
  refText: describeRef(raw),
  quote: null,
  quoteChecked: false,
  accepted: false,
  tone: "risk",
  label: VERDICT_LABEL.malformed,
  detail: problem,
  validity: null,
  unverifiedEvidence: false,
});

function verdictItem(index: number, raw: unknown, claim: CitationClaim, verdict: CitationVerdict, acceptedByReport: boolean): ClaimItem {
  // پذیرش فقط وقتی هر دو منبعِ حقیقت (حکم و گزارش) هم‌نظرند.
  const accepted = verdict.accepted && acceptedByReport;
  const ev = verdict.evidence;
  const unverifiedEvidence = ev !== null && !ev.verified;
  const tone: Tone = accepted ? (unverifiedEvidence ? "warn" : "ok") : verdict.code === "unverified-source" ? "warn" : "risk";
  const quote = quoteOf(claim);
  return {
    index,
    refText: describeRef(raw),
    quote: quote === null ? null : clip(quote, DISPLAY_QUOTE_CHARS),
    quoteChecked: quote !== null,
    accepted,
    tone,
    label: VERDICT_LABEL[verdict.code],
    detail: verdict.message,
    validity: ev === null ? null : validityText(ev.validFrom, ev.validTo),
    unverifiedEvidence,
  };
}

/** JSON → آرایهٔ خام، یا شکستِ ورودیِ کلی (نه ردیفی). */
function parseArray(claimsJson: string): Result<readonly unknown[], CheckFailure> {
  if (claimsJson.length > MAX_CLAIMS_JSON_CHARS) return fail("input", `JSONِ ارجاع‌ها بیش از ${MAX_CLAIMS_JSON_CHARS} نویسه است.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(claimsJson);
  } catch {
    return fail("input", "JSONِ ارجاع‌ها معتبر نیست؛ تا رفعِ آن هیچ ارجاعی سنجیده نمی‌شود.");
  }
  if (!Array.isArray(parsed)) return fail("input", 'JSONِ ارجاع‌ها باید یک آرایه باشد: [ { "ref": {…}, "quote": "…" } ].');
  if (parsed.length > MAX_CLAIMS) return fail("input", `بیش از ${MAX_CLAIMS} ارجاع در یک بار پذیرفته نمی‌شود.`);
  return { ok: true, value: parsed as readonly unknown[] };
}

/** سنجشِ فهرستِ ارجاع روی یک پایگاهِ ساخته‌شده؛ بخشِ اصلیِ خالصِ میز. */
export function buildClaimsView(
  index: CorpusIndex,
  claimsJson: string,
  isoDate: string,
  allowUnverified: boolean,
  engine: ClaimsEngine = DEFAULT_ENGINE,
): Result<ClaimsView, CheckFailure> {
  const raws = parseArray(claimsJson);
  if (!raws.ok) return raws;

  const read = raws.value.map(readClaim);
  const valid: { at: number; claim: CitationClaim }[] = [];
  read.forEach((r, at) => {
    if (r.ok) valid.push({ at, claim: r.claim });
  });

  const policy = { allowUnverified };
  const report = engine.verifyCitations(index, valid.map((v) => v.claim), isoDate, policy);
  // هم‌خوانیِ شمارش: هر ارجاعِ معتبر دقیقاً یک حکم می‌گیرد؛ وگرنه نتیجه نمایش داده نمی‌شود.
  if (report.verdicts.length !== valid.length || report.accepted.length + report.rejected.length !== valid.length) {
    return fail("internal", "شمارِ حکم‌ها با شمارِ ارجاع‌ها نمی‌خواند؛ نتیجه نمایش داده نمی‌شود.");
  }
  const acceptedSet = new Set<CitationVerdict>(report.accepted);

  const verdictAt = new Map<number, { claim: CitationClaim; verdict: CitationVerdict }>();
  valid.forEach((v, k) => {
    const verdict = report.verdicts[k];
    if (verdict !== undefined) verdictAt.set(v.at, { claim: v.claim, verdict });
  });

  const items: ClaimItem[] = [];
  const acceptedClaims: CitationClaim[] = [];
  for (let i = 0; i < read.length; i += 1) {
    const r = read[i];
    if (r === undefined) return fail("internal", "ردیفِ ورودی گم شد؛ نتیجه نمایش داده نمی‌شود.");
    if (!r.ok) {
      items.push(shapeItem(i, raws.value[i], r.problem));
      continue;
    }
    const hit = verdictAt.get(i);
    if (hit === undefined) return fail("internal", "حکمِ یک ارجاع گم شد؛ نتیجه نمایش داده نمی‌شود.");
    const item = verdictItem(i, raws.value[i], hit.claim, hit.verdict, acceptedSet.has(hit.verdict));
    items.push(item);
    if (item.accepted) acceptedClaims.push(hit.claim);
  }

  // کمربندِ دوم: خروجیِ امن باید دوباره، به‌تنهایی، کاملاً پذیرفته شود.
  if (acceptedClaims.length > 0) {
    const again = engine.verifyCitations(index, acceptedClaims, isoDate, policy);
    if (!again.allAccepted || again.verdicts.length !== acceptedClaims.length || again.rejected.length !== 0) {
      return fail("internal", "خروجیِ امن در بازبررسی ردی دارد؛ نمایش داده نمی‌شود.");
    }
  }

  const accepted = items.filter((i) => i.accepted).length;
  const rejected = items.length - accepted;
  const summary: ClaimsSummary = items.length === 0 ? "none" : rejected === 0 ? "all-accepted" : "has-rejected";
  return {
    ok: true,
    value: {
      summary,
      counts: {
        total: items.length,
        accepted,
        rejected,
        malformedInput: read.filter((r) => !r.ok).length,
        acceptedWithoutQuote: items.filter((i) => i.accepted && !i.quoteChecked).length,
      },
      items,
      acceptedJson: JSON.stringify(acceptedClaims, null, 2),
    },
  };
}

/** مسیرِ کامل از ورودیِ خامِ فرم تا نمایش: پایگاه ⇒ تاریخ ⇒ سنجش. */
export function runClaimsCheck(input: ClaimsCheckInput): Result<ClaimsView, CheckFailure> {
  // کش فقط با برابریِ دقیقِ JSON معتبر است (ADR-0088)؛ ناهمخوانی بی‌صدا نادیده گرفته می‌شود.
  const index = input.prepared !== undefined && input.prepared.json === input.corpusJson ? input.prepared.index : indexFromJson(input.corpusJson);
  if (!index.ok) return { ok: false, error: { kind: "corpus", issues: index.error } };
  const iso = jalaliTextToIso(input.jalaliDate);
  if (!iso.ok) return { ok: false, error: { kind: "date", message: iso.error.message } };
  return buildClaimsView(index.value, input.claimsJson, iso.value, input.allowUnverified);
}
