/**
 * رابط عمومی identity (هویت: ورود با پیامکِ یک‌بارمصرف، نشست، نقش/مستأجر؛ ADR-0092، برش ۰۰۹۱).
 * هر چیز دیگر داخلی است. `memory-store` و `system` عمداً از این‌جا صادر نمی‌شوند؛ ریشهٔ I/O آن‌ها را مستقیم (و آگاهانه) می‌گیرد.
 */
export { createIdentityService, identityError } from "./service";
export type { Authenticated, IdentityService, IdentityServiceOptions, LoginResult, OtpRequested } from "./service";
export { resolveIdentityConfig, IDENTITY_LIMITS, SECRET_LIMITS } from "./config";
export { normalizePhone, maskPhone } from "./phone";
export { authorize, buildPrincipal, ROLES, PERMISSIONS, ROLE_PERMISSIONS } from "./authz";
export type { Permission, Principal, Role } from "./authz";
export { evaluateIssueRate } from "./otp";
export { evaluateSession } from "./session";
export type {
  ChallengeRecord,
  Clock,
  CryptoPort,
  IdentityConfig,
  IdentityError,
  IdentityErrorCode,
  IdentityEvent,
  IdentityResult,
  IdentityStore,
  MembershipRecord,
  SessionRecord,
  SmsSender,
  UserRecord,
} from "./types";
