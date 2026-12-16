/**
 * اتصالِ واقعیِ هویت به فرایند (ADR-0112): `process.env`، پایگاهِ مشترکِ `@/db`، لاگِ ساختاریافته و تک‌نمونگیِ `globalThis`.
 * routeهای `src/app/api/auth/*` فقط از همین‌جا می‌خوانند.
 *
 * - **تنبل:** با import چیزی ساخته نمی‌شود، `@/db` import نمی‌شود و `DATABASE_URL` خوانده نمی‌شود؛ env/پایگاهِ خراب برنامه را
 *   نمی‌اندازد و فقط دستگیره‌های ورود را ۵۰۳ می‌کند (`/api/health` مستقل است).
 * - **تک‌نمونه با `globalThis` در همهٔ محیط‌ها:** Next ممکن است یک ماژول را در بستهٔ هر route جدا بسازد (و HMR دوباره)؛
 *   بدونِ آن هر route ریشه و استخرِ جدا می‌سازد.
 * - **پیامک:** تا آداپتورِ واقعی (برشِ ۴) نیست، ورود ناموجود است (۵۰۳ در `otp`)؛ هیچ کدی فرستاده نمی‌شود.
 */
import { createAuthRoot, unavailableResponse, type AuthDatabase, type AuthLogEvent, type AuthRoot } from "./auth-root";

export const AUTH_ROOT_GLOBAL_KEY = "__legalAuthRootV1";

type Holder = typeof globalThis & { [AUTH_ROOT_GLOBAL_KEY]?: AuthRoot | "invalid" };

function logEvent(event: AuthLogEvent): void {
  // فقط فیلدهای بستهٔ بی‌نشت؛ هرگز متنِ استثنا/مقدارِ env.
  console.error(JSON.stringify(event));
}

async function openDatabase(): Promise<AuthDatabase> {
  const mod = await import("@/db");
  return mod.db as unknown as AuthDatabase;
}

function root(): AuthRoot | null {
  const g = globalThis as Holder;
  const existing = g[AUTH_ROOT_GLOBAL_KEY];
  if (existing === "invalid") return null;
  if (existing !== undefined) return existing;
  const made = createAuthRoot({ readEnv: () => process.env, openDatabase, log: logEvent });
  if (!made.ok) {
    // ساختِ ریشه فقط با گزینهٔ نامعتبرِ برنامه‌نویس می‌شکند (نه env)؛ بی‌متن لاگ و برای همیشه ۵۰۳.
    logEvent({ scope: "auth", type: "root.invalid" });
    g[AUTH_ROOT_GLOBAL_KEY] = "invalid";
    return null;
  }
  g[AUTH_ROOT_GLOBAL_KEY] = made.value;
  return made.value;
}

type RouteHandler = (request: Request) => Promise<Response>;

function handler(pick: (r: AuthRoot) => RouteHandler): RouteHandler {
  return async (request) => {
    try {
      const r = root();
      return r === null ? unavailableResponse(30) : await pick(r)(request);
    } catch {
      // دستگیره‌های ریشه نمی‌پرتابند؛ این فقط دفاعِ لایهٔ آخر است (متنِ استثنا هرگز بیرون نمی‌رود).
      return unavailableResponse(5);
    }
  };
}

export const requestOtp = handler((r) => r.handlers.requestOtp);
export const verifyOtp = handler((r) => r.handlers.verifyOtp);
export const session = handler((r) => r.handlers.session);
export const logout = handler((r) => r.handlers.logout);
export const logoutEverywhere = handler((r) => r.handlers.logoutEverywhere);

/** برای routeهای دیگرِ API؛ هرگز نمی‌پرتابد. ناکامی ⇒ `{ok:false,response:۵۰۳}`. */
export async function authenticate(request: Request): ReturnType<AuthRoot["authenticate"]> {
  try {
    const r = root();
    return r === null ? { ok: false, response: unavailableResponse(30) } : await r.authenticate(request);
  } catch {
    return { ok: false, response: unavailableResponse(5) };
  }
}
