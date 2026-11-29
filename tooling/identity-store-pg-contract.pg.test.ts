/**
 * آداپتور PostgreSQL پورتِ IdentityStore همان قراردادِ ذخیرهٔ درون‌حافظه‌ای (`runStoreContract`) را می‌گذراند (ADR-0092 بند ۳ / ADR-0093):
 * یک قرارداد، دو پیاده‌سازی — از جمله آزمونِ هم‌زمانیِ CAS که تا امروز فقط روی ذخیرهٔ تک‌رشته‌ایِ حافظه اجرا شده بود.
 * در tooling است چون آزمونِ قرارداد از رابط عمومیِ identity صادر نمی‌شود (قاعدهٔ ۳؛ همان الگوی tool-policy-store-pg).
 */
import { afterAll } from "vitest";
import { runStoreContract } from "../src/modules/identity/test-kit";
import { dbDescribe, openPgIdentityStore, type TestIdentityStore } from "../src/modules/identity-store-pg/test-db";

dbDescribe("identity-store-pg · قرارداد", () => {
  const opened: TestIdentityStore[] = [];
  afterAll(async () => {
    for (const h of opened) await h.dispose();
  });
  runStoreContract("PostgreSQL", async () => {
    const h = await openPgIdentityStore({ poolSize: 10 });
    opened.push(h);
    return h.store;
  });
});
