import { timingSafeEqual } from "node:crypto";

function normalize(code: string): Buffer {
  return Buffer.from(code.trim().toLowerCase(), "utf8");
}

// Case-insensitive and whitespace-tolerant: codes are shared verbally and
// typed on phones that auto-capitalize. Length is compared on bytes, not
// characters, because timingSafeEqual throws on buffers of unequal length.
export function validateSignupCode(expected: string, submitted: string): boolean {
  const a = normalize(expected);
  const b = normalize(submitted);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
