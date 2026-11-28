/**
 * فرایندِ فرزندِ آزمونِ `tool-policy-dedicated-pool-clients.pg.test.ts` (ADR-0085) — خودش آزمون نیست (پسوندِ `.test.ts` ندارد).
 * استخرِ اختصاصیِ میزبانِ سیاست را با **کدِ تولیدی** (`selectPolicyDatabaseOpener` از `POLICY_DATABASE_URL`) می‌سازد؛
 * `CHILD_MODE=guarded`: درایورِ واقعی؛ `CHILD_MODE=unguarded` (کنترلِ منفی): همان درایور بدونِ `watchClients` (رفتارِ پیش از ADR-0085).
 * جریان: یک کلاینت اجاره می‌کند، `BEGIN` می‌زند ⇒ `PID:<pid>` و `READY` چاپ می‌کند ⇒ ۱٫۵ ثانیه صبر (آزمون در این فاصله همان backend را می‌کُشد)
 * ⇒ دستورِ بعدیِ اجاره‌دار باید **شکست بخورد** (`LEASE_FAILED`) ⇒ `release(err)` ⇒ پرسشِ تازه روی استخر موفق (`RECOVERED`).
 * اگر رویدادِ `error`ِ کلاینت شنونده نداشته باشد فرایند با کدِ غیرصفر می‌میرد و `RECOVERED` هرگز چاپ نمی‌شود.
 */
import type { Pool } from "pg";
import { nodePostgresDriver, selectPolicyDatabaseOpener, type PolicyPoolDriver } from "../src/instrumentation-policy-db";

const mode = process.env["CHILD_MODE"];
const url = process.env["DATABASE_URL"];
if (url === undefined || (mode !== "guarded" && mode !== "unguarded")) {
  console.error("CHILD_BAD_ENV");
  process.exit(2);
}

const driver = async (): Promise<PolicyPoolDriver> => {
  const real = await nodePostgresDriver();
  return mode === "guarded" ? real : { createPool: real.createPool, wrap: real.wrap };
};
const open = selectPolicyDatabaseOpener({
  env: { POLICY_DATABASE_URL: url },
  shared: () => Promise.reject(new Error("SHARED_MUST_NOT_OPEN")),
  log: (e) => console.error(JSON.stringify({ scope: "tool-policy", ...e })),
  driver,
});

const opened = await open();
const pool = (opened.db as { $client: Pool }).$client;
const client = await pool.connect();
await client.query("BEGIN");
const pid = (await client.query("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
console.log(`PID:${String(pid)}`);
console.log("READY");
await new Promise((r) => setTimeout(r, 1500));
let failure: unknown = null;
try {
  await client.query("SELECT 2");
} catch (e) {
  failure = e;
}
console.log(failure instanceof Error ? "LEASE_FAILED" : "LEASE_NOT_FAILED");
client.release((failure as Error | null) ?? undefined);
const r = await pool.query("SELECT 1 AS ok");
console.log(r.rows[0]?.ok === 1 ? "RECOVERED" : "WRONG");
await opened.close();
