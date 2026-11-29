/**
 * مهاجرت‌های شِمای هویت — SQL دست‌نویس (🔴 ناحیهٔ پرریسک: ورود/نشست/مستأجر + مهاجرت پایگاه؛ بازبینی مالک امنیت و مالک پایگاه؛ ADR-0093).
 *
 * قواعد (همان tool-policy-store-pg/settlement):
 *  1. مهاجرتِ اعمال‌شده **هرگز ویرایش نمی‌شود**؛ تغییر = مهاجرت تازه (`0002_…`). تست، checksum را قفل کرده است.
 *  2. هر مهاجرت فهرستی از دستورها است و در **یک تراکنش** اجرا می‌شود.
 *  3. `{{schema}}` هنگام اجرا با نامِ نقل‌قول‌شدهٔ شِما (پس از فهرست‌سفید) جایگزین می‌شود. **هیچ `CREATE SCHEMA` اینجا نیست.**
 *  4. قیدهای پایگاه **دفاع در عمق‌اند** و با مرزبانیِ کد یکی هستند، نه سخت‌گیرتر از قراردادِ `IdentityStore`: دادهٔ معتبرِ پورت هرگز به‌خاطر قید رد
 *     نمی‌شود، ولی دادهٔ نامعتبر از هر مسیرِ دیگری (psql، اسکریپت) هم رد می‌شود. محتوای سیاست (نقش‌های مجاز، TTL ها) را پایگاه نمی‌سنجد.
 *  5. پیام‌های RAISE عمداً ASCII و بی‌دادهٔ رکورد هستند.
 *  6. در CHECK، `NULL` «قبول» حساب می‌شود؛ پس شرطِ روی ستونِ nullable با `IS [NOT] NULL` صریح بسته می‌شود.
 *  7. ستون‌های متنیِ کلید/شناسه با `COLLATE "C"` تا مقایسه به locale پایگاه وابسته نباشد.
 *  8. **ناورداهای ماشینِ حالت را خودِ پایگاه اجرا می‌کند (تریگر)**: چالشِ پایانی (`consumed/locked/void`) هرگز تغییر نمی‌کند، ستون‌های ثابتِ چالش/نشست
 *     دست‌نخورده می‌مانند، `version` دقیقاً +۱ و `attempts` نزولی نیست، `revoked_at_ms` پس از مقداردهی ثابت است، کاربر هرگز ویرایش نمی‌شود،
 *     و هیچ جدولی TRUNCATE نمی‌شود (TRUNCATE نشست‌ها = خروجِ همه؛ TRUNCATE چالش‌ها = بازنشانیِ سقفِ نرخ).
 *     (مالکِ جدول یا ابَرکاربر می‌تواند تریگر را بردارد؛ `status()` وجودشان را می‌سنجد و نوشتن در جلسهٔ ناامن بسته می‌شود؛ حقوقِ نقشِ برنامه در README.)
 *  9. **کلیدِ خارجی عمداً نیست**: قراردادِ `IdentityStore` (و `runStoreContract` که نباید تغییر کند) اجازه می‌دهد نشست/عضویت برای کاربری درج شود که
 *     جداگانه ساخته می‌شود؛ یکپارچگیِ ارجاعی را مدیریتِ مستأجر (برش ۵) با مهاجرتِ تازه اضافه می‌کند. این یک محدودیتِ شناخته است (README).
 */
import { createHash } from "node:crypto";

export type Migration = Readonly<{ name: string; statements: readonly string[] }>;

const S = "{{schema}}";
const U = `${S}.identity_users`;
const C = `${S}.identity_challenges`;
const N = `${S}.identity_sessions`;
const M = `${S}.identity_memberships`;
const MAX_INT = "9007199254740991";
const ID_RE = "^[A-Za-z0-9_-]{1,64}$";

const m0001: Migration = {
  name: "0001_init",
  statements: [
    `CREATE TABLE ${U} (
       id text COLLATE "C" NOT NULL,
       phone text COLLATE "C" NOT NULL,
       created_at_ms bigint NOT NULL,
       CONSTRAINT identity_users_pk PRIMARY KEY (id),
       CONSTRAINT identity_users_phone_uq UNIQUE (phone),
       CONSTRAINT identity_users_id_ck CHECK (id ~ '${ID_RE}'),
       CONSTRAINT identity_users_phone_ck CHECK (phone ~ '^\\+989[0-9]{9}$'),
       CONSTRAINT identity_users_time_ck CHECK (created_at_ms >= 0 AND created_at_ms <= ${MAX_INT})
     )`,

    `CREATE TABLE ${C} (
       seq bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
       id text COLLATE "C" NOT NULL,
       phone_key text COLLATE "C" NOT NULL,
       code_mac text COLLATE "C" NOT NULL,
       code_length integer NOT NULL,
       created_at_ms bigint NOT NULL,
       expires_at_ms bigint NOT NULL,
       attempts integer NOT NULL,
       max_attempts integer NOT NULL,
       status text NOT NULL,
       version bigint NOT NULL,
       CONSTRAINT identity_challenges_pk PRIMARY KEY (id),
       CONSTRAINT identity_challenges_seq_uq UNIQUE (seq),
       CONSTRAINT identity_challenges_id_ck CHECK (id ~ '${ID_RE}'),
       CONSTRAINT identity_challenges_phone_key_ck CHECK (phone_key ~ '^[A-Za-z0-9]{1,128}$'),
       CONSTRAINT identity_challenges_code_mac_ck CHECK (code_mac ~ '^[0-9a-f]{64}$'),
       CONSTRAINT identity_challenges_code_length_ck CHECK (code_length BETWEEN 4 AND 8),
       CONSTRAINT identity_challenges_time_ck CHECK (created_at_ms >= 0 AND expires_at_ms >= created_at_ms AND expires_at_ms <= ${MAX_INT}),
       CONSTRAINT identity_challenges_attempts_ck CHECK (max_attempts BETWEEN 1 AND 10 AND attempts >= 0 AND attempts <= max_attempts),
       CONSTRAINT identity_challenges_status_ck CHECK (status IN ('active', 'consumed', 'locked', 'void')),
       CONSTRAINT identity_challenges_version_ck CHECK (version >= 1 AND version <= ${MAX_INT})
     )`,
    `CREATE INDEX identity_challenges_latest_ix ON ${C} (phone_key, seq DESC)`,
    `CREATE INDEX identity_challenges_rate_ix ON ${C} (phone_key, created_at_ms)`,

    `CREATE TABLE ${N} (
       token_hash text COLLATE "C" NOT NULL,
       user_id text COLLATE "C" NOT NULL,
       created_at_ms bigint NOT NULL,
       last_seen_at_ms bigint NOT NULL,
       absolute_expires_at_ms bigint NOT NULL,
       revoked_at_ms bigint,
       CONSTRAINT identity_sessions_pk PRIMARY KEY (token_hash),
       CONSTRAINT identity_sessions_token_hash_ck CHECK (token_hash ~ '^[0-9a-f]{64}$'),
       CONSTRAINT identity_sessions_user_id_ck CHECK (user_id ~ '${ID_RE}'),
       CONSTRAINT identity_sessions_time_ck CHECK (
         created_at_ms >= 0 AND last_seen_at_ms >= 0 AND last_seen_at_ms <= ${MAX_INT}
         AND absolute_expires_at_ms >= created_at_ms AND absolute_expires_at_ms <= ${MAX_INT}
       ),
       CONSTRAINT identity_sessions_revoked_ck CHECK (revoked_at_ms IS NULL OR (revoked_at_ms >= 0 AND revoked_at_ms <= ${MAX_INT}))
     )`,
    `CREATE INDEX identity_sessions_user_live_ix ON ${N} (user_id) WHERE revoked_at_ms IS NULL`,

    `CREATE TABLE ${M} (
       user_id text COLLATE "C" NOT NULL,
       tenant_id text COLLATE "C" NOT NULL,
       role text COLLATE "C" NOT NULL,
       active boolean NOT NULL,
       CONSTRAINT identity_memberships_pk PRIMARY KEY (user_id, tenant_id),
       CONSTRAINT identity_memberships_user_id_ck CHECK (user_id ~ '${ID_RE}'),
       CONSTRAINT identity_memberships_tenant_id_ck CHECK (tenant_id ~ '${ID_RE}'),
       CONSTRAINT identity_memberships_role_ck CHECK (role ~ '^[A-Za-z0-9_.:-]{1,64}$')
     )`,

    // چالش: ماشینِ حالتِ یک‌طرفه (ADR-0092 بند ۳: فقط active → {active, consumed, locked, void}).
    `CREATE FUNCTION ${S}.identity_challenges_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
     BEGIN
       IF OLD.status <> 'active' THEN
         RAISE EXCEPTION 'identity: a finished challenge never changes' USING ERRCODE = 'integrity_constraint_violation';
       END IF;
       IF NEW.seq IS DISTINCT FROM OLD.seq OR NEW.id IS DISTINCT FROM OLD.id OR NEW.phone_key IS DISTINCT FROM OLD.phone_key
          OR NEW.code_mac IS DISTINCT FROM OLD.code_mac OR NEW.code_length IS DISTINCT FROM OLD.code_length
          OR NEW.created_at_ms IS DISTINCT FROM OLD.created_at_ms OR NEW.expires_at_ms IS DISTINCT FROM OLD.expires_at_ms
          OR NEW.max_attempts IS DISTINCT FROM OLD.max_attempts THEN
         RAISE EXCEPTION 'identity: challenge identity columns are immutable' USING ERRCODE = 'integrity_constraint_violation';
       END IF;
       IF NEW.version <> OLD.version + 1 THEN
         RAISE EXCEPTION 'identity: challenge version must advance by exactly one' USING ERRCODE = 'integrity_constraint_violation';
       END IF;
       IF NEW.attempts < OLD.attempts THEN
         RAISE EXCEPTION 'identity: challenge attempts never decrease' USING ERRCODE = 'integrity_constraint_violation';
       END IF;
       RETURN NEW;
     END
     $fn$`,
    `CREATE TRIGGER identity_challenges_guard BEFORE UPDATE ON ${C}
       FOR EACH ROW EXECUTE FUNCTION ${S}.identity_challenges_guard()`,

    // نشست: ستون‌های هویتی ثابت؛ ابطال برگشت‌ناپذیر (last_seen_at_ms آزاد است: قراردادِ پورت اجازهٔ کاهشش را می‌دهد).
    `CREATE FUNCTION ${S}.identity_sessions_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
     BEGIN
       IF NEW.token_hash IS DISTINCT FROM OLD.token_hash OR NEW.user_id IS DISTINCT FROM OLD.user_id
          OR NEW.created_at_ms IS DISTINCT FROM OLD.created_at_ms OR NEW.absolute_expires_at_ms IS DISTINCT FROM OLD.absolute_expires_at_ms THEN
         RAISE EXCEPTION 'identity: session identity columns are immutable' USING ERRCODE = 'integrity_constraint_violation';
       END IF;
       IF OLD.revoked_at_ms IS NOT NULL AND NEW.revoked_at_ms IS DISTINCT FROM OLD.revoked_at_ms THEN
         RAISE EXCEPTION 'identity: a revoked session is never revived or re-stamped' USING ERRCODE = 'integrity_constraint_violation';
       END IF;
       RETURN NEW;
     END
     $fn$`,
    `CREATE TRIGGER identity_sessions_guard BEFORE UPDATE ON ${N}
       FOR EACH ROW EXECUTE FUNCTION ${S}.identity_sessions_guard()`,

    `CREATE FUNCTION ${S}.identity_users_immutable() RETURNS trigger LANGUAGE plpgsql AS $fn$
     BEGIN
       RAISE EXCEPTION 'identity: users are never updated by this slice' USING ERRCODE = 'integrity_constraint_violation';
     END
     $fn$`,
    `CREATE TRIGGER identity_users_immutable BEFORE UPDATE ON ${U}
       FOR EACH ROW EXECUTE FUNCTION ${S}.identity_users_immutable()`,

    `CREATE FUNCTION ${S}.identity_forbid_truncate() RETURNS trigger LANGUAGE plpgsql AS $fn$
     BEGIN
       RAISE EXCEPTION 'identity: identity tables are never truncated' USING ERRCODE = 'integrity_constraint_violation';
     END
     $fn$`,
    `CREATE TRIGGER identity_users_no_truncate BEFORE TRUNCATE ON ${U} FOR EACH STATEMENT EXECUTE FUNCTION ${S}.identity_forbid_truncate()`,
    `CREATE TRIGGER identity_challenges_no_truncate BEFORE TRUNCATE ON ${C} FOR EACH STATEMENT EXECUTE FUNCTION ${S}.identity_forbid_truncate()`,
    `CREATE TRIGGER identity_sessions_no_truncate BEFORE TRUNCATE ON ${N} FOR EACH STATEMENT EXECUTE FUNCTION ${S}.identity_forbid_truncate()`,
    `CREATE TRIGGER identity_memberships_no_truncate BEFORE TRUNCATE ON ${M} FOR EACH STATEMENT EXECUTE FUNCTION ${S}.identity_forbid_truncate()`,
  ],
};

export const MIGRATIONS: readonly Migration[] = [m0001];

/** نام‌های مورد انتظار (برای `status()` و نگهبانِ آمادگی)؛ منبعِ واحدش همین فایل است و آزمون با متنِ مهاجرت تطبیقشان می‌دهد. */
export const EXPECTED_TRIGGERS: readonly string[] = [
  "identity_challenges_guard",
  "identity_sessions_guard",
  "identity_users_immutable",
  "identity_users_no_truncate",
  "identity_challenges_no_truncate",
  "identity_sessions_no_truncate",
  "identity_memberships_no_truncate",
];
export const EXPECTED_CONSTRAINTS: readonly string[] = [
  "identity_users_pk",
  "identity_users_phone_uq",
  "identity_users_id_ck",
  "identity_users_phone_ck",
  "identity_users_time_ck",
  "identity_challenges_pk",
  "identity_challenges_seq_uq",
  "identity_challenges_id_ck",
  "identity_challenges_phone_key_ck",
  "identity_challenges_code_mac_ck",
  "identity_challenges_code_length_ck",
  "identity_challenges_time_ck",
  "identity_challenges_attempts_ck",
  "identity_challenges_status_ck",
  "identity_challenges_version_ck",
  "identity_sessions_pk",
  "identity_sessions_token_hash_ck",
  "identity_sessions_user_id_ck",
  "identity_sessions_time_ck",
  "identity_sessions_revoked_ck",
  "identity_memberships_pk",
  "identity_memberships_user_id_ck",
  "identity_memberships_tenant_id_ck",
  "identity_memberships_role_ck",
];

export function migrationChecksum(m: Migration): string {
  return createHash("sha256").update(m.name).update("\u0000").update(m.statements.join("\u0000")).digest("hex");
}

/** `{{schema}}` ← نامِ نقل‌قول‌شده؛ نام پیش‌تر با `parseSchemaName` سنجیده شده (فقط `[a-z0-9_]`)، پس تزریق ممکن نیست. */
export function renderStatement(statement: string, schema: string): string {
  return statement.split("{{schema}}").join(`"${schema}"`);
}
