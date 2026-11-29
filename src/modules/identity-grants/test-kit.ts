/**
 * ابزار مشترک آزمون‌های identity-grants (از index صادر نمی‌شود): پایگاهِ ساختگیِ اسکریپت‌پذیر (پاسخِ سه پرس‌وجو + ثبتِ فراخوانی)،
 * زمان‌سنجِ مجازی و قناریِ نشت. دنیای ساختگی فقط شکلِ پاسخ را می‌سازد؛ درستیِ SQL را آزمونِ PostgreSQLِ واقعی (tooling) می‌گیرد.
 */
import { COLUMN_PRIVILEGES, CONTRACT_TABLES, RUNTIME_CONTRACT, SCHEMA_PRIVILEGES, TABLE_PRIVILEGES, type ColumnPrivilege, type TableName } from "./contract";
import { COLUMNS_SQL, planStatements, RELATIONS_SQL, ROLE_SQL, SCHEMA_SQL } from "./plan";
import { runIdentityGrants } from "./cli";
import type { GrantsOutcome, GrantsPorts } from "./types";

export const CANARY = "LEAK-CANARY-identity-grants-5d2a";
export const SECRET_URL: string = ["postgres", "://user:", CANARY, "@127.0.0.1:1/db"].join("");

export async function flush(rounds = 12): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise<void>((res) => setImmediate(res));
}

export type ManualTimer = Readonly<{
  after(fn: () => void, ms: number): unknown;
  cancel(handle: unknown): void;
  delays: number[];
  pending(): number;
  advance(ms: number): Promise<void>;
}>;

export function manualTimer(): ManualTimer {
  let now = 0;
  let seq = 0;
  const delays: number[] = [];
  const queue = new Map<number, { at: number; fn: () => void }>();
  return {
    after(fn, ms) {
      delays.push(ms);
      const id = ++seq;
      queue.set(id, { at: now + ms, fn });
      return id;
    },
    cancel(handle) {
      queue.delete(handle as number);
    },
    delays,
    pending: () => queue.size,
    async advance(ms) {
      now += ms;
      for (const [id, t] of [...queue].sort((a, b) => a[1].at - b[1].at)) {
        if (t.at <= now && queue.delete(id)) t.fn();
      }
      await flush();
    },
  };
}

type Rows = readonly Record<string, unknown>[];

export const safeRole = { super: false, createrole: false, createdb: false, bypassrls: false, replication: false };

/** ردیف‌های پرس‌وجوی ۲ برای حقوقِ مؤثرِ شِما. */
export function schemaRows(granted: readonly string[] = [...RUNTIME_CONTRACT.schema], owner = false): Rows {
  return SCHEMA_PRIVILEGES.map((p) => ({ privilege: p, granted: granted.includes(p), owner }));
}

/** ردیف‌های پرس‌وجوی ۳؛ `tables` نقشهٔ جدول → حق‌های مؤثر (پیش‌فرض: قرارداد). `extra` رابطه‌های ناشناخته. */
export function relationRows(
  tables: Readonly<Record<string, readonly string[]>> = Object.fromEntries(CONTRACT_TABLES.map((t) => [t, [...RUNTIME_CONTRACT.tables[t].table]])),
  opts: Readonly<{ owner?: readonly string[]; kinds?: Readonly<Record<string, string>> }> = {},
): Rows {
  const out: Record<string, unknown>[] = [];
  for (const [name, granted] of Object.entries(tables)) {
    for (const p of TABLE_PRIVILEGES) out.push({ relation: name, kind: opts.kinds?.[name] ?? "r", privilege: p, granted: granted.includes(p), owner: opts.owner?.includes(name) ?? false });
  }
  return out;
}

/** فهرستِ ستون‌های نمونه (فقط شکل؛ ستون‌های واقعی را آزمونِ PostgreSQLِ واقعی در tooling می‌سنجد). */
export const CATALOG: Readonly<Record<TableName, readonly string[]>> = {
  identity_migration_ledger: ["name", "checksum", "applied_at_ms"],
  identity_users: ["id", "phone", "created_at_ms"],
  identity_challenges: ["id", "phone_key", "code_mac", "code_length", "created_at_ms", "expires_at_ms", "attempts", "max_attempts", "status", "version"],
  identity_sessions: ["token_hash", "user_id", "created_at_ms", "last_seen_at_ms", "absolute_expires_at_ms", "revoked_at_ms"],
  identity_memberships: ["user_id", "tenant_id", "role", "active"],
};

/**
 * ردیف‌های پرس‌وجوی ۴ با حقوقِ **مؤثر** (همان معنای `has_column_privilege`: حقِ جدولی یا حقِ ستونی).
 * `tableLevel`: جدول → حق‌های جدولی (پیش‌فرض: قرارداد)؛ `colGrants`: جدول → حق → ستون‌های دارای حقِ ستونی (پیش‌فرض: قرارداد)؛
 * `catalog`: ستون‌های هر جدول/رابطه (پیش‌فرض: `CATALOG`).
 */
export function columnRows(
  opts: Readonly<{
    tableLevel?: Readonly<Record<string, readonly string[]>>;
    colGrants?: Readonly<Record<string, Readonly<Partial<Record<ColumnPrivilege, readonly string[]>>>>>;
    catalog?: Readonly<Record<string, readonly string[]>>;
  }> = {},
): Rows {
  const tableLevel = opts.tableLevel ?? Object.fromEntries(CONTRACT_TABLES.map((t) => [t, [...RUNTIME_CONTRACT.tables[t].table]]));
  const colGrants = opts.colGrants ?? Object.fromEntries(CONTRACT_TABLES.map((t) => [t, RUNTIME_CONTRACT.tables[t].columns]));
  const catalog = opts.catalog ?? CATALOG;
  const out: Record<string, unknown>[] = [];
  for (const [relation, columns] of Object.entries(catalog)) {
    for (const column of columns) {
      for (const p of COLUMN_PRIVILEGES) {
        const granted = (tableLevel[relation] ?? []).includes(p) || (colGrants[relation]?.[p] ?? []).includes(column);
        out.push({ relation, column, privilege: p, granted });
      }
    }
  }
  return out;
}

export type World = {
  role: Rows;
  schema: Rows;
  relations: Rows;
  columns: Rows;
  /** ترتیبِ فراخوانیِ پورت‌ها. */
  calls: string[];
  /** دستورهای هر `transact`. */
  transactions: (readonly string[])[];
  /** نتیجهٔ هر خواندن: اگر تابع باشد جایگزینِ پاسخ می‌شود (برای رد/آویزان/بدشکل). */
  queryHook?: (text: string, params: readonly string[], world: World) => unknown;
  transactHook?: (statements: readonly string[], world: World) => unknown;
  opened: number;
  closed: number;
  openHook?: () => unknown;
  closeHook?: () => unknown;
};

export function newWorld(over: Partial<World> = {}): World {
  return { role: [safeRole], schema: schemaRows(), relations: relationRows(), columns: columnRows(), calls: [], transactions: [], opened: 0, closed: 0, ...over };
}

/** هیچ حقی نیست (نه شِما، نه جدولی، نه ستونی). */
export const driftWorld = (): World =>
  newWorld({
    schema: schemaRows([]),
    relations: relationRows(Object.fromEntries(CONTRACT_TABLES.map((t) => [t, []]))),
    columns: columnRows({ tableLevel: {}, colGrants: {} }),
  });

export const exactWorld = (): Pick<World, "role" | "schema" | "relations" | "columns"> => ({ role: [safeRole], schema: schemaRows(), relations: relationRows(), columns: columnRows() });

export function portsFor(world: World, timer: ManualTimer, lines: string[] = []): GrantsPorts {
  return {
    open: () => {
      world.opened++;
      if (world.openHook !== undefined) return world.openHook() as never;
      return { db: { tag: "db" }, close: () => (world.closed++, world.closeHook === undefined ? undefined : world.closeHook()) };
    },
    query: (_db, text, params) => {
      const kind = text === ROLE_SQL ? "role" : text === SCHEMA_SQL ? "schema" : text === RELATIONS_SQL ? "relations" : text === COLUMNS_SQL ? "columns" : "unknown";
      world.calls.push(`query:${kind}`);
      if (world.queryHook !== undefined) {
        const r = world.queryHook(text, params, world);
        if (r !== undefined) return r;
      }
      return { rows: kind === "role" ? world.role : kind === "schema" ? world.schema : kind === "relations" ? world.relations : world.columns };
    },
    transact: (_db, statements) => {
      world.calls.push("transact");
      world.transactions.push(statements);
      return world.transactHook === undefined ? undefined : world.transactHook(statements, world);
    },
    timer,
    write: (l) => lines.push(l),
  };
}

export type Run = GrantsOutcome & { lines: string[]; timer: ManualTimer; world: World };

export async function runWith(argv: unknown, env: unknown, world: World = newWorld(), timer: ManualTimer = manualTimer()): Promise<Run> {
  const lines: string[] = [];
  const out = await runIdentityGrants({ argv, env, ports: portsFor(world, timer, lines) });
  return { ...out, lines, timer, world };
}

export const ENV = { DATABASE_URL: SECRET_URL, IDENTITY_PG_SCHEMA: "idg_unit" };
export const ARGV = (cmd: string, role = "identity_runtime"): string[] => [cmd, `--role=${role}`];
export const expectedStatements = (timeoutMs = 60_000): readonly string[] => planStatements("idg_unit", "identity_runtime", timeoutMs);
