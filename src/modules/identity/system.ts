/** تنها فایلی که به محیط (node:crypto، ساعتِ سیستم) دست می‌زند؛ بقیهٔ ماژول فقط پورت‌های تزریقی را می‌شناسد. */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Clock, CryptoPort } from "./types";

export const systemClock: Clock = Object.freeze({ now: () => Date.now() });

const HEX = /^[0-9a-f]*$/;
export function createNodeCrypto(): CryptoPort {
  return Object.freeze({
    randomBytes: (n: number) => new Uint8Array(randomBytes(n)),
    hmacSha256Hex: (key: string, message: string) => createHmac("sha256", key).update(message, "utf8").digest("hex"),
    sha256Hex: (message: string) => createHash("sha256").update(message, "utf8").digest("hex"),
    equalHex: (a: string, b: string) => {
      if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length || !HEX.test(a) || !HEX.test(b)) return false;
      return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
    },
  });
}
