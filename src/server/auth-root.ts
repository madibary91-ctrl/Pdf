/**
 * ریشهٔ ترکیبِ هویت (ADR-0112، برشِ ۳ از ۴ی اتصالِ `auth/*`): تنها فایلی در `src/` که ماژول‌های هویت را کنار هم می‌گذارد.
 * **بی‌حالتِ سراسری و بی‌`process`/`@/db`**: env و پایگاه تزریق می‌شوند تا با ذخیرهٔ حافظه و PostgreSQL واقعی آزمون‌پذیر باشد؛
 * اتصالِ واقعی (`process.env`، `@/db`، `globalThis`) فقط در `auth.ts` است.
 *
 * قواعد: ذخیره فقط پس از env سالم باز می‌شود؛ ذخیرهٔ مهاجرت‌نشده/ناسالم (`status().ready !== true`) ⇒ شکستِ مرحلهٔ `store`
 * (۵۰۳ ثابت)، نه کارِ نیمه‌بسته؛ پیامک تا آداپتورِ واقعی «ناموجود» است (هرگز نمی‌فرستد)؛ لاگ فقط نوع/مرحله است.
 */
import { createIdentityService } from "@/modules/identity";
import { createNodeCrypto, systemClock } from "@/modules/identity/system";
import { resolveAuthEnv } from "@/modules/identity-env";
import { createIdentityHttp } from "@/modules/identity-http";
import { createIdentityRoot, createUnavailableSms, unavailableResponse } from "@/modules/identity-root";
import { createPgIdentityStore } from "@/modules/identity-store-pg";
import type { IdentityPgDatabase } from "@/modules/identity-store-pg";
import { createIdentityWeb } from "@/modules/identity-web";

/** نامِ متغیرِ شِمای PostgreSQLِ هویت؛ همان که CLIهای `identity:migrate`/`identity:grants` می‌خوانند. نبود = شِمای پیش‌فرضِ ماژول. */
/** ۵۰۳ ثابتِ ریشه (بی‌کوکی/بی‌جزئیات)؛ از این‌جا بازصادر می‌شود تا فقط همین فایل نامِ ماژول‌های هویت را ببرد. */
export { unavailableResponse };
export type AuthDatabase = IdentityPgDatabase;

export const IDENTITY_SCHEMA_ENV = "IDENTITY_PG_SCHEMA";

type SmsPort = Readonly<{ sendOtp: (input: Readonly<{ phone: string; code: string; ttlSeconds: number }>) => Promise<Readonly<{ ok: boolean }>> }>;

export type AuthLogEvent = Readonly<{ scope: "auth"; type: string; stage?: string; source?: string; code?: string }>;

export type AuthRootDeps = Readonly<{
  /** `process.env` (یا نمونهٔ آزمون). هر بارِ تلاشِ ساخت یک‌بار خوانده می‌شود. */
  readEnv: () => unknown;
  /** پایگاهِ هویت؛ فقط پس از env سالم صدا زده می‌شود. پرتاب ⇒ شکستِ مرحلهٔ `store`. */
  openDatabase: () => Promise<IdentityPgDatabase>;
  /** پیش‌فرض: `createUnavailableSms()` (شکست‌بسته). */
  sms?: SmsPort;
  /** لاگِ بی‌نشت؛ فقط `{scope,type,stage?,source?,code?}`. پیش‌فرض: بی‌صدا. */
  log?: (event: AuthLogEvent) => void;
  failureTtlMs?: number;
  buildTimeoutMs?: number;
}>;

function schemaFrom(env: unknown): string | undefined {
  if (typeof env !== "object" || env === null) return undefined;
  const v = (env as Record<string, unknown>)[IDENTITY_SCHEMA_ENV];
  return typeof v === "string" && v !== "" ? v : undefined;
}

/** مقدارِ `code` فقط از الگوی بسته می‌آید؛ هرگز متنِ استثنا. */
const SAFE_CODE = /^[A-Z_]{1,40}$/;
const SAFE_TYPE = /^[a-z][a-z0-9_.-]{0,60}$/i;

export function createAuthRoot(deps: AuthRootDeps) {
  const log = deps.log ?? ((): void => undefined);
  return createIdentityRoot({
    readEnv: deps.readEnv,
    resolveEnv: resolveAuthEnv,
    openStore: async () => {
      const db = await deps.openDatabase();
      const schema = schemaFrom(deps.readEnv());
      const made = createPgIdentityStore(db, schema === undefined ? {} : { schema });
      if (!made.ok) throw new Error("identity store rejected its options");
      const status = await made.value.status();
      if (!status.ok || !status.value.ready) throw new Error("identity store is not ready");
      return made.value;
    },
    sms: deps.sms ?? createUnavailableSms(),
    crypto: createNodeCrypto(),
    clock: systemClock,
    factories: { identity: createIdentityService, http: createIdentityHttp, web: createIdentityWeb },
    onEvent: (e) => {
      if (e.type === "root.failed") log({ scope: "auth", type: e.type, stage: e.stage });
      else log({ scope: "auth", type: e.type });
    },
    onDownstreamEvent: (source, event) => {
      if (typeof event !== "object" || event === null) return;
      const rec = event as Record<string, unknown>;
      const t = rec["type"];
      if (typeof t !== "string" || !SAFE_TYPE.test(t)) return;
      const c = rec["code"];
      log({ scope: "auth", type: t, source, ...(typeof c === "string" && SAFE_CODE.test(c) ? { code: c } : {}) });
    },
    ...(deps.failureTtlMs === undefined ? {} : { failureTtlMs: deps.failureTtlMs }),
    ...(deps.buildTimeoutMs === undefined ? {} : { buildTimeoutMs: deps.buildTimeoutMs }),
  });
}

export type CreatedAuthRoot = ReturnType<typeof createAuthRoot>;
export type AuthRoot = Extract<CreatedAuthRoot, { ok: true }>["value"];
