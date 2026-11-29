/**
 * سیم‌کشیِ واقعیِ منبعِ «پایگاهِ ذخیره‌شده» (ADR-0087): `@/db` ← `legal-kb-store` ← `loadStoredCorpus`.
 * فقط از صفحهٔ سرور صدا زده می‌شود. `@/db` در نبودِ `DATABASE_URL` هنگامِ import پرتاب می‌کند؛ پس با import پویا و `try/catch`
 * این به حالتِ «در دسترس نیست» تبدیل می‌شود، نه خطای ۵۰۰ برای کلِ صفحه (نمونهٔ ساختگی همچنان کار می‌کند).
 * این‌جا هرگز مهاجرت یا نوشتن نیست؛ لاگ فقط کدِ بستهٔ شکست است (بی‌پیام، بی‌SQL، بی‌رشتهٔ اتصال).
 */
import { createKbStore, DEFAULT_SCHEMA } from "@/modules/legal-kb-store";
import type { StoredCorpusState } from "./check-view";
import { loadStoredCorpus } from "./stored-corpus";

function report(state: StoredCorpusState): StoredCorpusState {
  if (state.kind === "unavailable") console.error(JSON.stringify({ scope: "citations", type: "citations.stored-corpus.unavailable", code: state.code }));
  return state;
}

export async function getStoredCorpusState(schema: string = DEFAULT_SCHEMA): Promise<StoredCorpusState> {
  let db: typeof import("@/db").db;
  try {
    db = (await import("@/db")).db;
  } catch {
    return report({ kind: "unavailable", code: "NO_DATABASE" });
  }
  const made = createKbStore(db, { schema });
  if (!made.ok) return report({ kind: "unavailable", code: "INTERNAL" });
  return report(await loadStoredCorpus(made.value));
}
