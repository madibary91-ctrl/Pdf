/**
 * نگاشتِ ردیف ⇄ رکورد و مرزبانیِ ورودیِ ذخیره (داخلی). ذخیره یک مرز است در هر دو جهت:
 *  - ورودی (`assert*`): رکوردِ بدشکل پیش از هر نوشتن با `INVALID_RECORD` رد می‌شود (نه فقط با قیدِ پایگاه).
 *  - خروجی (`*FromRow`): ستونِ bigint به‌صورت رشته می‌رسد و باید عددِ صحیحِ امن باشد؛ هر ناهمخوانی ⇒ `CORRUPT_DATA` (شکست‌بسته).
 * همه‌چیز فقط ویژگی‌های **خودی** را می‌خواند؛ رکوردِ برگشتی یخ‌زده است.
 */
import type { ChallengeRecord, MembershipRecord, SessionRecord, UserRecord } from "@/modules/identity";
import { corrupt, invalidRecord } from "./errors";

type ChallengeStatus = ChallengeRecord["status"];
const MAX = Number.MAX_SAFE_INTEGER;
const DIGITS = /^[0-9]{1,16}$/;
const STATUSES: ReadonlySet<string> = new Set<ChallengeStatus>(["active", "consumed", "locked", "void"]);

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (o: Record<string, unknown>, k: string): unknown => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

/** ستونِ عددیِ پایگاه (number برای int، string برای bigint) ⇒ عددِ صحیحِ امنِ نامنفی، وگرنه `CORRUPT_DATA`. */
export function dbInt(v: unknown): number {
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) return v;
  if (typeof v === "string" && DIGITS.test(v)) {
    const n = Number(v);
    if (Number.isSafeInteger(n)) return n;
  }
  throw corrupt();
}
export function dbStr(v: unknown): string {
  if (typeof v === "string" && v.length > 0 && v.length <= 256) return v;
  throw corrupt();
}
export const dbOneRow = (rows: readonly Record<string, unknown>[]): Record<string, unknown> | null => {
  if (rows.length === 0) return null;
  const r = rows[0];
  if (rows.length !== 1 || !isRec(r)) throw corrupt();
  return r;
};

export const isSafeNonNeg = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= MAX;
export const isShortStr = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 256;

/** عکسِ یک‌بارهٔ مستقل از ورودی: آنچه سنجیده شد همان است که نوشته می‌شود (getter/Proxy دوبار پاسخ نمی‌دهد). */
function snapshot(raw: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!isRec(raw)) throw invalidRecord();
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = own(raw, k);
  return out;
}

export function assertChallenge(raw: unknown): ChallengeRecord {
  const r = snapshot(raw, ["id", "phoneKey", "codeMac", "codeLength", "createdAt", "expiresAt", "attempts", "maxAttempts", "status", "version"]);
  const { id, phoneKey, codeMac, status } = r;
  if (!isShortStr(id) || !isShortStr(phoneKey) || !isShortStr(codeMac) || typeof status !== "string" || !STATUSES.has(status)) throw invalidRecord();
  for (const k of ["codeLength", "createdAt", "expiresAt", "attempts", "maxAttempts", "version"]) if (!isSafeNonNeg(r[k])) throw invalidRecord();
  return Object.freeze({
    id,
    phoneKey,
    codeMac,
    codeLength: r["codeLength"] as number,
    createdAt: r["createdAt"] as number,
    expiresAt: r["expiresAt"] as number,
    attempts: r["attempts"] as number,
    maxAttempts: r["maxAttempts"] as number,
    status: status as ChallengeStatus,
    version: r["version"] as number,
  });
}

export function assertSession(raw: unknown): SessionRecord {
  const r = snapshot(raw, ["tokenHash", "userId", "createdAt", "lastSeenAt", "absoluteExpiresAt", "revokedAt"]);
  if (!isShortStr(r["tokenHash"]) || !isShortStr(r["userId"])) throw invalidRecord();
  for (const k of ["createdAt", "lastSeenAt", "absoluteExpiresAt"]) if (!isSafeNonNeg(r[k])) throw invalidRecord();
  if (r["revokedAt"] !== null && !isSafeNonNeg(r["revokedAt"])) throw invalidRecord();
  return Object.freeze({
    tokenHash: r["tokenHash"],
    userId: r["userId"],
    createdAt: r["createdAt"] as number,
    lastSeenAt: r["lastSeenAt"] as number,
    absoluteExpiresAt: r["absoluteExpiresAt"] as number,
    revokedAt: r["revokedAt"] as number | null,
  });
}

export function assertUser(raw: unknown): UserRecord {
  const r = snapshot(raw, ["id", "phone", "createdAt"]);
  if (!isShortStr(r["id"]) || !isShortStr(r["phone"]) || !isSafeNonNeg(r["createdAt"])) throw invalidRecord();
  return Object.freeze({ id: r["id"], phone: r["phone"], createdAt: r["createdAt"] });
}

export const challengeFromRow = (row: Record<string, unknown>): ChallengeRecord => {
  const status = row["status"];
  if (typeof status !== "string" || !STATUSES.has(status)) throw corrupt();
  return Object.freeze({
    id: dbStr(row["id"]),
    phoneKey: dbStr(row["phone_key"]),
    codeMac: dbStr(row["code_mac"]),
    codeLength: dbInt(row["code_length"]),
    createdAt: dbInt(row["created_at_ms"]),
    expiresAt: dbInt(row["expires_at_ms"]),
    attempts: dbInt(row["attempts"]),
    maxAttempts: dbInt(row["max_attempts"]),
    status: status as ChallengeStatus,
    version: dbInt(row["version"]),
  });
};

export const sessionFromRow = (row: Record<string, unknown>): SessionRecord =>
  Object.freeze({
    tokenHash: dbStr(row["token_hash"]),
    userId: dbStr(row["user_id"]),
    createdAt: dbInt(row["created_at_ms"]),
    lastSeenAt: dbInt(row["last_seen_at_ms"]),
    absoluteExpiresAt: dbInt(row["absolute_expires_at_ms"]),
    revokedAt: row["revoked_at_ms"] === null ? null : dbInt(row["revoked_at_ms"]),
  });

export const userFromRow = (row: Record<string, unknown>): UserRecord => Object.freeze({ id: dbStr(row["id"]), phone: dbStr(row["phone"]), createdAt: dbInt(row["created_at_ms"]) });

export function membershipFromRow(row: Record<string, unknown>): MembershipRecord {
  if (typeof row["active"] !== "boolean") throw corrupt();
  return Object.freeze({ userId: dbStr(row["user_id"]), tenantId: dbStr(row["tenant_id"]), role: dbStr(row["role"]), active: row["active"] });
}

/** ستون‌های `SELECT` (متنِ ثابت؛ bigint ها `::text` تا دقتِ ۵۳بیتی از دست نرود). */
export const CHALLENGE_COLUMNS =
  "id, phone_key, code_mac, code_length, created_at_ms::text AS created_at_ms, expires_at_ms::text AS expires_at_ms, attempts, max_attempts, status, version::text AS version";
export const SESSION_COLUMNS =
  "token_hash, user_id, created_at_ms::text AS created_at_ms, last_seen_at_ms::text AS last_seen_at_ms, absolute_expires_at_ms::text AS absolute_expires_at_ms, revoked_at_ms::text AS revoked_at_ms";
export const USER_COLUMNS = "id, phone, created_at_ms::text AS created_at_ms";
