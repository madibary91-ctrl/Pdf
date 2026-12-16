/** اجازهٔ importِ عمیقِ ریشهٔ ترکیبِ I/O (ADR-0112) باید باریک بماند: یک فایل، یک مسیر، بی‌wildcard. */
import { describe, expect, it } from "vitest";
import { checkBoundaries, COMPOSITION_ROOT_DEEP_IMPORTS } from "./boundaries";
import { MODULES } from "../src/modules/registry";

const run = (path: string, spec: string) => checkBoundaries([{ path, content: `import { x } from "${spec}";` }], MODULES).map((v) => v.rule);

describe("COMPOSITION_ROOT_DEEP_IMPORTS", () => {
  it("جدول دقیقاً یک فایل و یک مسیر است و فریز شده", () => {
    expect(COMPOSITION_ROOT_DEEP_IMPORTS).toEqual({ "src/server/auth-root.ts": ["@/modules/identity/system"] });
    expect(Object.isFrozen(COMPOSITION_ROOT_DEEP_IMPORTS)).toBe(true);
    expect(Object.isFrozen(COMPOSITION_ROOT_DEEP_IMPORTS["src/server/auth-root.ts"])).toBe(true);
  });

  it("ریشهٔ ترکیب مسیرِ مجاز را می‌گیرد", () => {
    expect(run("src/server/auth-root.ts", "@/modules/identity/system")).toEqual([]);
    expect(run("src\\server\\auth-root.ts", "@/modules/identity/system")).toEqual([]);
  });

  it.each([
    ["مسیرِ عمیقِ دیگر از همان فایل", "src/server/auth-root.ts", "@/modules/identity/memory-store"],
    ["همان مسیر از فایلِ دیگرِ src/server", "src/server/auth.ts", "@/modules/identity/system"],
    ["همان مسیر از src/app", "src/app/api/auth/otp/route.ts", "@/modules/identity/system"],
    ["نامِ شبیه", "src/server/auth-root.ts.bak", "@/modules/identity/system"],
    ["ماژولِ دیگر", "src/server/auth-root.ts", "@/modules/identity-http/response"],
    ["مسیرِ زیرپوشه‌ای از مسیرِ مجاز", "src/server/auth-root.ts", "@/modules/identity/system/extra"],
    ["ویژگیِ prototype به‌عنوان نامِ فایل", "constructor", "@/modules/identity/system"],
  ])("%s ⇒ deep-import", (_n, path, spec) => {
    expect(run(path, spec)).toContain("deep-import");
  });
});
