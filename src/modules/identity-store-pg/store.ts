/**
 * آداپتور PostgreSQL پورتِ `IdentityStore` (ADR-0093، برش ۲ از ۷ی identity).
 * ضمانت‌ها (`runStoreContract`ِ identity را می‌گذراند + آزمون‌های سخت‌گیرانهٔ PG):
 *  - `swapChallenge` اتمی و CAS است: یک `UPDATE … WHERE id AND version AND (ستون‌های ثابت)`؛ زیرِ رقابت، PostgreSQL پس از آزادشدنِ قفلِ ردیف
 *    شرط را دوباره می‌سنجد، پس دقیقاً یک برنده. ماشینِ حالتِ چالش و ثابت‌بودنِ ستون‌های هویتی را تریگرهای پایگاه هم اجرا می‌کنند.
 *  - `insertUserIfAbsent` با `ON CONFLICT (phone) DO NOTHING` و خواندنِ رکوردِ برنده؛ دو ثبت‌نامِ هم‌زمان یک کاربر می‌سازند.
 *  - رکوردِ ورودی پیش از نوشتن و هر ردیفِ خوانده‌شده مرزبانی می‌شود (rows.ts)؛ ردیفِ خراب ⇒ `CORRUPT_DATA`، هرگز نادیده.
 *  - هر عملیات یک تراکنشِ کوتاه با `statement_timeout`/`lock_timeout` (`set_config(…, true)` ⇒ به اتصالِ استخر نشت نمی‌کند)؛ خواندن `read only`.
 *    نوشتن فقط با `session_replication_role = origin` (وگرنه تریگرها اجرا نمی‌شوند) ⇒ `UNSAFE_SESSION`.
 *  - آمادگیِ شِما (checksum، قیدها، تریگرها) پیش از نخستین عملیاتِ موفقِ هر نمونه سنجیده می‌شود؛ ناهمخوان ⇒ خطا، و تا موفق نشده هر بار دوباره. `status()` همیشه تازه می‌خواند.
 *  - هرگز متنِ خطای pg/drizzle (که پارامترها = شماره و هشِ توکن را دارد) بیرون نمی‌رود؛ فقط `IdentityPgFailure` با پیامِ ثابت و SQLSTATE.
 * همهٔ مقدارها پارامترِ پیوندی‌اند؛ تنها متنِ ثابتِ SQL فهرستِ ستون‌هاست.
 */
import { sql } from "drizzle-orm";
import type { ChallengeRecord, SessionRecord, UserRecord } from "@/modules/identity";
import { invalidRecord, pgError, toPgError, corrupt } from "./errors";
import { assertReady, migrate, status } from "./migrate";
import { CHALLENGES_TABLE, IDENTITY_PG_DEFAULT_SCHEMA, MEMBERSHIPS_TABLE, SESSIONS_TABLE, USERS_TABLE, parseSchemaName, tableRef } from "./naming";
import {
  CHALLENGE_COLUMNS,
  SESSION_COLUMNS,
  USER_COLUMNS,
  assertChallenge,
  assertSession,
  assertUser,
  challengeFromRow,
  dbInt,
  dbOneRow,
  isSafeNonNeg,
  membershipFromRow,
  sessionFromRow,
  userFromRow,
} from "./rows";
import type { IdentityPgDatabase, IdentityPgExecutor, IdentityPgResult, IdentityPgStoreOptions, PgIdentityStore } from "./types";

export const STORE_LIMITS = Object.freeze({ minTimeoutMs: 100, maxTimeoutMs: 60_000, defaultTimeoutMs: 5000, maxRateRows: 1000, maxKeyLength: 256 });

const isSafeInt = (v: unknown, lo: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= lo;
const COLS = {
  challenge: sql.raw(CHALLENGE_COLUMNS),
  session: sql.raw(SESSION_COLUMNS),
  user: sql.raw(USER_COLUMNS),
} as const;
const big = (n: number): string => String(n);

/** کلیدِ جست‌وجو: غیررشته ⇒ باگِ فراخوان (پرتاب)؛ بیش‌ازحدِ بلند ⇒ هرگز مطابقت ندارد (بی‌رفت‌وبرگشت). */
function key(v: unknown): string | null {
  if (typeof v !== "string") throw invalidRecord();
  return v.length > STORE_LIMITS.maxKeyLength ? null : v;
}

export function createPgIdentityStore(db: IdentityPgDatabase, options: IdentityPgStoreOptions = {}): IdentityPgResult<PgIdentityStore> {
  const bad = (message: string): IdentityPgResult<never> => ({ ok: false, error: { code: "INVALID_INPUT", message } });
  if (typeof db !== "object" || db === null || typeof db.execute !== "function" || typeof db.transaction !== "function") return bad("پایگاه باید execute و transaction داشته باشد.");
  if (typeof options !== "object" || options === null) return bad("گزینه‌ها باید شیء باشند.");
  const parsed = parseSchemaName(options.schema ?? IDENTITY_PG_DEFAULT_SCHEMA);
  if (!parsed.ok) return parsed;
  const schema = parsed.value;
  const timeout = options.statementTimeoutMs ?? STORE_LIMITS.defaultTimeoutMs;
  if (!isSafeInt(timeout, STORE_LIMITS.minTimeoutMs) || timeout > STORE_LIMITS.maxTimeoutMs) {
    return bad(`statementTimeoutMs باید عددِ صحیحی در ${STORE_LIMITS.minTimeoutMs} تا ${STORE_LIMITS.maxTimeoutMs} باشد.`);
  }
  const users = tableRef(schema, USERS_TABLE);
  const challenges = tableRef(schema, CHALLENGES_TABLE);
  const sessions = tableRef(schema, SESSIONS_TABLE);
  const memberships = tableRef(schema, MEMBERSHIPS_TABLE);
  let ready = false;

  /** سقفِ سمتِ پایگاهِ هر تراکنش؛ ستونِ دوم نقشِ تکرارِ جلسه را برمی‌گرداند (نگهبانِ نوشتن). */
  const applyTimeouts = (tx: IdentityPgExecutor): PromiseLike<unknown> =>
    tx.execute(sql`SELECT set_config('statement_timeout', ${String(timeout)}, true) AS a, set_config('lock_timeout', ${String(timeout)}, true) AS b`);

  async function run<T>(mode: "read" | "write", fn: (tx: IdentityPgExecutor) => Promise<T>): Promise<T> {
    try {
      return await db.transaction(
        async (tx) => {
          const guard = await tx.execute(
            sql`SELECT set_config('statement_timeout', ${String(timeout)}, true) AS a, set_config('lock_timeout', ${String(timeout)}, true) AS b, current_setting('session_replication_role') AS role`,
          );
          if (mode === "write" && guard.rows[0]?.["role"] !== "origin") throw pgError("UNSAFE_SESSION");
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

  const store: Omit<PgIdentityStore, "schema" | "migrate" | "status"> = {
    findUserByPhone: async (phone) => {
      const k = key(phone);
      if (k === null) return null;
      return run("read", async (tx) => {
        const row = dbOneRow((await tx.execute(sql`SELECT ${COLS.user} FROM ${users} WHERE phone = ${k}`)).rows);
        return row === null ? null : userFromRow(row);
      });
    },

    insertUserIfAbsent: async (user) => {
      const u: UserRecord = assertUser(user);
      return run("write", async (tx) => {
        const ins = dbOneRow(
          (await tx.execute(sql`INSERT INTO ${users} (id, phone, created_at_ms) VALUES (${u.id}, ${u.phone}, ${big(u.createdAt)}::bigint)
            ON CONFLICT (phone) DO NOTHING RETURNING ${COLS.user}`)).rows,
        );
        if (ins !== null) return userFromRow(ins);
        const existing = dbOneRow((await tx.execute(sql`SELECT ${COLS.user} FROM ${users} WHERE phone = ${u.phone}`)).rows);
        if (existing === null) throw corrupt();
        return userFromRow(existing);
      });
    },

    listChallengeTimes: async (phoneKey, sinceMs) => {
      const k = key(phoneKey);
      if (typeof sinceMs !== "number" || !Number.isSafeInteger(sinceMs)) throw invalidRecord();
      if (k === null) return [];
      return run("read", async (tx) => {
        const res = await tx.execute(sql`SELECT created_at_ms::text AS created_text FROM ${challenges}
          WHERE phone_key = ${k} AND created_at_ms > ${big(sinceMs)}::bigint ORDER BY ${challenges}.created_at_ms DESC LIMIT ${STORE_LIMITS.maxRateRows}`);
        return Object.freeze(res.rows.map((r) => dbInt(r["created_text"])));
      });
    },

    insertChallenge: async (challenge) => {
      const c: ChallengeRecord = assertChallenge(challenge);
      await run("write", async (tx) => {
        await tx.execute(sql`INSERT INTO ${challenges}
          (id, phone_key, code_mac, code_length, created_at_ms, expires_at_ms, attempts, max_attempts, status, version)
          VALUES (${c.id}, ${c.phoneKey}, ${c.codeMac}, ${c.codeLength}, ${big(c.createdAt)}::bigint, ${big(c.expiresAt)}::bigint,
            ${c.attempts}, ${c.maxAttempts}, ${c.status}, ${big(c.version)}::bigint)`);
      });
    },

    findLatestChallenge: async (phoneKey) => {
      const k = key(phoneKey);
      if (k === null) return null;
      return run("read", async (tx) => {
        const row = dbOneRow((await tx.execute(sql`SELECT ${COLS.challenge} FROM ${challenges} WHERE phone_key = ${k} ORDER BY seq DESC LIMIT 1`)).rows);
        return row === null ? null : challengeFromRow(row);
      });
    },

    swapChallenge: async (expectedVersion, next) => {
      if (!isSafeNonNeg(expectedVersion)) throw invalidRecord();
      const n: ChallengeRecord = assertChallenge(next);
      // نسخهٔ بعدی دقیقاً +۱ است (تریگر هم همین را می‌خواهد)؛ غیرِ آن هرگز اعمال نمی‌شود.
      if (n.version !== expectedVersion + 1) return false;
      return run("write", async (tx) => {
        const res = await tx.execute(sql`UPDATE ${challenges} SET attempts = ${n.attempts}, status = ${n.status}, version = ${big(n.version)}::bigint
          WHERE id = ${n.id} AND version = ${big(expectedVersion)}::bigint
            AND phone_key = ${n.phoneKey} AND code_mac = ${n.codeMac} AND code_length = ${n.codeLength}
            AND created_at_ms = ${big(n.createdAt)}::bigint AND expires_at_ms = ${big(n.expiresAt)}::bigint AND max_attempts = ${n.maxAttempts}
          RETURNING id`);
        return res.rows.length === 1;
      });
    },

    insertSession: async (session) => {
      const s: SessionRecord = assertSession(session);
      await run("write", async (tx) => {
        // درجِ تکراری عمداً می‌پرتابد (۲۳۵۰۵): نشستِ ابطال‌شده با درجِ دوباره هرگز زنده نمی‌شود.
        await tx.execute(sql`INSERT INTO ${sessions}
          (token_hash, user_id, created_at_ms, last_seen_at_ms, absolute_expires_at_ms, revoked_at_ms)
          VALUES (${s.tokenHash}, ${s.userId}, ${big(s.createdAt)}::bigint, ${big(s.lastSeenAt)}::bigint, ${big(s.absoluteExpiresAt)}::bigint,
            ${s.revokedAt === null ? null : big(s.revokedAt)}::bigint)`);
      });
    },

    findSession: async (tokenHash) => {
      const k = key(tokenHash);
      if (k === null) return null;
      return run("read", async (tx) => {
        const row = dbOneRow((await tx.execute(sql`SELECT ${COLS.session} FROM ${sessions} WHERE token_hash = ${k}`)).rows);
        return row === null ? null : sessionFromRow(row);
      });
    },

    touchSession: async (tokenHash, lastSeenAt) => {
      const k = key(tokenHash);
      if (!isSafeNonNeg(lastSeenAt)) throw invalidRecord();
      if (k === null) return;
      await run("write", async (tx) => {
        await tx.execute(sql`UPDATE ${sessions} SET last_seen_at_ms = ${big(lastSeenAt)}::bigint WHERE token_hash = ${k}`);
      });
    },

    revokeSession: async (tokenHash, at) => {
      const k = key(tokenHash);
      if (!isSafeNonNeg(at)) throw invalidRecord();
      if (k === null) return;
      await run("write", async (tx) => {
        await tx.execute(sql`UPDATE ${sessions} SET revoked_at_ms = ${big(at)}::bigint WHERE token_hash = ${k} AND revoked_at_ms IS NULL`);
      });
    },

    revokeAllSessions: async (userId, at) => {
      const k = key(userId);
      if (!isSafeNonNeg(at)) throw invalidRecord();
      if (k === null) return 0;
      return run("write", async (tx) => {
        const res = await tx.execute(sql`UPDATE ${sessions} SET revoked_at_ms = ${big(at)}::bigint WHERE user_id = ${k} AND revoked_at_ms IS NULL RETURNING token_hash`);
        return res.rows.length;
      });
    },

    findMembership: async (userId, tenantId) => {
      const u = key(userId);
      const t = key(tenantId);
      if (u === null || t === null) return null;
      return run("read", async (tx) => {
        const row = dbOneRow((await tx.execute(sql`SELECT user_id, tenant_id, role, active FROM ${memberships} WHERE user_id = ${u} AND tenant_id = ${t}`)).rows);
        return row === null ? null : membershipFromRow(row);
      });
    },
  };

  return {
    ok: true,
    value: Object.freeze({
      ...store,
      schema,
      migrate: async () => {
        ready = false; // هر مهاجرتِ تازه (موفق یا ناموفق) ⇒ نمونه بار دیگر با نگهبانِ آمادگی می‌سنجد
        return migrate(db, schema);
      },
      status: () => status(db, schema, applyTimeouts),
    }),
  };
}
