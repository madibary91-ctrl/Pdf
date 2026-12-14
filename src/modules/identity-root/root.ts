/**
 * ریشهٔ ترکیبِ هویت (ADR-0111): env ← ذخیره ← سرویس ← هستهٔ HTTP ← آداپتورِ وب را **تنبل، یک‌بار و شکست‌بسته** می‌سازد.
 * هیچ I/O و هیچ import ای از ماژولِ دیگر نیست؛ همه‌چیز (env، ذخیره، رمزنگاری، ساعت، پیامک، سازنده‌ها) تزریقی است.
 * هرگز نمی‌پرتابد؛ متنِ استثنا را هرگز نمی‌خواند؛ مقدارِ env/رازها را هرگز نگه نمی‌دارد (فقط نتیجهٔ سازنده‌ها).
 */
import type { CreateRootResult, EnvPort, IdentityRoot, Port, RootAuthenticated, RootEvent, RootFailure, RootOptions, RootResult, RootStage, RootState, RootTimers, WebPort, ClockPort, DownstreamSource } from "./types";
import { unavailableResponse } from "./unavailable";

export const ROOT_LIMITS = Object.freeze({
  failureTtlMs: Object.freeze({ min: 1000, max: 300_000, default: 5000 }),
  buildTimeoutMs: Object.freeze({ min: 100, max: 120_000, default: 15_000 }),
  maxIssues: 20,
  maxIssueLength: 200,
});

const KEYS: ReadonlySet<string> = new Set(["readEnv", "resolveEnv", "openStore", "sms", "crypto", "clock", "factories", "onEvent", "onDownstreamEvent", "failureTtlMs", "buildTimeoutMs", "timers"]);
const FACTORY_KEYS: readonly string[] = ["identity", "http", "web"];
const WEB_FNS: readonly string[] = ["requestOtp", "verifyOtp", "session", "logout", "logoutEverywhere", "authenticate"];
const STAGE_ISSUE: Readonly<Record<Exclude<RootStage, "env">, string>> = Object.freeze({
  store: "ذخیرهٔ هویت باز نشد.",
  identity: "سرویس هویت ساخته نشد.",
  http: "هستهٔ HTTP هویت ساخته نشد.",
  web: "آداپتور وب هویت ساخته نشد.",
  timeout: "ساخت از مهلت گذشت.",
  unexpected: "خطای پیش‌بینی‌نشده در ساخت.",
});
const ENV_FALLBACK = "پیکربندی ورود معتبر نیست.";
/** فقط «NAME: جملهٔ ثابت»؛ هر چیزِ دیگر (چندخطی، بلند، بی‌نام) دور ریخته می‌شود تا رازِ احتمالی از یک حل‌کنندهٔ بد به لاگ نرسد. */
const ISSUE_RE = /^[A-Za-z][A-Za-z0-9_]{0,63}: [^\r\n]{1,160}$/;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const hasFns = (v: unknown, names: readonly string[]): boolean => isRecord(v) && names.every((n) => typeof v[n] === "function");
const inRange = (v: unknown, lim: Readonly<{ min: number; max: number }>): v is number => typeof v === "number" && Number.isInteger(v) && v >= lim.min && v <= lim.max;

class StageError {
  constructor(readonly stage: RootStage, readonly issues: readonly string[] = []) {}
}

function sanitizeIssues(raw: unknown): readonly string[] {
  const out: string[] = [];
  if (Array.isArray(raw)) {
    for (const i of raw) {
      if (typeof i === "string" && i.length <= ROOT_LIMITS.maxIssueLength && ISSUE_RE.test(i) && !out.includes(i)) out.push(i);
      if (out.length >= ROOT_LIMITS.maxIssues) break;
    }
  }
  return Object.freeze(out.length > 0 ? out : [ENV_FALLBACK]);
}

function defaultTimers(): RootTimers {
  return {
    set: (fn, ms) => {
      const h = setTimeout(fn, ms) as unknown as { unref?: () => void };
      if (typeof h.unref === "function") h.unref();
      return h;
    },
    clear: (h) => clearTimeout(h as Parameters<typeof clearTimeout>[0]),
  };
}

type State<W extends WebPort, C> =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "building"; id: number; promise: Promise<RootResult<W, C>> }>
  | Readonly<{ kind: "ready"; result: RootResult<W, C> }>
  | Readonly<{ kind: "failed"; stage: RootStage; issues: readonly string[]; at: number }>;

export function createIdentityRoot<St, Sm, Cr, Cl extends ClockPort, I, H, C, Id, Co, W extends WebPort>(
  options: RootOptions<St, Sm, Cr, Cl, I, H, C, Id, Co, W>,
): CreateRootResult<W, C> {
  const o = options as unknown as Record<string, unknown> | null;
  const issues: string[] = [];
  if (!isRecord(o)) return { ok: false, issues: Object.freeze(["گزینه‌ها باید شیء باشند."]) };
  for (const k of Object.keys(o)) if (!KEYS.has(k)) issues.push(`کلید ناشناخته: ${JSON.stringify(k.slice(0, 40))}.`);
  for (const k of ["readEnv", "resolveEnv", "openStore"]) if (typeof o[k] !== "function") issues.push(`${k} باید تابع باشد.`);
  if (!hasFns(o["sms"], ["sendOtp"])) issues.push("sms باید sendOtp داشته باشد (برای نبودِ آداپتور، createUnavailableSms).");
  if (!isRecord(o["crypto"])) issues.push("crypto باید شیء باشد.");
  if (!hasFns(o["clock"], ["now"])) issues.push("clock باید now داشته باشد.");
  if (!isRecord(o["factories"]) || !hasFns(o["factories"], FACTORY_KEYS)) issues.push("factories باید identity/http/web را (تابع) داشته باشد.");
  else for (const k of Object.keys(o["factories"])) if (!FACTORY_KEYS.includes(k)) issues.push("factories: کلیدِ ناشناخته.");
  for (const k of ["onEvent", "onDownstreamEvent"]) if (o[k] !== undefined && typeof o[k] !== "function") issues.push(`${k} باید تابع باشد.`);
  if (o["failureTtlMs"] !== undefined && !inRange(o["failureTtlMs"], ROOT_LIMITS.failureTtlMs)) issues.push(`failureTtlMs باید عددِ صحیحِ ${ROOT_LIMITS.failureTtlMs.min}..${ROOT_LIMITS.failureTtlMs.max} باشد.`);
  if (o["buildTimeoutMs"] !== undefined && !inRange(o["buildTimeoutMs"], ROOT_LIMITS.buildTimeoutMs)) issues.push(`buildTimeoutMs باید عددِ صحیحِ ${ROOT_LIMITS.buildTimeoutMs.min}..${ROOT_LIMITS.buildTimeoutMs.max} باشد.`);
  if (o["timers"] !== undefined && !hasFns(o["timers"], ["set", "clear"])) issues.push("timers باید set و clear داشته باشد.");
  if (issues.length > 0) return { ok: false, issues: Object.freeze(issues.slice(0, ROOT_LIMITS.maxIssues)) };

  const failureTtlMs = (o["failureTtlMs"] as number | undefined) ?? ROOT_LIMITS.failureTtlMs.default;
  const buildTimeoutMs = (o["buildTimeoutMs"] as number | undefined) ?? ROOT_LIMITS.buildTimeoutMs.default;
  const timers = (o["timers"] as RootTimers | undefined) ?? defaultTimers();
  const { readEnv, openStore, sms, crypto, clock, factories } = options;
  const resolveEnv = options.resolveEnv as (env: unknown) => EnvPort<I, H, C>;

  const emit = (e: RootEvent): void => {
    try { options.onEvent?.(e); } catch { /* شنونده تصمیم را نمی‌شکند */ }
  };
  const downstream = (source: DownstreamSource) => (event: unknown): void => {
    try { options.onDownstreamEvent?.(source, event); } catch { /* همان */ }
  };
  const now = (): number => {
    try {
      const t = clock.now();
      return typeof t === "number" && Number.isFinite(t) ? t : Number.NaN;
    } catch {
      return Number.NaN;
    }
  };

  let state: State<W, C> = { kind: "idle" };
  let buildSeq = 0;

  function fail(stage: RootStage, why: readonly string[], retryAfterSec: number): RootFailure {
    return Object.freeze({ ok: false as const, stage, issues: Object.freeze([...why]), retryAfterSec });
  }
  const failed = (stage: RootStage, why: readonly string[]): State<W, C> => ({ kind: "failed", stage, issues: why, at: now() });
  const retrySec = (): number => Math.max(1, Math.ceil(failureTtlMs / 1000));

  async function runBuild(isStale: () => boolean): Promise<RootResult<W, C>> {
    let env: unknown;
    try { env = readEnv(); } catch { throw new StageError("env", [ENV_FALLBACK]); }
    let cfg: EnvPort<I, H, C>;
    try { cfg = resolveEnv(env); } catch { throw new StageError("env", [ENV_FALLBACK]); }
    env = undefined;
    if (!isRecord(cfg) || typeof cfg["ok"] !== "boolean") throw new StageError("env", [ENV_FALLBACK]);
    if (!cfg.ok) throw new StageError("env", sanitizeIssues(cfg.issues));
    const value = cfg.value;
    if (!isRecord(value) || !("identity" in value) || !("http" in value) || !("clientIp" in value)) throw new StageError("env", [ENV_FALLBACK]);

    let store: St;
    try { store = await openStore(); } catch { throw new StageError("store", [STAGE_ISSUE.store]); }
    if (store === null || store === undefined) throw new StageError("store", [STAGE_ISSUE.store]);
    if (isStale()) throw new StageError("timeout", [STAGE_ISSUE.timeout]); // مهلت گذشته؛ سرویسِ بی‌مصرف ساخته نمی‌شود

    const step = <T>(stage: Exclude<RootStage, "env" | "timeout" | "unexpected" | "store">, make: () => Port<T>): T => {
      let r: Port<T>;
      try { r = make(); } catch { throw new StageError(stage, [STAGE_ISSUE[stage]]); }
      if (!isRecord(r) || r["ok"] !== true || r["value"] === null || r["value"] === undefined) throw new StageError(stage, [STAGE_ISSUE[stage]]);
      return r["value"] as T;
    };
    const identity = step("identity", () => factories.identity({ config: value.identity, store, sms, crypto, clock, onEvent: downstream("identity") }));
    const http = step("http", () => factories.http({ config: value.http, identity, crypto, clock, onEvent: downstream("http") }));
    const web = step("web", () => factories.web({ http, onEvent: downstream("web") }));
    if (!hasFns(web, WEB_FNS)) throw new StageError("web", [STAGE_ISSUE.web]);
    return Object.freeze({ ok: true as const, value: Object.freeze({ web, clientIp: value.clientIp }) });
  }

  function startBuild(): Promise<RootResult<W, C>> {
    const id = ++buildSeq;
    let handle: unknown;
    const timeout = new Promise<never>((_, reject) => {
      handle = timers.set(() => { reject(new StageError("timeout", [STAGE_ISSUE.timeout])); }, buildTimeoutMs);
    });
    const attempt = runBuild(() => !(state.kind === "building" && state.id === id));
    attempt.catch(() => undefined); // ساختِ دیرکرده‌ای که پس از مهلت می‌شکند، رد‌نشدهٔ بی‌شنونده نمی‌شود
    const promise: Promise<RootResult<W, C>> = Promise.race([attempt, timeout]).then(
      (result) => {
        if (state.kind === "building" && state.id === id) {
          state = { kind: "ready", result };
          emit({ type: "root.built" });
        }
        return result;
      },
      (e: unknown) => {
        const stage: RootStage = e instanceof StageError ? e.stage : "unexpected";
        const why = e instanceof StageError && e.issues.length > 0 ? e.issues : [STAGE_ISSUE.unexpected];
        if (state.kind === "building" && state.id === id) {
          state = failed(stage, why);
          emit({ type: "root.failed", stage });
        }
        return fail(stage, why, retrySec());
      },
    ).finally(() => {
      try { timers.clear(handle); } catch { /* بی‌اثر */ }
    });
    state = { kind: "building", id, promise };
    return promise;
  }

  async function get(): Promise<RootResult<W, C>> {
    const s = state;
    if (s.kind === "ready") return s.result;
    if (s.kind === "building") return s.promise;
    if (s.kind === "failed") {
      const elapsed = now() - s.at;
      if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed < failureTtlMs) return fail(s.stage, s.issues, Math.max(1, Math.ceil((failureTtlMs - elapsed) / 1000)));
      emit({ type: "root.retry" });
    }
    return startBuild();
  }

  async function withWeb(request: Request, pick: (w: W) => (r: Request) => Promise<Response>): Promise<Response> {
    let r: RootResult<W, C>;
    try { r = await get(); } catch { return unavailableResponse(5); }
    if (!r.ok) return unavailableResponse(r.retryAfterSec);
    try { return await pick(r.value.web)(request); } catch { return unavailableResponse(5); }
  }

  const root: IdentityRoot<W, C> = Object.freeze({
    get,
    status: (): RootState => {
      const s = state;
      if (s.kind === "failed") return Object.freeze({ state: "failed" as const, stage: s.stage });
      return Object.freeze({ state: s.kind });
    },
    handlers: Object.freeze({
      requestOtp: (request: Request) => withWeb(request, (w) => w.requestOtp),
      verifyOtp: (request: Request) => withWeb(request, (w) => w.verifyOtp),
      session: (request: Request) => withWeb(request, (w) => w.session),
      logout: (request: Request) => withWeb(request, (w) => w.logout),
      logoutEverywhere: (request: Request) => withWeb(request, (w) => w.logoutEverywhere),
    }),
    authenticate: async (request: Request): Promise<RootAuthenticated> => {
      let r: RootResult<W, C>;
      try { r = await get(); } catch { return { ok: false, response: unavailableResponse(5) }; }
      if (!r.ok) return { ok: false, response: unavailableResponse(r.retryAfterSec) };
      try { return await r.value.web.authenticate(request); } catch { return { ok: false, response: unavailableResponse(5) }; }
    },
  });
  return { ok: true, value: root };
}
