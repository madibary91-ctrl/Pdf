/**
 * رابط عمومی identity-web (آداپتورِ Request/Response وب برای هستهٔ HTTPِ هویت؛ ADR-0097، برش ۶ از ۷ی identity).
 * هر چیز دیگرِ این پوشه داخلی است. به `src/app` وصل نیست؛ routeها (برشِ بعد) فقط `createIdentityWeb(...).value.<handler>` را صادر می‌کنند.
 */
export { createIdentityWeb, BODY_LIMITS } from "./web";
export type { BodyRead, CreateWebResult, IdentityWeb, IdentityWebOptions, WebAuthenticated, WebEvent } from "./types";
