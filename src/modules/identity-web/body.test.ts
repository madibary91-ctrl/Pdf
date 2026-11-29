import { describe, expect, it } from "vitest";
import { readJsonBody } from "./body";
import { countingStream, enc, fakeRequest, postJson } from "./test-kit";

describe("readJsonBody · خواندنِ بدنه با سقفِ بایتِ واقعی", () => {
  it("شیءِ JSON معتبر را پارس می‌کند", async () => {
    expect(await readJsonBody(postJson('{"phone":"09120000000"}'), 1024)).toEqual({ ok: true, body: { phone: "09120000000" } });
  });

  it("بدنهٔ تهی/نبودِ بدنه ⇒ malformed", async () => {
    expect(await readJsonBody(postJson(""), 1024)).toEqual({ ok: false, reason: "malformed" });
    expect(await readJsonBody(fakeRequest({ body: null }), 1024)).toEqual({ ok: false, reason: "malformed" });
  });

  it("دقیقاً سقف می‌گذرد و یک بایت بیشتر ⇒ too-large", async () => {
    const mk = (n: number): string => JSON.stringify({ a: "x".repeat(n) }); // پوشش `{"a":""}` = ۸ بایت
    const body128 = mk(120);
    expect(enc(body128).byteLength).toBe(128);
    expect((await readJsonBody(postJson(body128), 128)).ok).toBe(true);
    const body129 = mk(121);
    expect(enc(body129).byteLength).toBe(129);
    expect(await readJsonBody(postJson(body129), 128)).toEqual({ ok: false, reason: "too-large" });
  });

  it("Content-Length بزرگ‌تر از سقف ⇒ ردِ زودهنگام بی‌هیچ خواندنِ جریان", async () => {
    const s = countingStream([enc("{}")]);
    const r = await readJsonBody(fakeRequest({ headers: { "content-length": "129" }, body: s.stream }), 128);
    expect(r).toEqual({ ok: false, reason: "too-large" });
    expect(s.reads()).toBe(0);
  });

  it("Content-Length دروغ (کوچک) یا نبودنش (chunked) سقف را دور نمی‌زند؛ جریان پس از عبور لغو می‌شود", async () => {
    for (const headers of [{ "content-length": "2" }, {}] as Record<string, string>[]) {
      const s = countingStream([enc('{"a":"'), enc("x".repeat(100)), enc("y".repeat(100)), enc('"}')]);
      const r = await readJsonBody(fakeRequest({ headers, body: s.stream }), 128);
      expect(r).toEqual({ ok: false, reason: "too-large" });
      expect(s.reads()).toBe(3); // سومین تکه سقف را شکست؛ تکهٔ چهارم هرگز خوانده نشد
      expect(s.cancelled()).toBe(true);
    }
  });

  it.each(["", "abc", "-1", "1e3", "1,2", " 5", "5 ", "0x10", "99999999999999999999"])("Content-Length بدشکل %j نادیده می‌شود و سقفِ جریان حاکم است", async (cl) => {
    const r = await readJsonBody(fakeRequest({ headers: { "content-length": cl }, body: countingStream([enc('{"a":1}')]).stream }), 128);
    expect(r).toEqual({ ok: true, body: { a: 1 } });
  });

  it("تکه‌های ریز بسیار: مجموع شمرده می‌شود نه اندازهٔ هر تکه", async () => {
    const chunks = Array.from({ length: 200 }, () => enc("1"));
    expect(await readJsonBody(fakeRequest({ body: countingStream([enc("["), ...chunks.slice(0, 100).flatMap((c) => [c, enc(",")]), enc("1]")]).stream }), 128)).toEqual({ ok: false, reason: "too-large" });
  });

  it("نویسهٔ چندبایتی که میانِ دو تکه شکسته می‌شود درست رمزگشایی می‌شود", async () => {
    const bytes = enc('{"a":"سلام"}');
    const cut = bytes.indexOf(0xd8) + 1; // وسطِ نخستین نویسهٔ دوبایتی
    const r = await readJsonBody(fakeRequest({ body: countingStream([bytes.slice(0, cut), bytes.slice(cut)]).stream }), 128);
    expect(r).toEqual({ ok: true, body: { a: "سلام" } });
  });

  it("UTF-8 نامعتبر ⇒ malformed (جایگزینی بی‌صدا با U+FFFD نیست)", async () => {
    expect(await readJsonBody(postJson(new Uint8Array([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d])), 128)).toEqual({ ok: false, reason: "malformed" });
    expect(await readJsonBody(postJson(new Uint8Array([0x22, 0xc0, 0xaf, 0x22])), 128)).toEqual({ ok: false, reason: "malformed" });
  });

  it("BOM ⇒ malformed (RFC 8259)", async () => {
    expect(await readJsonBody(postJson(new Uint8Array([0xef, 0xbb, 0xbf, ...enc("{}")])), 128)).toEqual({ ok: false, reason: "malformed" });
  });

  it.each(["{", "{'a':1}", "{a:1}", '{"a":1,}', "undefined", "NaN", "{}{}", "{} x", "\u0000{}", "// c\n{}"])("JSON بدشکل %j ⇒ malformed", async (t) => {
    expect(await readJsonBody(postJson(t), 128)).toEqual({ ok: false, reason: "malformed" });
  });

  it("مقدارهای غیرشیء پارس می‌شوند (رد کردنشان کارِ هسته است) — null و آرایه و رشته", async () => {
    expect(await readJsonBody(postJson("null"), 128)).toEqual({ ok: true, body: null });
    expect(await readJsonBody(postJson("[1]"), 128)).toEqual({ ok: true, body: [1] });
    expect(await readJsonBody(postJson('"x"'), 128)).toEqual({ ok: true, body: "x" });
  });

  it("کلیدِ __proto__ در JSON ویژگیِ خودی می‌شود نه تغییرِ پروتوتایپ", async () => {
    const r = await readJsonBody(postJson('{"__proto__":{"polluted":true},"phone":"1"}'), 256);
    expect(r.ok).toBe(true);
    const b = (r as { body: Record<string, unknown> }).body;
    expect(Object.getPrototypeOf(b)).toBe(Object.prototype);
    expect(Object.keys(b)).toEqual(["__proto__", "phone"]);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it("خطا میانِ جریان ⇒ unreadable (بی‌پرتاب، بی‌متن)", async () => {
    let sent = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        if (!sent) {
          sent = true;
          c.enqueue(enc('{"a"'));
        } else c.error(new Error("SECRET-socket-reset"));
      },
    });
    const r = await readJsonBody(fakeRequest({ body: stream }), 128);
    expect(r).toEqual({ ok: false, reason: "unreadable" });
    expect(JSON.stringify(r)).not.toContain("SECRET");
  });

  it("تکهٔ غیربایتی ⇒ unreadable", async () => {
    expect(await readJsonBody(fakeRequest({ body: countingStream(["{}"]).stream }), 128)).toEqual({ ok: false, reason: "unreadable" });
  });

  it("بدنهٔ ازپیش‌مصرف‌شده ⇒ unreadable", async () => {
    const req = postJson("{}");
    await req.text();
    expect(await readJsonBody(req, 128)).toEqual({ ok: false, reason: "unreadable" });
  });

  it("درخواستِ بدشکل/سرایندِ پرتاب‌کننده هرگز نمی‌پرتابد", async () => {
    const bad = { headers: { get: () => { throw new Error("boom"); } }, body: countingStream([enc("{}")]).stream } as unknown as Request;
    expect(await readJsonBody(bad, 128)).toEqual({ ok: true, body: {} });
    for (const junk of [null, undefined, 1, "x", {}, { headers: null }] as unknown[]) {
      const r = await readJsonBody(junk as Request, 128);
      expect(r.ok).toBe(false);
    }
  });

  it("پس از پایان قفلِ خواننده آزاد می‌شود (جریان قفل نمی‌ماند)", async () => {
    const s = countingStream([enc("{}")]);
    await readJsonBody(fakeRequest({ body: s.stream }), 128);
    expect(s.stream.locked).toBe(false);
  });
});
