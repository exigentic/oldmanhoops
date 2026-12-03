import { timingSafeEqual } from "node:crypto";

// NFKC unifies composed and decomposed forms. Upper- then lower-casing
// approximates Unicode case folding: "ß" becomes "ss", and Greek final
// sigma matches regular sigma.
function normalize(code: string): Buffer {
  const folded = code.trim().normalize("NFKC").toUpperCase().toLowerCase();
  return Buffer.from(folded, "utf8");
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
