/**
 * اعتبارسنجیِ مبدأ برای متدهای ناامن (ADR-0096). **رد به‌طورِ پیش‌فرض:**
 * - فقط `GET` و `HEAD` امن‌اند؛ هر متدِ دیگر (حتی ناشناخته/حروفِ کوچک) ناامن است.
 * - متدِ ناامن باید `Origin` داشته باشد و **دقیقاً** در فهرستِ مجاز باشد (`null`، تهی، چندمقداری ⇒ رد؛ `Referer` پشتیبان نیست).
 * - اگر `Sec-Fetch-Site` آمده باشد باید دقیقاً `same-origin` باشد (`same-site` هم رد: زیردامنهٔ دیگر مورد اعتماد نیست).
 * - JSON‌-فقط: `Content-Type` باید `application/json` باشد تا فرمِ HTML نتواند پست کند.
 */
export type OriginVerdict = Readonly<{ ok: true }> | Readonly<{ ok: false; reason: "missing-origin" | "origin-not-allowed" | "cross-site-fetch" }>;

export const isSafeMethod = (method: string): boolean => method === "GET" || method === "HEAD";

export function checkOrigin(a: Readonly<{ method: string; origin: string | null; secFetchSite: string | null; allowed: readonly string[] }>): OriginVerdict {
  if (isSafeMethod(a.method)) return { ok: true };
  if (a.secFetchSite !== null && a.secFetchSite !== "same-origin") return { ok: false, reason: "cross-site-fetch" };
  if (a.origin === null || a.origin === "") return { ok: false, reason: "missing-origin" };
  if (!a.allowed.includes(a.origin)) return { ok: false, reason: "origin-not-allowed" };
  return { ok: true };
}

const JSON_CT_RE = /^application\/json[ \t]*(?:;[ \t]*charset=(?:"utf-8"|utf-8)[ \t]*)?$/i;
export const isJsonContentType = (v: string | null): boolean => v !== null && JSON_CT_RE.test(v);
