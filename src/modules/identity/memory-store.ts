/**
 * ذخیرهٔ درون‌حافظه‌ای: **فقط آزمون/توسعه** (بینِ فرایندها اشتراکی نیست). مرجعِ رفتاریِ قراردادِ `IdentityStore` برای آداپتورِ PG.
 * عضویت‌ها فقط با `seedMembership` (مدیریتِ مستأجر برشِ بعد است).
 */
import type { ChallengeRecord, IdentityStore, MembershipRecord, SessionRecord, UserRecord } from "./types";

export type MemoryIdentityStore = IdentityStore & Readonly<{ seedMembership: (m: MembershipRecord) => void; snapshot: () => Readonly<{ users: number; challenges: number; sessions: number }> }>;

export function createMemoryIdentityStore(): MemoryIdentityStore {
  const usersByPhone = new Map<string, UserRecord>();
  const challenges: ChallengeRecord[] = [];
  const sessions = new Map<string, SessionRecord>();
  const memberships = new Map<string, MembershipRecord>();
  const mKey = (u: string, t: string): string => `${u}\u0000${t}`;
  return Object.freeze({
    findUserByPhone: async (phone: string) => usersByPhone.get(phone) ?? null,
    insertUserIfAbsent: async (user: UserRecord) => {
      const cur = usersByPhone.get(user.phone);
      if (cur !== undefined) return cur;
      usersByPhone.set(user.phone, user);
      return user;
    },
    listChallengeTimes: async (phoneKey: string, sinceMs: number) => challenges.filter((c) => c.phoneKey === phoneKey && c.createdAt > sinceMs).map((c) => c.createdAt),
    insertChallenge: async (c: ChallengeRecord) => {
      challenges.push(c);
    },
    findLatestChallenge: async (phoneKey: string) => {
      for (let i = challenges.length - 1; i >= 0; i -= 1) if ((challenges[i] as ChallengeRecord).phoneKey === phoneKey) return challenges[i] as ChallengeRecord;
      return null;
    },
    swapChallenge: async (expectedVersion: number, next: ChallengeRecord) => {
      const i = challenges.findIndex((c) => c.id === next.id);
      const cur = challenges[i];
      if (cur === undefined || cur.version !== expectedVersion) return false;
      challenges[i] = next;
      return true;
    },
    insertSession: async (s: SessionRecord) => {
      sessions.set(s.tokenHash, s);
    },
    findSession: async (h: string) => sessions.get(h) ?? null,
    touchSession: async (h: string, at: number) => {
      const s = sessions.get(h);
      if (s !== undefined) sessions.set(h, Object.freeze({ ...s, lastSeenAt: at }));
    },
    revokeSession: async (h: string, at: number) => {
      const s = sessions.get(h);
      if (s !== undefined && s.revokedAt === null) sessions.set(h, Object.freeze({ ...s, revokedAt: at }));
    },
    revokeAllSessions: async (userId: string, at: number) => {
      let n = 0;
      for (const [h, s] of sessions) {
        if (s.userId === userId && s.revokedAt === null) {
          sessions.set(h, Object.freeze({ ...s, revokedAt: at }));
          n += 1;
        }
      }
      return n;
    },
    findMembership: async (u: string, t: string) => memberships.get(mKey(u, t)) ?? null,
    seedMembership: (m: MembershipRecord) => {
      memberships.set(mKey(m.userId, m.tenantId), m);
    },
    snapshot: () => ({ users: usersByPhone.size, challenges: challenges.length, sessions: sessions.size }),
  });
}
