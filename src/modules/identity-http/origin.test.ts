import { describe, expect, it } from "vitest";
import { checkOrigin, isJsonContentType, isSafeMethod } from "./origin";
import { ORIGIN } from "./test-kit";

const allowed = [ORIGIN, "https://app.example.test:8443"];
const run = (method: string, origin: string | null, secFetchSite: string | null = null) => checkOrigin({ method, origin, secFetchSite, allowed });

describe("identity-http · Origin", () => {
  it("فقط GET و HEAD امن‌اند؛ بقیه (حتی ناشناخته/حروفِ کوچک) ناامن", () => {
    expect(isSafeMethod("GET")).toBe(true);
    expect(isSafeMethod("HEAD")).toBe(true);
    for (const m of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE", "CONNECT", "get", "head", "Get", "", "PROPFIND", "GET "]) expect(isSafeMethod(m), m).toBe(false);
  });

  it("متدِ امن بی‌Origin هم پذیرفته می‌شود", () => {
    expect(run("GET", null)).toEqual({ ok: true });
    expect(run("HEAD", "https://evil.test")).toEqual({ ok: true });
  });

  it.each(["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "get"])("%s با مبدأِ مجاز پذیرفته می‌شود", (m) => {
    expect(run(m, ORIGIN)).toEqual({ ok: true });
    expect(run(m, "https://app.example.test:8443")).toEqual({ ok: true });
  });

  it("بی‌Origin یا تهی ⇒ missing-origin", () => {
    expect(run("POST", null)).toEqual({ ok: false, reason: "missing-origin" });
    expect(run("POST", "")).toEqual({ ok: false, reason: "missing-origin" });
  });

  it.each([
    "null",
    "https://evil.test",
    "https://app.example.test.evil.test",
    "https://evil.test/https://app.example.test",
    "http://app.example.test",
    "https://app.example.test:444",
    "https://APP.example.test",
    `${ORIGIN}/`,
    ` ${ORIGIN}`,
    `${ORIGIN}, https://evil.test`,
    `https://evil.test, ${ORIGIN}`,
    `${ORIGIN}\n`,
    "https://sub.app.example.test",
    "app.example.test",
    "*",
  ])("مبدأِ %j ⇒ origin-not-allowed", (o) => {
    expect(run("POST", o)).toEqual({ ok: false, reason: "origin-not-allowed" });
  });

  it("Sec-Fetch-Site: فقط same-origin؛ same-site/cross-site/none/ناشناخته رد حتی با Origin مجاز", () => {
    expect(run("POST", ORIGIN, "same-origin")).toEqual({ ok: true });
    for (const v of ["same-site", "cross-site", "none", "", "SAME-ORIGIN", "same-origin, cross-site"]) expect(run("POST", ORIGIN, v), v).toEqual({ ok: false, reason: "cross-site-fetch" });
  });

  it("Sec-Fetch-Site برای متدِ امن بی‌اثر است (ناوبریِ کاربر)", () => {
    expect(run("GET", null, "cross-site")).toEqual({ ok: true });
  });

  it("فهرستِ مجازِ تهی همه‌چیزِ ناامن را رد می‌کند", () => {
    expect(checkOrigin({ method: "POST", origin: ORIGIN, secFetchSite: null, allowed: [] })).toEqual({ ok: false, reason: "origin-not-allowed" });
  });

  it.each(["application/json", "application/json; charset=utf-8", "application/json;charset=UTF-8", "Application/JSON", 'application/json; charset="utf-8"', "application/json ;charset=utf-8".replace(" ;", ";")])("Content-Type مجاز: %j", (v) => {
    expect(isJsonContentType(v)).toBe(true);
  });

  it.each([null, "", "text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "application/jsonp", "application/json-patch+json", "application/json; charset=latin1", "application/json; boundary=x", "text/json", "application/json, text/plain", "application/json\n"])("Content-Type غیرمجاز: %j", (v) => {
    expect(isJsonContentType(v)).toBe(false);
  });
});
