/**
 * گلوی CLIِ حقوقِ نقشِ زمانِ اجرای هویت (ADR-0095) — تنها جایی که `process` و `pg` کنار هم می‌آیند؛ هیچ منطقی ندارد:
 * آرگومان‌ها، سیاستِ env، طرحِ GRANT/REVOKE، سنجشِ حقوقِ مؤثر، مهلت، کدهای خروج و گزارش همه در `src/modules/identity-grants` (آزموده) است.
 *
 * اجرا (از ریشهٔ مخزن؛ بدون وابستگیِ تازه، Node ≥ 22.18):
 *   npm run identity:grants -- plan --role=identity_runtime
 *   DATABASE_URL=… npm run identity:grants -- verify --role=identity_runtime
 *   DATABASE_URL=… npm run identity:grants -- apply  --role=identity_runtime --timeout-ms=120000
 *
 * **نقشِ مدیر جداست:** `DATABASE_URL` اینجا رشتهٔ اتصالِ نقشِ مدیر/مهاجرت (مالکِ شِما یا دارندهٔ GRANT OPTION) است، نه نقشِ زمانِ اجرا؛ نقشِ زمانِ اجرا
 * با `--role` نام برده می‌شود و باید از پیش (با `CREATE ROLE`، کارِ مدیر) وجود داشته باشد؛ این ابزار نقش نمی‌سازد و رمز نمی‌گذارد.
 * stdout: دقیقاً یک خطِ JSON (گزارشِ بسته)؛ stderr خالی است. `DATABASE_URL` فقط از محیطِ فرایند خوانده می‌شود (فایل `.env` خوانده نمی‌شود)
 * و هرگز چاپ نمی‌شود. پایانِ فرایند همیشه صریح است.
 */
import { createNodeTimer } from "@/modules/settlement-runtime";
import { runIdentityGrants } from "@/modules/identity-grants";
import { identityGrantsQuery, identityGrantsTransact, openIdentityGrantsDatabase } from "./identity-grants-pg";

const flushes: Promise<void>[] = [];

async function main(): Promise<number> {
  const outcome = await runIdentityGrants({
    argv: process.argv.slice(2),
    env: process.env,
    ports: {
      open: () => openIdentityGrantsDatabase(process.env["DATABASE_URL"]),
      query: identityGrantsQuery,
      transact: identityGrantsTransact,
      timer: createNodeTimer({ unref: false }),
      write: (line: string) => {
        flushes.push(new Promise<void>((resolve) => process.stdout.write(line, () => resolve())));
      },
    },
  });
  await Promise.all(flushes);
  return outcome.exitCode;
}

main().then(
  (code) => process.exit(code),
  () => process.exit(1),
);
