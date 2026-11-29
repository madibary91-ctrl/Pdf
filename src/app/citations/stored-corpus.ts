/**
 * خواندنِ فقط‌خواندنیِ پایگاهِ ذخیره‌شده برای میزِ `/citations` (ADR-0087) — سمتِ سرور، با خوانندهٔ تزریقی (بی‌اتصالِ سراسری).
 * اصول:
 *  - **فقط می‌خواند:** تنها `readCorpus` (تراکنشِ فقط‌خواندنیِ REPEATABLE READ و بازاعتبارسنجیِ `loadCorpus`)؛ هرگز `migrate`/`insert*`/`markVerified`.
 *  - **شکست‌به‌سمت‌ایمنی:** هر شکست، مهلت، دادهٔ خراب یا حجمِ بیش‌ازسقف یک حالتِ بستهٔ «در دسترس نیست» است؛ پیامِ خامِ خطا به رابط نمی‌رسد.
 *  - **آنچه فرستاده می‌شود همان است که اعتبارسنجی شده:** JSONِ سریال‌شده دوباره از `loadCorpusFromJson` می‌گذرد و شمارش‌ها باید با Corpus بخوانند.
 *  - هیچ داده‌ای از کاربر (متن/تاریخ) به این‌جا نمی‌رسد؛ فقط پایگاهِ قانون خوانده می‌شود.
 */
import { createHash } from "node:crypto";
import { loadCorpusFromJson, type Corpus } from "@/modules/legal-kb-schema";
import type { KbStore } from "@/modules/legal-kb-store";
import { MAX_STORED_JSON_BYTES, type StoredCorpusState, type StoredCounts, type StoredFailureCode } from "./check-view";

/** رابطِ کمینهٔ مورد نیاز؛ `KbStore` واقعی آن را برآورده می‌کند و آزمون‌ها خوانندهٔ ساختگی می‌دهند. */
export type StoredCorpusReader = Pick<KbStore, "readCorpus">;

export const DEFAULT_STORED_TIMEOUT_MS = 8_000;

export type LoadStoredOptions = Readonly<{ timeoutMs?: number; maxBytes?: number }>;

export function countCorpus(corpus: Corpus): StoredCounts {
  let articles = 0;
  let versions = 0;
  let verifiedVersions = 0;
  for (const doc of corpus.documents) {
    articles += doc.articles.length;
    for (const art of doc.articles) {
      versions += art.versions.length;
      for (const v of art.versions) if (v.provenance.review.status === "legally-verified") verifiedVersions += 1;
    }
  }
  return { documents: corpus.documents.length, articles, versions, verifiedVersions };
}

/** اثرِ انگشتِ کوتاهِ محتوا (۱۶ هگز از SHA-256)؛ برای نسبت‌دادنِ نتیجه به یک تصویرِ مشخص از پایگاه. */
export function fingerprintJson(json: string): string {
  return createHash("sha256").update(json, "utf8").digest("hex").slice(0, 16);
}

const unavailable = (code: StoredFailureCode): StoredCorpusState => ({ kind: "unavailable", code });

type TimedOut = typeof TIMED_OUT;
const TIMED_OUT = Symbol("timed-out");

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | TimedOut> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<TimedOut>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
  });
  // `Promise.race` به هر دو طرف دست‌گیره می‌دهد؛ پس شکستِ دیرهنگامِ کار پس از مهلت «رد‌شدنِ بی‌دست‌گیره» نمی‌شود (آزمون این را می‌پاید).
  return Promise.race([work, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

export async function loadStoredCorpus(reader: StoredCorpusReader, options: LoadStoredOptions = {}): Promise<StoredCorpusState> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_STORED_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_STORED_JSON_BYTES;

  let read: Awaited<ReturnType<StoredCorpusReader["readCorpus"]>> | TimedOut;
  try {
    read = await withTimeout(reader.readCorpus(), timeoutMs);
  } catch {
    return unavailable("INTERNAL"); // خوانندهٔ درست‌رفتار پرتاب نمی‌کند؛ اگر کرد، شکستِ بسته.
  }
  if (read === TIMED_OUT) return unavailable("TIMEOUT");
  if (!read.ok) {
    switch (read.error.code) {
      case "NOT_MIGRATED":
        return { kind: "not-migrated" };
      case "CORRUPT_DATA":
      case "INVALID_CORPUS":
        return unavailable("CORRUPT");
      case "DB_ERROR":
        return unavailable("DB_ERROR");
      default:
        return unavailable("INTERNAL");
    }
  }

  const corpus = read.value;
  if (corpus.documents.length === 0) return { kind: "empty" };

  let json: string;
  try {
    json = JSON.stringify(corpus);
  } catch {
    return unavailable("INTERNAL");
  }
  const bytes = Buffer.byteLength(json, "utf8");
  if (bytes > maxBytes) return { kind: "too-large", bytes, maxBytes };

  const counts = countCorpus(corpus);
  const reloaded = loadCorpusFromJson(json);
  if (!reloaded.ok) return unavailable("CORRUPT");
  const again = countCorpus(reloaded.value);
  if (again.documents !== counts.documents || again.articles !== counts.articles || again.versions !== counts.versions || again.verifiedVersions !== counts.verifiedVersions) {
    return unavailable("CORRUPT");
  }
  return { kind: "ready", json, fingerprint: fingerprintJson(json), bytes, counts };
}
