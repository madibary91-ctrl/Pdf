/**
 * آزمون‌های منبعِ «پایگاهِ ذخیره‌شده» (ADR-0087): بخشِ خالص با خوانندهٔ ساختگی + بخشِ یکپارچگی با پایگاهِ واقعی (شِمای یک‌بارمصرف).
 * مرجعِ مستقل: شمارش‌ها با پیمایشِ جداگانهٔ JSON و اثرِ انگشت با بردارِ شناخته‌شدهٔ SHA-256.
 */
import { randomBytes } from "node:crypto";
import { config } from "dotenv";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FICTIONAL_SAMPLE_CORPUS, loadCorpusFromJson, type Corpus } from "@/modules/legal-kb-schema";
import { auditSchemaName, createKbStore, searchSchemaName, type KbStore, type StoreErrorCode, type StoreResult } from "@/modules/legal-kb-store";
import {
  MAX_STORED_JSON_BYTES,
  STORED_FAILURE_LABEL,
  describeStored,
  runCheck,
  type StoredCorpusState,
  type StoredFailureCode,
} from "./check-view";
import { countCorpus, fingerprintJson, loadStoredCorpus, type StoredCorpusReader } from "./stored-corpus";
import { getStoredCorpusState } from "./stored-corpus-source";

config({ quiet: true });
const DB_URL: string | undefined = process.env["KB_TEST_DATABASE_URL"] ?? process.env["DATABASE_URL"];
const HAS_DB = typeof DB_URL === "string" && DB_URL !== "";
const dbDescribe = HAS_DB ? describe : describe.skip;

const SAMPLE_JSON = JSON.stringify(FICTIONAL_SAMPLE_CORPUS);
const readerOf = (result: StoreResult<Corpus> | (() => Promise<StoreResult<Corpus>>)): StoredCorpusReader => ({
  readCorpus: typeof result === "function" ? result : async () => result,
});
const fail = (code: StoreErrorCode, message = "پیام"): StoreResult<Corpus> => ({ ok: false, error: { code, message } });
const good: StoreResult<Corpus> = { ok: true, value: FICTIONAL_SAMPLE_CORPUS };

/** شمارشِ مستقل از JSON خام (نه از `countCorpus`). */
function independentCounts(json: string) {
  const raw = JSON.parse(json) as { documents: { articles: { versions: { provenance: { review: { status: string } } }[] }[] }[] };
  const versions = raw.documents.flatMap((d) => d.articles.flatMap((a) => a.versions));
  return {
    documents: raw.documents.length,
    articles: raw.documents.reduce((n, d) => n + d.articles.length, 0),
    versions: versions.length,
    verifiedVersions: versions.filter((v) => v.provenance.review.status === "legally-verified").length,
  };
}

describe("stored-corpus · شمارش و اثرِ انگشت", () => {
  it("countCorpus با شمارشِ مستقل و مقدارِ شناخته‌شدهٔ نمونهٔ ساختگی می‌خواند", () => {
    expect(countCorpus(FICTIONAL_SAMPLE_CORPUS)).toEqual(independentCounts(SAMPLE_JSON));
    expect(countCorpus(FICTIONAL_SAMPLE_CORPUS)).toEqual({ documents: 3, articles: 5, versions: 7, verifiedVersions: 2 });
  });
  it("countCorpus روی Corpus تهی صفر است", () => {
    expect(countCorpus({ documents: [], relations: [], rulings: [] })).toEqual({ documents: 0, articles: 0, versions: 0, verifiedVersions: 0 });
  });
  it("fingerprintJson: ۱۶ هگز، قطعی، با بردارِ شناخته‌شدهٔ SHA-256 و حساس به تغییرِ یک نویسه", () => {
    expect(fingerprintJson("abc")).toBe("ba7816bf8f01cfea");
    expect(fingerprintJson(SAMPLE_JSON)).toMatch(/^[0-9a-f]{16}$/);
    expect(fingerprintJson(SAMPLE_JSON)).toBe(fingerprintJson(SAMPLE_JSON));
    expect(fingerprintJson(SAMPLE_JSON)).not.toBe(fingerprintJson(`${SAMPLE_JSON} `));
    expect(fingerprintJson("ارجاع")).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("stored-corpus · loadStoredCorpus (خالص)", () => {
  it("مسیرِ خوب: ready با همان JSONِ سریال‌شده، شمارش و اثرِ انگشتِ درست", async () => {
    const s = await loadStoredCorpus(readerOf(good));
    expect(s.kind).toBe("ready");
    if (s.kind !== "ready") return;
    expect(s.json).toBe(SAMPLE_JSON);
    expect(s.bytes).toBe(Buffer.byteLength(SAMPLE_JSON, "utf8"));
    expect(s.fingerprint).toBe(fingerprintJson(SAMPLE_JSON));
    expect(s.counts).toEqual(independentCounts(SAMPLE_JSON));
    expect(loadCorpusFromJson(s.json).ok).toBe(true);
  });
  it("فقط `readCorpus` صدا زده می‌شود (هیچ نوشتن/مهاجرتی)", async () => {
    const touched: string[] = [];
    const reader = new Proxy({} as StoredCorpusReader, {
      get(_t, prop) {
        touched.push(String(prop));
        if (prop === "readCorpus") return async () => good;
        throw new Error(`دسترسیِ غیرمجاز: ${String(prop)}`);
      },
    });
    const s = await loadStoredCorpus(reader);
    expect(s.kind).toBe("ready");
    expect(touched).toEqual(["readCorpus"]);
  });
  it("NOT_MIGRATED ⇒ not-migrated؛ هرگز ready/empty", async () => {
    expect(await loadStoredCorpus(readerOf(fail("NOT_MIGRATED")))).toEqual({ kind: "not-migrated" });
  });
  it("نگاشتِ بستهٔ کدِ خطا: CORRUPT_DATA/INVALID_CORPUS⇒CORRUPT، DB_ERROR⇒DB_ERROR، بقیه⇒INTERNAL", async () => {
    const expected: Record<StoreErrorCode, StoredCorpusState> = {
      INVALID_INPUT: { kind: "unavailable", code: "INTERNAL" },
      INVALID_CORPUS: { kind: "unavailable", code: "CORRUPT" },
      ALREADY_EXISTS: { kind: "unavailable", code: "INTERNAL" },
      NOT_MIGRATED: { kind: "not-migrated" },
      MIGRATION_TAMPERED: { kind: "unavailable", code: "INTERNAL" },
      MIGRATION_UNKNOWN: { kind: "unavailable", code: "INTERNAL" },
      CONSTRAINT_VIOLATION: { kind: "unavailable", code: "INTERNAL" },
      CORRUPT_DATA: { kind: "unavailable", code: "CORRUPT" },
      DB_ERROR: { kind: "unavailable", code: "DB_ERROR" },
      NOT_FOUND: { kind: "unavailable", code: "INTERNAL" },
      CONFLICT: { kind: "unavailable", code: "INTERNAL" },
    };
    for (const [code, want] of Object.entries(expected)) {
      expect(await loadStoredCorpus(readerOf(fail(code as StoreErrorCode))), code).toEqual(want);
    }
  });
  it("پیامِ خطا (حتی با رمز/SQL) هرگز در حالتِ خروجی نمی‌آید", async () => {
    const secret = "postgres://u:SECRET-PW@host/db SELECT * FROM legal_kb.article";
    for (const code of ["DB_ERROR", "CORRUPT_DATA", "INTERNAL_X"] as const) {
      const s = await loadStoredCorpus(readerOf(fail(code as StoreErrorCode, secret)));
      expect(JSON.stringify(s)).not.toMatch(/SECRET-PW|SELECT|postgres:\/\//);
    }
    const thrown = await loadStoredCorpus(readerOf(async () => { throw new Error(secret); }));
    expect(thrown).toEqual({ kind: "unavailable", code: "INTERNAL" });
    expect(JSON.stringify(thrown)).not.toContain("SECRET-PW");
  });
  it("خوانندهٔ پرتاب‌کننده یا ردشونده ⇒ INTERNAL (نه خطای کنترل‌نشده)", async () => {
    const throwsSync: StoredCorpusReader = { readCorpus: () => { throw new Error("x"); } };
    expect(await loadStoredCorpus(throwsSync)).toEqual({ kind: "unavailable", code: "INTERNAL" });
    expect(await loadStoredCorpus(readerOf(() => Promise.reject(new Error("x"))))).toEqual({ kind: "unavailable", code: "INTERNAL" });
  });
  it("مهلت: خوانندهٔ بی‌پایان ⇒ TIMEOUT؛ شکستِ دیرهنگام بی‌دست‌گیره نمی‌ماند", async () => {
    const never = readerOf(() => new Promise<StoreResult<Corpus>>(() => undefined));
    expect(await loadStoredCorpus(never, { timeoutMs: 15 })).toEqual({ kind: "unavailable", code: "TIMEOUT" });
    const lateFail = readerOf(() => new Promise<StoreResult<Corpus>>((_, rej) => setTimeout(() => rej(new Error("late")), 40)));
    expect(await loadStoredCorpus(lateFail, { timeoutMs: 10 })).toEqual({ kind: "unavailable", code: "TIMEOUT" });
    await new Promise((r) => setTimeout(r, 80)); // اگر رد‌شدنِ دیرهنگام بی‌دست‌گیره بود، Vitest خطای unhandled می‌داد.
  });
  it("پاسخِ سریع پیش از مهلت پذیرفته می‌شود", async () => {
    const quick = readerOf(async () => { await new Promise((r) => setTimeout(r, 5)); return good; });
    expect((await loadStoredCorpus(quick, { timeoutMs: 1_000 })).kind).toBe("ready");
  });
  it("پایگاهِ مهاجرت‌شدهٔ خالی ⇒ empty (نه «همه معتبر»، نه ready)", async () => {
    expect(await loadStoredCorpus(readerOf({ ok: true, value: { documents: [], relations: [], rulings: [] } }))).toEqual({ kind: "empty" });
  });
  it("بیش از سقفِ اندازه ⇒ too-large و JSON فرستاده نمی‌شود", async () => {
    const s = await loadStoredCorpus(readerOf(good), { maxBytes: 100 });
    expect(s).toEqual({ kind: "too-large", bytes: Buffer.byteLength(SAMPLE_JSON, "utf8"), maxBytes: 100 });
    expect("json" in s).toBe(false);
    expect((await loadStoredCorpus(readerOf(good), { maxBytes: Buffer.byteLength(SAMPLE_JSON, "utf8") })).kind).toBe("ready"); // مرز: برابر مجاز است
    expect(MAX_STORED_JSON_BYTES).toBe(1_000_000);
  });
  it("کمربند ۱: Corpusی که JSONش از اعتبارسنجی نمی‌گذرد ⇒ CORRUPT", async () => {
    const bad = { ...FICTIONAL_SAMPLE_CORPUS, documents: [{ ...FICTIONAL_SAMPLE_CORPUS.documents[0], id: "BAD ID" }, ...FICTIONAL_SAMPLE_CORPUS.documents.slice(1)] } as unknown as Corpus;
    expect(await loadStoredCorpus(readerOf({ ok: true, value: bad }))).toEqual({ kind: "unavailable", code: "CORRUPT" });
  });
  it("کمربند ۲: اگر JSONِ سریال‌شده با Corpus از نظر شمارش نخواند ⇒ CORRUPT", async () => {
    const trimmed = { ...FICTIONAL_SAMPLE_CORPUS, documents: FICTIONAL_SAMPLE_CORPUS.documents.slice(0, 1) };
    const liar = { ...FICTIONAL_SAMPLE_CORPUS, toJSON: () => trimmed } as unknown as Corpus;
    expect(await loadStoredCorpus(readerOf({ ok: true, value: liar }))).toEqual({ kind: "unavailable", code: "CORRUPT" });
  });
});

describe("stored-corpus · describeStored (مدلِ نمایش)", () => {
  const counts = { documents: 1, articles: 1, versions: 1, verifiedVersions: 1 };
  const base = { json: "{}", fingerprint: "0".repeat(16), bytes: 2 };
  it("فقط ready قابل‌استفاده است؛ ready با صفر تأییدشده هشدار می‌دهد و ready با تأییدشده سبز", () => {
    expect(describeStored({ kind: "ready", ...base, counts })).toMatchObject({ tone: "ok", usable: true });
    expect(describeStored({ kind: "ready", ...base, counts: { ...counts, verifiedVersions: 0 } })).toMatchObject({ tone: "warn", usable: true });
    expect(describeStored({ kind: "empty" })).toMatchObject({ tone: "warn", usable: false });
    expect(describeStored({ kind: "not-migrated" })).toMatchObject({ tone: "warn", usable: false });
    expect(describeStored({ kind: "too-large", bytes: 2, maxBytes: 1 })).toMatchObject({ tone: "warn", usable: false });
  });
  it("هر کدِ شکست قرمز و بی‌استفاده با برچسبِ خودش است و برچسب‌ها یکتا و غیرخالی‌اند", () => {
    const codes = Object.keys(STORED_FAILURE_LABEL) as StoredFailureCode[];
    expect(codes.sort()).toEqual(["CORRUPT", "DB_ERROR", "INTERNAL", "NO_DATABASE", "TIMEOUT"]);
    for (const code of codes) {
      const n = describeStored({ kind: "unavailable", code });
      expect(n).toMatchObject({ tone: "risk", usable: false, detail: STORED_FAILURE_LABEL[code] });
      expect(n.detail.trim().length).toBeGreaterThan(5);
    }
    expect(new Set(codes.map((c) => STORED_FAILURE_LABEL[c])).size).toBe(codes.length);
  });
  it("هیچ حالتِ غیرِ ready «همه معتبرند» را نمی‌گوید", () => {
    const all: StoredCorpusState[] = [{ kind: "empty" }, { kind: "not-migrated" }, { kind: "too-large", bytes: 2, maxBytes: 1 }, { kind: "unavailable", code: "DB_ERROR" }];
    for (const s of all) expect(JSON.stringify(describeStored(s))).not.toMatch(/معتبر(ند)?\s*است|همه.*معتبر/);
  });
});

describe("stored-corpus-source · بی‌اتصال", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.doUnmock("@/db");
    vi.resetModules();
    vi.restoreAllMocks();
  });
  it("نبودِ DATABASE_URL ⇒ NO_DATABASE (نه پرتاب) و لاگِ فقط‌کد", async () => {
    vi.resetModules();
    vi.stubEnv("DATABASE_URL", "");
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const mod = await import("./stored-corpus-source");
    expect(await mod.getStoredCorpusState()).toEqual({ kind: "unavailable", code: "NO_DATABASE" });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(spy.mock.calls[0]?.[0]))).toEqual({ scope: "citations", type: "citations.stored-corpus.unavailable", code: "NO_DATABASE" });
  });
  it("نامِ شِمای نامعتبر ⇒ INTERNAL (نه پرتاب)، پیش از هر پرس‌وجو", async () => {
    vi.resetModules();
    // `@/db` واقعی استخرِ سراسریِ `globalThis` می‌سازد و به آزمون‌های بعدی نشت می‌کند؛ پس این‌جا ساختگی است (نامِ شِما پیش از هر پرس‌وجو رد می‌شود).
    vi.doMock("@/db", () => ({ db: {} }));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const mod = await import("./stored-corpus-source");
    expect(await mod.getStoredCorpusState("public")).toEqual({ kind: "unavailable", code: "INTERNAL" });
    expect(await mod.getStoredCorpusState("Bad Name;DROP")).toEqual({ kind: "unavailable", code: "INTERNAL" });
  });
});

dbDescribe("stored-corpus · پایگاهِ واقعی (شِمای یک‌بارمصرف)", () => {
  const schema = `legal_kb_test_${randomBytes(5).toString("hex")}`;
  const pool = new Pool({ connectionString: DB_URL, max: 4, idleTimeoutMillis: 50 });
  const db = drizzle(pool);
  const made = createKbStore(db, { schema });
  if (!made.ok) throw new Error(made.error.message);
  const store: KbStore = made.value;

  afterEach(async () => undefined);
  it("پیش از مهاجرت ⇒ not-migrated و هیچ شِمایی ساخته نمی‌شود", async () => {
    expect(await loadStoredCorpus(store)).toEqual({ kind: "not-migrated" });
    const rows = await pool.query("SELECT 1 FROM information_schema.schemata WHERE schema_name = $1", [schema]);
    expect(rows.rowCount).toBe(0);
  });
  it("getStoredCorpusState روی شِمای ساخته‌نشده ⇒ not-migrated و چیزی نمی‌سازد", async () => {
    const ghost = `legal_kb_test_${randomBytes(5).toString("hex")}`;
    expect(await getStoredCorpusState(ghost)).toEqual({ kind: "not-migrated" });
    const rows = await pool.query("SELECT 1 FROM information_schema.schemata WHERE schema_name = $1", [ghost]);
    expect(rows.rowCount).toBe(0);
  });
  it("پس از مهاجرتِ بی‌داده ⇒ empty", async () => {
    const m = await store.migrate();
    expect(m.ok).toBe(true);
    expect(await loadStoredCorpus(store)).toEqual({ kind: "empty" });
  });
  it("پس از درج ⇒ ready؛ شمارش‌ها با پایگاه و نمونه می‌خوانند و خواندن چیزی نمی‌نویسد", async () => {
    const ins = await store.insertCorpus(FICTIONAL_SAMPLE_CORPUS);
    expect(ins.ok).toBe(true);
    const before = await store.stats();
    const audit0 = await store.listAudit(null);
    const s = await loadStoredCorpus(store);
    expect(s.kind).toBe("ready");
    if (s.kind !== "ready") return;
    expect(s.counts).toEqual(independentCounts(SAMPLE_JSON));
    const st = await store.stats();
    expect(st.ok && st.value.verifiedVersions).toBe(s.counts.verifiedVersions);
    expect(st.ok && st.value.versions).toBe(s.counts.versions);
    expect(await store.stats()).toEqual(before);
    expect(await store.listAudit(null)).toEqual(audit0);
    expect(s.fingerprint).toBe(fingerprintJson(s.json));
    // خواندنِ دوباره همان تصویر را می‌دهد (اثرِ انگشتِ پایدار)
    const again = await loadStoredCorpus(store);
    expect(again.kind === "ready" && again.fingerprint).toBe(s.fingerprint);
  });
  it("سرتاسری: حکمِ میز روی پایگاهِ ذخیره‌شده با حکمِ همان متن روی JSON نمونه یکی است", async () => {
    const s = await loadStoredCorpus(store);
    expect(s.kind).toBe("ready");
    if (s.kind !== "ready") return;
    const text = "طبق ماده ۲ قانون نمونه و ماده ۱ قانون نمونه و ماده ۹ قانون نمونه و تبصره ۱ ماده ۲ قانون نمونه.";
    for (const allowUnverified of [false, true]) {
      const viaDb = runCheck({ corpusJson: s.json, jalaliDate: "1403/06/15", text, allowUnverified, defaultDocumentId: "" });
      const viaSample = runCheck({ corpusJson: SAMPLE_JSON, jalaliDate: "1403/06/15", text, allowUnverified, defaultDocumentId: "" });
      expect(viaDb.ok && viaSample.ok).toBe(true);
      if (viaDb.ok && viaSample.ok) {
        expect(viaDb.value.items.map((i) => [i.text, i.accepted, i.tone])).toEqual(viaSample.value.items.map((i) => [i.text, i.accepted, i.tone]));
        expect(viaDb.value.redacted).toBe(viaSample.value.redacted);
      }
    }
  });
  it("پس از پس‌گرفتنِ تأیید، شمارِ تأییدشده در تصویرِ بعدی کم می‌شود و اثرِ انگشت عوض می‌شود", async () => {
    const first = await loadStoredCorpus(store);
    if (first.kind !== "ready") throw new Error("ready انتظار می‌رفت");
    const verified = FICTIONAL_SAMPLE_CORPUS.documents.flatMap((d) => d.articles.flatMap((a) => a.versions.filter((v) => v.provenance.review.status === "legally-verified").map((v) => ({ d, a, v }))));
    const target = verified[0];
    if (target === undefined) throw new Error("نمونه نسخهٔ تأییدشده ندارد");
    const { versionContentHash } = await import("@/modules/legal-kb-store");
    const ref = { documentId: target.d.id, article: target.a.label, validFrom: target.v.validFrom };
    const r = await store.revokeVerification(ref, { expectedHash: versionContentHash(target.v), revokedBy: "آزمون", revokedOn: "2025-03-01", reason: "آزمونِ ساختگی" });
    expect(r.ok).toBe(true);
    const second = await loadStoredCorpus(store);
    expect(second.kind).toBe("ready");
    if (second.kind !== "ready") return;
    expect(second.counts.verifiedVersions).toBe(first.counts.verifiedVersions - 1);
    expect(second.fingerprint).not.toBe(first.fingerprint);
  });
  it("پایان: پاک‌سازیِ شِماهای آزمون", async () => {
    await db.execute(sql`DROP SCHEMA IF EXISTS ${sql.identifier(schema)} CASCADE`);
    await db.execute(sql`DROP SCHEMA IF EXISTS ${sql.identifier(auditSchemaName(schema))} CASCADE`);
    await db.execute(sql`DROP SCHEMA IF EXISTS ${sql.identifier(searchSchemaName(schema))} CASCADE`);
    await pool.end();
    expect(true).toBe(true);
  });
});
