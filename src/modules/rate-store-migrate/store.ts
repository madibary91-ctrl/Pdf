/**
 * فروشگاهِ واقعیِ مهاجرت‌پذیر روی `db` (داخلی): `status`/`migrate` از رابط عمومیِ rate-store-pg؛ `createSchema` فقط پورتِ تزریقیِ گلو را صدا می‌زند
 * (ADR-0100 تصمیم ۳): **این ماژول هیچ SQLای ندارد** — دستورِ DDL در گلوی استقرار (`tooling/cli/rate-store-migrate.ts`) است و نامِ شِما فقط پس از
 * اعتبارسنجیِ همان ذخیره‌سازِ نرخ (`store.schema`) به آن می‌رسد. شِمای نامعتبر ⇒ فقط نامِ متغیر در issues. خطای pg هرگز بیرون نمی‌رود؛ فقط SQLSTATE.
 */
import { createPgRateStore } from "@/modules/rate-store-pg";
import type { RatePgResult, RatePgDatabase } from "@/modules/rate-store-pg";
import { ENV_SCHEMA } from "./args";
import type { CreateSchemaPort, StoreResult } from "./types";

/** SQLSTATE را از زنجیرهٔ `cause` (drizzle خطای pg را می‌پیچد) درمی‌آورد؛ متن را هرگز نمی‌خواند. */
export function sqlstateOf(e: unknown): string | null {
  let cur: unknown = e;
  for (let depth = 0; depth < 6 && typeof cur === "object" && cur !== null; depth++) {
    const rec = cur as { code?: unknown; cause?: unknown };
    if (typeof rec.code === "string" && /^[0-9A-Z]{5}$/.test(rec.code)) return rec.code;
    cur = rec.cause;
  }
  return null;
}

/**
 * سقفِ سمتِ پایگاهِ `status` (ADR-0100 تصمیم ۴): پیش‌فرضِ ۲ ثانیهٔ آداپتور برای مسیرِ داغِ محدودکننده است؛ ابزارِ استقرار ممکن است پشتِ DDLِ یک مهاجرتِ هم‌زمان بماند.
 * `migrate()` این سقف را نمی‌خواند (قفلِ مشورتی و مهلتِ کلِ `--timeout-ms` را دارد).
 */
export const STATUS_TIMEOUT_MS = 30_000;

/**
 * ساعتِ این ابزار **عمداً می‌پرتابد** (ADR-0100 تصمیم ۴): `status`/`migrate` ساعت نمی‌خوانند؛ اگر روزی کسی `read`/`swap`/`purgeExpired` را از این مسیر بزند،
 * آداپتور با `INVALID_CLOCK` شکست‌بسته می‌شود، نه با ساعتِ ساختگی «کار می‌کند». آزمونِ PGِ واقعی ثابت می‌کند که `status`/`up` با همین ساعت کامل اجرا می‌شوند.
 */
export const NO_CLOCK = Object.freeze({
  now: (): number => {
    throw new Error("clock is not available in rate-store-migrate");
  },
});

export function createRealStore(db: unknown, schema: string | null, createSchemaPort: CreateSchemaPort | undefined): StoreResult {
  const pg = db as RatePgDatabase;
  const made = createPgRateStore(pg, { clock: NO_CLOCK, statementTimeoutMs: STATUS_TIMEOUT_MS, ...(schema === null ? {} : { schema }) });
  if (!made.ok) return { ok: false, issues: Object.freeze([`${ENV_SCHEMA} نامعتبر است.`]) };
  const store = made.value;
  const createSchema = (): Promise<RatePgResult<null>> =>
    Promise.resolve()
      .then(() => (createSchemaPort === undefined ? Promise.reject(new Error("no port")) : createSchemaPort(db, store.schema)))
      .then(
        (): RatePgResult<null> => ({ ok: true, value: null }),
        (e: unknown): RatePgResult<null> => {
          const code = sqlstateOf(e);
          return { ok: false, error: { code: "DB_ERROR", message: "ساختنِ شِما ناموفق بود.", ...(code === null ? {} : { pgCode: code }) } };
        },
      );
  return { ok: true, store: { status: () => store.status(), migrate: () => store.migrate(), createSchema } };
}
