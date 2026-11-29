/**
 * نقش‌ها و جداسازیِ مستأجر. اصلِ طراحی: **رد به‌طورِ پیش‌فرض**. مستأجر هر درخواست از عضویتِ زنده سنجیده می‌شود
 * (نه از نقشِ ذخیره‌شده در نشست) تا لغوِ عضویت فوراً اثر کند. هیچ نقشِ «فرامستأجر» وجود ندارد (ADR-0092 بند ۶).
 * مجموعهٔ نقش/مجوز **موقت** است و باید مالکِ محصول/امنیت تأیید کند.
 */
import { ownRecord } from "./hex";
import type { IdentityError, IdentityResult, MembershipRecord } from "./types";

export const ROLES = Object.freeze(["owner", "admin", "member", "viewer"] as const);
export type Role = (typeof ROLES)[number];
export const PERMISSIONS = Object.freeze(["tenant:manage", "member:manage", "audit:read", "data:read", "data:write"] as const);
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = Object.freeze({
  owner: Object.freeze(["tenant:manage", "member:manage", "audit:read", "data:read", "data:write"] as const),
  admin: Object.freeze(["member:manage", "audit:read", "data:read", "data:write"] as const),
  member: Object.freeze(["data:read", "data:write"] as const),
  viewer: Object.freeze(["data:read"] as const),
});

/** شناسه‌ها: فقط نویسه‌های امن، غیرتهی ⇒ `"" === ""` هرگز «هم‌مستأجر» نمی‌شود. */
export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export type Principal = Readonly<{ userId: string; tenantId: string; role: Role }>;

const FORBIDDEN: IdentityError = Object.freeze({ code: "FORBIDDEN" as const, message: "دسترسی مجاز نیست.", retryable: false });
const UNAUTH: IdentityError = Object.freeze({ code: "UNAUTHENTICATED" as const, message: "ورود لازم است.", retryable: false });
const deny = (): IdentityResult<never> => ({ ok: false, error: FORBIDDEN });

const isRole = (v: unknown): v is Role => typeof v === "string" && (ROLES as readonly string[]).includes(v);
const isPermission = (v: unknown): v is Permission => typeof v === "string" && (PERMISSIONS as readonly string[]).includes(v);

/** عضویتِ خوانده‌شده از ذخیره ⇒ Principal. عضویتِ غیرفعال، ناهم‌خوان با (کاربر، مستأجر) یا نقشِ ناشناخته ⇒ FORBIDDEN. */
export function buildPrincipal(userId: string, tenantId: string, raw: unknown): IdentityResult<Principal> {
  if (!ID_RE.test(userId) || !ID_RE.test(tenantId)) return deny();
  const m = ownRecord(raw) as Partial<Record<keyof MembershipRecord, unknown>> | null;
  if (m === null) return deny();
  if (m.userId !== userId || m.tenantId !== tenantId || m.active !== true || !isRole(m.role)) return deny();
  return { ok: true, value: Object.freeze({ userId, tenantId, role: m.role }) };
}

/** `principal` تهی ⇒ UNAUTHENTICATED؛ هر چیزِ دیگر که درست نباشد ⇒ FORBIDDEN با پیامِ یکسان (بی‌اوراکلِ وجودِ مستأجر). */
export function authorize(principal: Principal | null, permission: unknown, target: Readonly<{ tenantId: unknown }>): IdentityResult<Principal> {
  if (principal === null) return { ok: false, error: UNAUTH };
  if (!isPermission(permission)) return deny();
  if (typeof target.tenantId !== "string" || !ID_RE.test(target.tenantId) || target.tenantId !== principal.tenantId) return deny();
  if (!isRole(principal.role) || !ROLE_PERMISSIONS[principal.role].includes(permission)) return deny();
  return { ok: true, value: principal };
}
