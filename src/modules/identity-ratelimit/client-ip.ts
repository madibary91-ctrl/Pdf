/**
 * کلیدِ کلاینت از سرایندِ پروکسیِ **مورداعتماد** (ADR-0098). `Request`ِ وب نشانیِ سوکت ندارد، پس منبع باید صریح باشد:
 * - `{kind:"header", name}`: سرایندِ تک‌مقداریِ ساخته‌شدهٔ پلتفرم/پروکسی (مثلاً `x-real-ip`)؛ کاماگذار/چندمقداری ⇒ `null`.
 * - `{kind:"forwarded-for", trustedProxies:N}`: عضوِ N‌امِ **از راست** در `x-forwarded-for` (چپ‌ترین‌ها را مهاجم می‌نویسد)؛
 *   کمتر از N عضو ⇒ `null`.
 * هر چیزِ نامعتبر (پورت، براکت، zone، صفر پیشرو، کاراکترِ اضافه) ⇒ `null` (شکست‌بسته؛ حدس نمی‌زند). خروجیِ نرمال:
 * IPv4 ← `v4:a.b.c.d`؛ IPv4-mapped ← همان `v4:`؛ IPv6 ← پیشوندِ /64 به‌صورتِ `v6:g0:g1:g2:g3` (مهاجم کلِ /64 را دارد).
 */
import type { HeaderReader, Result } from "./types";

const NAME_RE = /^[a-z][a-z0-9-]{0,63}$/;
const FORBIDDEN_SINGLE = new Set(["x-forwarded-for", "forwarded", "via"]);
const TRUSTED = Object.freeze({ min: 1, max: 8 });
const HEADER_MAX = 2048;

export type ClientIpSource =
  | Readonly<{ kind: "header"; name: string }>
  | Readonly<{ kind: "forwarded-for"; trustedProxies: number }>;

function parseV4(t: string): number[] | null {
  const parts = t.split(".");
  if (parts.length !== 4) return null;
  const out: number[] = [];
  for (const p of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    out.push(n);
  }
  return out;
}

function parseV6(t: string): number[] | null {
  if (!/^[0-9a-fA-F:.]+$/.test(t) || t.includes(":::")) return null;
  const halves = t.split("::");
  if (halves.length > 2) return null;
  const toGroups = (s: string, allowV4: boolean): number[] | null => {
    if (s === "") return [];
    const out: number[] = [];
    const items = s.split(":");
    for (let i = 0; i < items.length; i++) {
      const it = items[i] as string;
      if (it.includes(".")) {
        if (!allowV4 || i !== items.length - 1) return null;
        const v4 = parseV4(it);
        if (v4 === null) return null;
        out.push(((v4[0] as number) << 8) | (v4[1] as number), ((v4[2] as number) << 8) | (v4[3] as number));
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(it)) return null;
        out.push(parseInt(it, 16));
      }
    }
    return out;
  };
  if (halves.length === 1) {
    const g = toGroups(t, true);
    return g !== null && g.length === 8 ? g : null;
  }
  const head = toGroups(halves[0] as string, false);
  const tail = toGroups(halves[1] as string, true);
  if (head === null || tail === null || head.length + tail.length > 7) return null;
  return [...head, ...new Array<number>(8 - head.length - tail.length).fill(0), ...tail];
}

/** نرمال‌سازیِ یک نشانیِ IP؛ نامعتبر ⇒ `null`. */
export function normalizeIp(text: unknown): string | null {
  if (typeof text !== "string" || text.length === 0 || text.length > 64) return null;
  const v4 = parseV4(text);
  if (v4 !== null) return `v4:${v4.join(".")}`;
  const g = parseV6(text);
  if (g === null) return null;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return `v4:${(g[6] as number) >> 8}.${(g[6] as number) & 255}.${(g[7] as number) >> 8}.${(g[7] as number) & 255}`;
  }
  return `v6:${g.slice(0, 4).map((x) => x.toString(16)).join(":")}`;
}

export function createClientIpResolver(source: ClientIpSource): Result<(headers: HeaderReader) => string | null> {
  const s = source as unknown as Record<string, unknown> | null;
  const issues: string[] = [];
  if (typeof s !== "object" || s === null) return { ok: false, issues: ["source: شیء نیست"] };
  const allowed = s["kind"] === "header" ? ["kind", "name"] : s["kind"] === "forwarded-for" ? ["kind", "trustedProxies"] : [];
  if (allowed.length === 0) issues.push("source.kind: header یا forwarded-for");
  for (const k of Object.keys(s)) if (allowed.length > 0 && !allowed.includes(k)) issues.push("source: کلیدِ ناشناخته");
  if (s["kind"] === "header") {
    const n = s["name"];
    if (typeof n !== "string" || !NAME_RE.test(n)) issues.push("source.name: نامِ سرایندِ کوچک‌حرف");
    else if (FORBIDDEN_SINGLE.has(n)) issues.push("source.name: سرایندِ فهرستی در kind=header ممنوع است (از forwarded-for استفاده کنید)");
  }
  if (s["kind"] === "forwarded-for") {
    const n = s["trustedProxies"];
    if (!(typeof n === "number" && Number.isSafeInteger(n) && n >= TRUSTED.min && n <= TRUSTED.max)) issues.push(`source.trustedProxies: ${TRUSTED.min}..${TRUSTED.max}`);
  }
  if (issues.length > 0) return { ok: false, issues: Object.freeze(issues) };

  const read = (headers: HeaderReader, name: string): string | null => {
    try {
      const v = headers.get(name);
      return typeof v === "string" && v.length <= HEADER_MAX ? v : null;
    } catch {
      return null;
    }
  };
  const fn =
    s["kind"] === "header"
      ? (headers: HeaderReader): string | null => {
          const v = read(headers, s["name"] as string);
          return v === null ? null : normalizeIp(v.trim());
        }
      : (headers: HeaderReader): string | null => {
          const v = read(headers, "x-forwarded-for");
          if (v === null) return null;
          const parts = v.split(",");
          const n = s["trustedProxies"] as number;
          if (parts.length < n) return null;
          return normalizeIp((parts[parts.length - n] as string).trim());
        };
  return { ok: true, value: Object.freeze(fn) };
}
