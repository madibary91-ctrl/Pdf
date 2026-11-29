import { describe, expect, it } from "vitest";
import { authorize, buildPrincipal, ID_RE, PERMISSIONS, ROLE_PERMISSIONS, ROLES, type Principal } from "./authz";

const P = (role: string, tenantId = "t1", userId = "u1") => {
  const r = buildPrincipal(userId, tenantId, { userId, tenantId, role, active: true });
  if (!r.ok) throw new Error(`principal ${role}`);
  return r.value;
};

/** جدولِ مرجعِ مستقل (دست‌نویس، نه مشتق از ROLE_PERMISSIONS). */
const EXPECTED: Record<string, string[]> = {
  owner: ["tenant:manage", "member:manage", "audit:read", "data:read", "data:write"],
  admin: ["member:manage", "audit:read", "data:read", "data:write"],
  member: ["data:read", "data:write"],
  viewer: ["data:read"],
};

describe("identity · authz", () => {
  it("جدولِ نقش×مجوز با مرجعِ مستقل یکی است (هر ۴×۵ خانه)", () => {
    expect([...ROLES].sort()).toEqual(Object.keys(EXPECTED).sort());
    for (const role of ROLES) {
      for (const perm of PERMISSIONS) {
        const r = authorize(P(role), perm, { tenantId: "t1" });
        expect(r.ok, `${role} ${perm}`).toBe((EXPECTED[role] as string[]).includes(perm));
      }
      expect([...ROLE_PERMISSIONS[role]].sort()).toEqual([...(EXPECTED[role] as string[])].sort());
    }
  });
  it("مستأجرِ دیگر برای هر نقش و هر مجوز رد می‌شود (حتی owner)", () => {
    for (const role of ROLES) for (const perm of PERMISSIONS) expect(authorize(P(role, "t1"), perm, { tenantId: "t2" }).ok, `${role} ${perm}`).toBe(false);
  });
  it("هدفِ مستأجر نامعتبر ⇒ رد", () => {
    for (const t of [undefined, null, 1, "", " ", "t 1", "t1 ", "T1", "t".repeat(65), "t1\n", "../t1", {}, ["t1"], { toString: () => "t1" }]) {
      expect(authorize(P("owner"), "data:read", { tenantId: t }).ok, JSON.stringify(t)).toBe(false);
    }
  });
  it("تهی‌بودنِ دو سو هرگز «هم‌مستأجر» نیست (\"\" === \"\")", () => {
    expect(buildPrincipal("u1", "", { userId: "u1", tenantId: "", role: "owner", active: true }).ok).toBe(false);
    const forged = { userId: "u1", tenantId: "", role: "owner" } as unknown as Principal;
    expect(authorize(forged, "data:read", { tenantId: "" }).ok).toBe(false);
  });
  it("مجوزِ ناشناخته/خطرناک ⇒ رد", () => {
    for (const perm of ["*", "", "data:delete", "__proto__", "constructor", "toString", "DATA:READ", 5, null, undefined, {}, ["data:read"]]) {
      expect(authorize(P("owner"), perm, { tenantId: "t1" }).ok, String(perm)).toBe(false);
    }
  });
  it("principal تهی ⇒ UNAUTHENTICATED (نه FORBIDDEN)", () => {
    const r = authorize(null, "data:read", { tenantId: "t1" });
    expect(r).toMatchObject({ ok: false, error: { code: "UNAUTHENTICATED" } });
  });
  it("principalِ جعلی با نقشِ ناشناخته ⇒ رد", () => {
    for (const role of ["root", "OWNER", "", "constructor", "__proto__", "toString"]) {
      const forged = { userId: "u1", tenantId: "t1", role } as unknown as Principal;
      expect(authorize(forged, "data:read", { tenantId: "t1" }).ok, role).toBe(false);
    }
  });
  it("همهٔ ردها یک پیام و کد دارند (بی‌اوراکلِ وجودِ مستأجر/نقش)", () => {
    const denials = [
      authorize(P("viewer"), "data:write", { tenantId: "t1" }),
      authorize(P("owner"), "data:read", { tenantId: "t-other" }),
      authorize(P("owner"), "nope", { tenantId: "t1" }),
      authorize(P("owner"), "data:read", { tenantId: 5 }),
    ];
    for (const d of denials) expect(d).toMatchObject({ ok: false, error: { code: "FORBIDDEN", message: "دسترسی مجاز نیست.", retryable: false } });
    expect(new Set(denials.map((d) => JSON.stringify(d))).size).toBe(1);
  });
  it("principal یخ‌زده است", () => expect(Object.isFrozen(P("member"))).toBe(true));

  describe("buildPrincipal", () => {
    const m = { userId: "u1", tenantId: "t1", role: "admin", active: true };
    it("عضویتِ سالم", () => expect(buildPrincipal("u1", "t1", m)).toEqual({ ok: true, value: { userId: "u1", tenantId: "t1", role: "admin" } }));
    it.each([
      ["غیرفعال", { ...m, active: false }], ["active رشته", { ...m, active: "true" }], ["active ۱", { ...m, active: 1 }], ["کاربرِ دیگر", { ...m, userId: "u2" }], ["مستأجرِ دیگر", { ...m, tenantId: "t2" }],
      ["نقشِ ناشناخته", { ...m, role: "root" }], ["نقش تهی", { ...m, role: undefined }], ["نقش عدد", { ...m, role: 1 }], ["null", null], ["undefined", undefined], ["رشته", "x"], ["عدد", 5],
    ])("%s ⇒ FORBIDDEN", (_n, raw) => expect(buildPrincipal("u1", "t1", raw)).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } }));
    it("شناسهٔ نامعتبرِ ورودی ⇒ FORBIDDEN", () => {
      expect(buildPrincipal("", "t1", m).ok).toBe(false);
      expect(buildPrincipal("u1", "t 1", { ...m, tenantId: "t 1" }).ok).toBe(false);
    });
    it("نقشِ ارثیِ پروتوتایپ پذیرفته نمی‌شود", () => {
      expect(buildPrincipal("u1", "t1", { ...m, role: "constructor" }).ok).toBe(false);
      expect(buildPrincipal("u1", "t1", Object.create({ userId: "u1", tenantId: "t1", role: "owner", active: true })).ok).toBe(false);
    });
  });
  it("ID_RE", () => {
    for (const ok of ["a", "A_b-9", "u_" + "f".repeat(32), "x".repeat(64)]) expect(ID_RE.test(ok)).toBe(true);
    for (const bad of ["", "a b", "a.b", "a/b", "x".repeat(65), "ا", "a\n", "\na"]) expect(ID_RE.test(bad), JSON.stringify(bad)).toBe(false);
  });
});
