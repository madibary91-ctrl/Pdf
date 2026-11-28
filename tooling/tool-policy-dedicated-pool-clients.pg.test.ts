/**
 * شنوندهٔ کلاینتِ اجاره‌شدهٔ استخرِ اختصاصیِ میزبانِ سیاست روی PostgreSQL واقعی (ADR-0085؛ «گام بعدِ» ۰۰۸۳ بند ۱).
 * استخر را همان `selectPolicyDatabaseOpener` + `nodePostgresDriver` (کدِ تولیدی) از `POLICY_DATABASE_URL` می‌سازد.
 * ثابت می‌شود:
 *  - اتصالِ **اجاره‌شده وسطِ تراکنش** کشته شود ⇒ فرایند نمی‌افتد؛ رویدادِ `pool.error` با `57P01`؛ دستورِ بعدیِ اجاره‌دار **شکست می‌خورد**
 *    (خطا بلعیده نمی‌شود)؛ `release(err)` استخر را سالم می‌گذارد و پرسشِ بعدی موفق است.
 *  - اتصالِ بی‌کارِ کشته‌شده با وجودِ شنوندهٔ کلاینت **دقیقاً یک** رویدادِ `pool.error` می‌دهد (حذفِ تکرارِ دو مسیر) — رفتارِ ADR-0083 بی‌تغییر.
 *  - رمز در هیچ رویدادی نیست؛ خاموشیِ تمیز همهٔ اتصال‌ها را می‌بندد.
 *  - **فرایندِ واقعی (کنترلِ منفی + مثبت):** فرزندِ بدونِ `watchClients` (رفتارِ پیش از ۰۰۸۵) با `57P01` روی کلاینتِ اجاره‌شده **می‌میرد**؛
 *    فرزندِ با درایورِ واقعی زنده می‌ماند، `LEASE_FAILED` و `RECOVERED` می‌دهد.
 * کشتن فقط با `pid`ِ دقیقِ کلاینتِ همین آزمون است (نه `application_name`ِ مشترک) تا آزمون‌های هم‌زمانِ دیگر آسیب نبینند.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { config } from "dotenv";
import { Pool } from "pg";
import { afterEach, describe, expect, it } from "vitest";
import { POLICY_APPLICATION_NAME, selectPolicyDatabaseOpener, type PolicyPoolEvent } from "../src/instrumentation-policy-db";

config({ quiet: true });
const DB_URL: string | undefined = process.env["KB_TEST_DATABASE_URL"] ?? process.env["DATABASE_URL"];
const dbDescribe = typeof DB_URL === "string" && DB_URL !== "" ? describe : describe.skip;
const ROOT = path.resolve(__dirname, "..");
const hex = (): string => randomBytes(5).toString("hex");
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, label: string, ms = 8_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timeout: ${label}`);
    await sleep(10);
  }
}

type Child = Readonly<{ stdout: () => string; stderr: () => string; pid: () => number; ready: Promise<void>; exited: Promise<number | null> }>;
function runChild(mode: "guarded" | "unguarded"): Child {
  const child = spawn(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", "./tooling/cli/register.mjs", "tooling/tool-policy-dedicated-pool.child.ts"], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: DB_URL, CHILD_MODE: mode },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  let err = "";
  child.stdout.on("data", (d: Buffer) => void (out += d.toString("utf8")));
  child.stderr.on("data", (d: Buffer) => void (err += d.toString("utf8")));
  const ready = (async () => {
    const end = Date.now() + 30_000;
    while (!out.includes("READY")) {
      if (Date.now() > end || child.exitCode !== null) throw new Error(`child not ready: ${err}`);
      await sleep(20);
    }
  })();
  const exited = new Promise<number | null>((resolve) => child.on("close", (code) => resolve(code)));
  const pid = (): number => Number(/PID:(\d+)/.exec(out)?.[1] ?? "0");
  return { stdout: () => out, stderr: () => err, pid, ready, exited };
}

dbDescribe("tool-policy · استخرِ اختصاصی · کلاینتِ اجاره‌شده (PostgreSQL)", () => {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (cleanups.length > 0) await (cleanups.pop() as () => Promise<void>)();
  });

  async function rig() {
    const events: PolicyPoolEvent[] = [];
    const admin = new Pool({ connectionString: DB_URL, max: 2, application_name: `admin_${hex()}` });
    const open = selectPolicyDatabaseOpener({
      env: { POLICY_DATABASE_URL: DB_URL },
      shared: () => Promise.reject(new Error("SHARED_MUST_NOT_OPEN")),
      log: (e) => void events.push(e),
    });
    const opened = await open();
    const pool = (opened.db as { $client: Pool }).$client;
    cleanups.push(async () => {
      await opened.close().catch(() => undefined);
      await admin.end();
    });
    const kill = async (pid: number): Promise<number> => (await admin.query("SELECT pg_terminate_backend($1)", [pid])).rowCount ?? 0;
    const errorEvents = () => events.filter((e) => e.type === "pool.error");
    return { opened, pool, admin, events, kill, errorEvents };
  }

  it("اتصالِ اجاره‌شده وسطِ تراکنش کشته شود: فرایند نمی‌افتد، pool.error با 57P01، دستورِ بعدی شکست می‌خورد، release(err) استخر را سالم می‌گذارد", async () => {
    const r = await rig();
    const client = await r.pool.connect();
    await client.query("BEGIN");
    const pid = Number((await client.query("SELECT pg_backend_pid() AS pid")).rows[0]?.pid);
    expect(await r.kill(pid)).toBe(1);
    await until(() => r.errorEvents().length > 0, "client error event");
    expect(r.errorEvents()[0]).toEqual({ type: "pool.error", code: "57P01" });
    let failure: unknown = null;
    try {
      await client.query("SELECT 2");
    } catch (e) {
      failure = e;
    }
    expect(failure, "اجاره‌دار باید شکست را ببیند").toBeInstanceOf(Error);
    client.release(failure as Error);
    await sleep(50);
    // `pg` پس از خطای سرور یک خطای دومِ بی‌کد هم روی همان کلاینت می‌فرستد ⇒ حداکثر دو رویداد، دومی UNKNOWN (همان رفتارِ ADR-0084 بند ۴).
    expect(r.errorEvents().length).toBeLessThanOrEqual(2);
    expect(r.errorEvents().slice(1)).toEqual(r.errorEvents().slice(1).map(() => ({ type: "pool.error", code: "UNKNOWN" })));
    expect((await r.pool.query("SELECT 3 AS n")).rows[0]).toEqual({ n: 3 });
    expect(r.pool.totalCount).toBe(1);
  });

  it("اتصالِ بی‌کارِ کشته‌شده: با وجودِ دو شنونده دقیقاً یک رویدادِ pool.error (حذفِ تکرار)؛ پرسشِ بعدی موفق", async () => {
    const r = await rig();
    const pid = Number((await r.pool.query("SELECT pg_backend_pid() AS pid")).rows[0]?.pid);
    expect(r.pool.idleCount).toBe(1);
    expect(await r.kill(pid)).toBe(1);
    await until(() => r.errorEvents().length > 0, "idle error event");
    await sleep(150);
    expect(r.errorEvents()).toEqual([{ type: "pool.error", code: "57P01" }]);
    expect((await r.pool.query("SELECT 7 AS n")).rows[0]).toEqual({ n: 7 });
  });

  it("اتصال‌های استخرِ اختصاصی با application_name ثابت دیده می‌شوند و رمزِ رشتهٔ اتصال در رویدادها نیست؛ close همه را می‌بندد", async () => {
    const r = await rig();
    const [a, b] = await Promise.all([r.pool.connect(), r.pool.connect()]);
    const names = (await r.admin.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid = ANY($1::int[]) AND application_name = $2", [[Number((await a.query("SELECT pg_backend_pid() AS p")).rows[0]?.p), Number((await b.query("SELECT pg_backend_pid() AS p")).rows[0]?.p)], POLICY_APPLICATION_NAME])).rows[0]?.n;
    expect(names).toBe(2);
    const pid = Number((await a.query("SELECT pg_backend_pid() AS p")).rows[0]?.p);
    await r.kill(pid);
    await until(() => r.errorEvents().length > 0, "event");
    a.release(new Error("dead"));
    b.release();
    const pw = new URL(DB_URL as string).password;
    if (pw.length >= 4) expect(JSON.stringify(r.events)).not.toContain(pw);
    await r.opened.close();
    expect(r.events.at(-1)).toEqual({ type: "pool.closed" });
  });

  it("فرایندِ واقعی · کنترلِ منفی: فرزندِ بدونِ watchClients (پیش از ۰۰۸۵) با 57P01 روی کلاینتِ اجاره‌شده می‌میرد", async () => {
    const r = await rig();
    const child = runChild("unguarded");
    await child.ready;
    expect(await r.kill(child.pid())).toBe(1);
    const code = await child.exited;
    expect(code).not.toBe(0);
    expect(child.stdout()).not.toContain("RECOVERED");
    expect(child.stderr()).toContain("57P01");
  });

  it("فرایندِ واقعی · مثبت: فرزندِ با درایورِ واقعی زنده می‌ماند، اجاره‌دار شکست را می‌بیند و استخر RECOVERED می‌شود", async () => {
    const r = await rig();
    const child = runChild("guarded");
    await child.ready;
    expect(await r.kill(child.pid())).toBe(1);
    const code = await child.exited;
    expect(code, child.stderr()).toBe(0);
    expect(child.stdout()).toContain("LEASE_FAILED");
    expect(child.stdout()).toContain("RECOVERED");
    expect(child.stderr()).toContain('{"scope":"tool-policy","type":"pool.error","code":"57P01"}');
    const pw = new URL(DB_URL as string).password;
    if (pw.length >= 4) expect(child.stderr() + child.stdout()).not.toContain(pw);
  });
});
