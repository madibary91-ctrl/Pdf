/**
 * بهداشتِ راز (ADR-0110): فقط ردِ آشکارا-ضعیف‌ها؛ **این آنتروپی‌سنج نیست** و رازِ قوی را اثبات نمی‌کند.
 * خروجی یک جملهٔ ثابت است (یا `null` = از این سنجش‌ها گذشت)؛ هرگز بخشی از مقدار را برنمی‌گرداند.
 */
import { ENV_LIMITS } from "./names";

/** واژه‌های جانگهدار (≥ ۶ نویسه تا رازِ تصادفی تصادفاً نخورد؛ مقایسه بی‌حساس به حروف). */
export const PLACEHOLDER_WORDS: readonly string[] = Object.freeze([
  "changeme",
  "change-me",
  "change_me",
  "replace",
  "placeholder",
  "example",
  "password",
  "passwd",
  "secret",
]);

const PRINTABLE_ASCII = /^[\u0021-\u007e]+$/;
const MAX_PERIOD = 16;

function isPeriodic(s: string, period: number): boolean {
  for (let i = period; i < s.length; i++) if (s[i] !== s[i - period]) return false;
  return true;
}

function mostlySequential(s: string): boolean {
  let steps = 0;
  for (let i = 1; i < s.length; i++) {
    const d = s.charCodeAt(i) - s.charCodeAt(i - 1);
    if (d === 1 || d === -1) steps++;
  }
  return steps * 4 >= (s.length - 1) * 3;
}

/** `null` = پذیرفته؛ وگرنه دلیلِ ردّ (جملهٔ ثابت). ترتیبِ بررسی ثابت و قطعی است. */
export function checkSecretShape(value: string): string | null {
  if (value.length < ENV_LIMITS.secretMin || value.length > ENV_LIMITS.secretMax) {
    return `باید ${ENV_LIMITS.secretMin} تا ${ENV_LIMITS.secretMax} نویسه باشد.`;
  }
  if (!PRINTABLE_ASCII.test(value)) return "فقط نویسه‌های ASCII چاپ‌شدنی و بدونِ فاصله/خطِ جدید مجاز است (احتمالاً فاصله یا خطِ جدیدِ انتها).";
  if (new Set(value).size < ENV_LIMITS.minDistinctChars) return `تنوعِ نویسه‌ها (کمتر از ${ENV_LIMITS.minDistinctChars}) برای رازِ تصادفی کافی نیست.`;
  for (let p = 1; p <= MAX_PERIOD; p++) if (isPeriodic(value, p)) return "تکرارِ یک الگوی کوتاه است، نه رازِ تصادفی.";
  if (mostlySequential(value)) return "دنباله‌ای (پشت‌سرهم) است، نه رازِ تصادفی.";
  const lower = value.toLowerCase();
  for (const w of PLACEHOLDER_WORDS) if (lower.includes(w)) return "شبیهِ مقدارِ جانگهدار/نمونه است؛ رازِ واقعیِ تصادفی بسازید.";
  return null;
}

/** دو راز نباید یکی باشند و یکی نباید درونِ دیگری بیاید (ADR-0096: رازِ CSRF جدا از رازِ نشست است). */
export function secretsOverlap(a: string, b: string): boolean {
  return a.includes(b) || b.includes(a);
}
