/**
 * رابط عمومی identity-root (ADR-0111): ریشهٔ ترکیبِ تنبل و شکست‌بستهٔ هویت (برش ۲ از ۴ی اتصالِ `auth/*`).
 * بی‌import از ماژولِ دیگر؛ همه‌چیز تزریقی است. به `src/app` وصل نیست (برشِ ۳: routeها).
 */
export { createIdentityRoot, ROOT_LIMITS } from "./root";
export { createUnavailableSms, unavailableResponse, UNAVAILABLE_BODY } from "./unavailable";
export type {
  ClockPort,
  CreateRootResult,
  DownstreamSource,
  EnvPort,
  IdentityRoot,
  Port,
  RootAuthenticated,
  RootEvent,
  RootFailure,
  RootOptions,
  RootReady,
  RootResult,
  RootStage,
  RootState,
  RootTimers,
  WebPort,
} from "./types";
