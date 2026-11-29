/**
 * `createPgRateStore(drizzle(pool), {clock, schema?})` ← ذخیرهٔ مشترکِ محدودکنندهٔ نرخ روی PostgreSQL (ADR-0099).
 *
 * - `swap` یک دستورِ **اتمیکِ شرطی** است (بدونِ «بخوان-بنویسِ» جدا): `expected===null` ⇒ `INSERT … ON CONFLICT DO UPDATE … WHERE` فقط روی
 *   ردیفِ منقضی؛ `expected=n` ⇒ `UPDATE … WHERE key AND tat_ms=n AND زنده`. برنده دقیقاً کسی است که یک ردیف برگرداند؛ باخت ⇒ `false`.
 * - زندگی با ساعتِ **تزریقی** سنجیده می‌شود (نه ساعتِ پایگاه) تا با TATِ محدودکننده در یک مقیاس باشد؛ ساعتِ نامعتبر ⇒ پرتاب.
 * - هر عملیات یک تراکنشِ کوتاه با `statement_timeout`/`lock_timeout`؛ نوشتن در جلسهٔ ناامن (تریگرِ خاموش) بسته است.
 * - هر خطا ⇒ `RatePgFailure` با پیامِ ثابت (هرگز IP/SQL/متنِ pg)؛ محدودکننده پرتاب را `unavailable` (شکست‌بسته) می‌کند.
 */
import { sql } from "drizzle-orm";
import { corrupt, invalidArgument, pgError, toPgError } from "./errors";
import { assertReady, migrate as runMigrate, status as runStatus } from "./migrate";
import { parseSchemaName, RATE_PG_DEFAULT_SCHEMA, STATE_TABLE, tableRef } from "./naming";
import type { PgRateStore, RatePgClock, RatePgDatabase, RatePgExecutor, RatePgResult, RatePgStoreOptions } from "./types";

export const STORE_LIMITS = Object.freeze({
  keyMax: 300,
  minTimeoutMs: 100,
  maxTimeoutMs: 60_000,
  defaultTimeoutMs: 2_000,
  purge: Object.freeze({ min: 1, default: 1_000, max: 10_000 }),
});

const isNonNegInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isSafeInt = (v: unknown, min: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min;
/** bigint را به‌صورتِ متن می‌فرستیم (pg عددِ بزرگ را رشته می‌خواند)؛ پارامترِ پیوندی با `::bigint`. */
const big = (n: number): string => String(n);

/** جفتِ جانشینِ تنها در UTF-16 ⇒ pg نمی‌تواند کدگذاری کند و دو کلیدِ متفاوت یکی می‌شدند؛ NUL را pg نمی‌پذیرد. */
function validKey(key: unknown): key is string {
  if (typeof key !== "string" || key.length < 1 || key.length > STORE_LIMITS.keyMax || key.includes("\u0000")) return false;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = key.charCodeAt(i + 1);
      if (!(d >= 0xdc00 && d <= 0xdfff)) return false;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) return false;
  }
  return true;
}

/** مقدارِ ستونِ bigint (متن) ← عددِ صحیحِ امن؛ هر چیزِ دیگر ⇒ دادهٔ خراب. */
function dbInt(v: unknown): number {
  if (typeof v !== "string" || !/^(0|[1-9][0-9]{0,15})$/.test(v)) throw corrupt();
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw corrupt();
  return n;
}

const rowsOf = (res: unknown): readonly Record<string, unknown>[] => {
  const rows: unknown = (res as { rows?: unknown } | undefined)?.rows;
  if (!Array.isArray(rows)) throw corrupt();
  return rows as readonly Record<string, unknown>[];
};

export function createPgRateStore(db: RatePgDatabase, options: RatePgStoreOptions): RatePgResult<PgRateStore> {
  const bad = (message: string): RatePgResult<never> => ({ ok: false, error: { code: "INVALID_INPUT", message } });
  if (typeof db !== "object" || db === null || typeof db.execute !== "function" || typeof db.transaction !== "function") return bad("پایگاه باید execute و transaction داشته باشد.");
  if (typeof options !== "object" || options === null) return bad("گزینه‌ها باید شیء باشند.");
  const clock: RatePgClock | undefined = options.clock;
  if (typeof clock !== "object" || clock === null || typeof clock.now !== "function") return bad("clock باید now داشته باشد.");
  const parsed = parseSchemaName(options.schema ?? RATE_PG_DEFAULT_SCHEMA);
  if (!parsed.ok) return parsed;
  const schema = parsed.value;
  const timeout = options.statementTimeoutMs ?? STORE_LIMITS.defaultTimeoutMs;
  if (!isSafeInt(timeout, STORE_LIMITS.minTimeoutMs) || timeout > STORE_LIMITS.maxTimeoutMs) {
    return bad(`statementTimeoutMs باید عددِ صحیحی در ${STORE_LIMITS.minTimeoutMs} تا ${STORE_LIMITS.maxTimeoutMs} باشد.`);
  }
  const state = tableRef(schema, STATE_TABLE);
  let ready = false;

  const nowMs = (): number => {
    let t: unknown;
    try {
      t = clock.now();
    } catch {
      throw pgError("INVALID_CLOCK");
    }
    if (!isNonNegInt(t)) throw pgError("INVALID_CLOCK");
    return t;
  };

  /** سقفِ سمتِ پایگاهِ هر تراکنش. */
  const applyTimeouts = (tx: RatePgExecutor): PromiseLike<unknown> =>
    tx.execute(sql`SELECT set_config('statement_timeout', ${String(timeout)}, true) AS a, set_config('lock_timeout', ${String(timeout)}, true) AS b`);

  async function run<T>(mode: "read" | "write", fn: (tx: RatePgExecutor) => Promise<T>): Promise<T> {
    try {
      return await db.transaction(
        async (tx) => {
          const guard = await tx.execute(
            sql`SELECT set_config('statement_timeout', ${String(timeout)}, true) AS a, set_config('lock_timeout', ${String(timeout)}, true) AS b, current_setting('session_replication_role') AS role`,
          );
          if (mode === "write" && rowsOf(guard)[0]?.["role"] !== "origin") throw pgError("UNSAFE_SESSION");
          if (!ready) {
            await assertReady(tx, schema);
            ready = true;
          }
          return await fn(tx);
        },
        { accessMode: mode === "read" ? "read only" : "read write" },
      );
    } catch (e) {
      throw toPgError(e);
    }
  }

  const store: PgRateStore = {
    schema,

    read: async (key) => {
      if (!validKey(key)) throw invalidArgument();
      const t = nowMs();
      return run("read", async (tx) => {
        const rows = rowsOf(await tx.execute(sql`SELECT tat_ms::text AS tat FROM ${state} WHERE key = ${key} AND expires_at_ms > ${big(t)}::bigint`));
        if (rows.length === 0) return null;
        if (rows.length > 1) throw corrupt();
        return dbInt((rows[0] as Record<string, unknown>)["tat"]);
      });
    },

    swap: async (key, expected, next, expiresAtMs) => {
      if (!validKey(key) || !(expected === null || isNonNegInt(expected)) || !isNonNegInt(next) || !isNonNegInt(expiresAtMs)) throw invalidArgument();
      const t = nowMs();
      return run("write", async (tx) => {
        const res =
          expected === null
            ? await tx.execute(sql`INSERT INTO ${state} AS rs (key, tat_ms, expires_at_ms) VALUES (${key}, ${big(next)}::bigint, ${big(expiresAtMs)}::bigint)
                ON CONFLICT (key) DO UPDATE SET tat_ms = EXCLUDED.tat_ms, expires_at_ms = EXCLUDED.expires_at_ms
                WHERE rs.expires_at_ms <= ${big(t)}::bigint RETURNING 1 AS won`)
            : await tx.execute(sql`UPDATE ${state} SET tat_ms = ${big(next)}::bigint, expires_at_ms = ${big(expiresAtMs)}::bigint
                WHERE key = ${key} AND tat_ms = ${big(expected)}::bigint AND expires_at_ms > ${big(t)}::bigint RETURNING 1 AS won`);
        const n = rowsOf(res).length;
        if (n === 1) return true;
        if (n === 0) return false;
        throw corrupt();
      });
    },

    purgeExpired: async (limit) => {
      const n = limit ?? STORE_LIMITS.purge.default;
      if (!isSafeInt(n, STORE_LIMITS.purge.min) || n > STORE_LIMITS.purge.max) throw invalidArgument();
      const t = nowMs();
      return run("write", async (tx) => {
        // FOR UPDATE SKIP LOCKED: نوشتنِ زنده را مسدود نمی‌کند و ردیفی که هم‌زمان زنده شد (در بازبینیِ READ COMMITTED) پاک نمی‌شود.
        const rows = rowsOf(
          await tx.execute(sql`WITH doomed AS (
              SELECT key FROM ${state} WHERE expires_at_ms <= ${big(t)}::bigint ORDER BY expires_at_ms LIMIT ${n} FOR UPDATE SKIP LOCKED
            ), gone AS (DELETE FROM ${state} s USING doomed d WHERE s.key = d.key RETURNING 1) SELECT count(*)::text AS n FROM gone`),
        );
        return dbInt((rows[0] as Record<string, unknown> | undefined)?.["n"]);
      });
    },

    migrate: () => runMigrate(db, schema),
    status: () => runStatus(db, schema, applyTimeouts),
  };
  return { ok: true, value: Object.freeze(store) };
}
