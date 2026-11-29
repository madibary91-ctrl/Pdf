/** نشست‌های مات (opaque): توکنِ تصادفیِ ۲۵۶بیتی؛ فقط هشِ آن ذخیره می‌شود. سقفِ بی‌کاری و سقفِ مطلق جدا هستند. */
import { ID_RE } from "./authz";
import { drawBytes, ownRecord, toBase64Url } from "./hex";
import type { CryptoPort, IdentityConfig, SessionRecord } from "./types";

export const SESSION_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const hashSessionToken = (c: CryptoPort, token: string): string => c.sha256Hex(`session.v1|${token}`);

export function issueSession(a: Readonly<{ crypto: CryptoPort; config: IdentityConfig; userId: string; now: number }>): Readonly<{ token: string; record: SessionRecord }> {
  const token = toBase64Url(drawBytes(a.crypto.randomBytes, 32));
  const record: SessionRecord = Object.freeze({
    tokenHash: hashSessionToken(a.crypto, token),
    userId: a.userId,
    createdAt: a.now,
    lastSeenAt: a.now,
    absoluteExpiresAt: a.now + a.config.sessionAbsoluteTtlMs,
    revokedAt: null,
  });
  return { token, record };
}

export type SessionState = "valid" | "revoked" | "expired-absolute" | "expired-idle";
export type SessionEvaluation = Readonly<{ state: SessionState; touch: boolean }>;

/** ترتیبِ بررسی: ابطال ← سقفِ مطلق ← بی‌کاری. `lastSeenAt` در آینده (ساعتِ برگشته) ⇒ منقضی‌نشده ولی `touch` می‌خواهد. */
export function evaluateSession(s: SessionRecord, now: number, cfg: Pick<IdentityConfig, "sessionIdleTtlMs" | "touchIntervalMs">): SessionEvaluation {
  if (s.revokedAt !== null) return { state: "revoked", touch: false };
  if (now >= s.absoluteExpiresAt) return { state: "expired-absolute", touch: false };
  if (now - s.lastSeenAt >= cfg.sessionIdleTtlMs) return { state: "expired-idle", touch: false };
  return { state: "valid", touch: s.lastSeenAt > now || now - s.lastSeenAt >= cfg.touchIntervalMs };
}

export function parseSession(raw: unknown): SessionRecord | null {
  const r = ownRecord(raw);
  if (r === null) return null;
  const int = (k: string): number | null => (typeof r[k] === "number" && Number.isSafeInteger(r[k]) && (r[k] as number) >= 0 ? (r[k] as number) : null);
  const tokenHash = r["tokenHash"];
  const userId = r["userId"];
  const createdAt = int("createdAt");
  const lastSeenAt = int("lastSeenAt");
  const absoluteExpiresAt = int("absoluteExpiresAt");
  const revoked = r["revokedAt"];
  if (typeof tokenHash !== "string" || !/^[0-9a-f]{64}$/.test(tokenHash)) return null;
  if (typeof userId !== "string" || !ID_RE.test(userId)) return null;
  if (createdAt === null || lastSeenAt === null || absoluteExpiresAt === null) return null;
  if (revoked !== null && !(typeof revoked === "number" && Number.isSafeInteger(revoked) && revoked >= 0)) return null;
  return Object.freeze({ tokenHash, userId, createdAt, lastSeenAt, absoluteExpiresAt, revokedAt: revoked as number | null });
}
