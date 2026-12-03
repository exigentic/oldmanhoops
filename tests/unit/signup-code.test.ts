import { validateSignupCode } from "@/lib/signup-code";

describe("validateSignupCode", () => {
  it("returns true for matching code", () => {
    expect(validateSignupCode("abc123", "abc123")).toBe(true);
  });

  it("returns false for non-matching code", () => {
    expect(validateSignupCode("abc123", "xyz789")).toBe(false);
  });

  it("returns false for a submitted code of different length", () => {
    expect(validateSignupCode("abc123", "abc")).toBe(false);
  });

  it("returns false for empty submitted code", () => {
    expect(validateSignupCode("abc123", "")).toBe(false);
  });

  it("ignores case", () => {
    expect(validateSignupCode("abc123", "ABC123")).toBe(true);
    expect(validateSignupCode("HoopsCode", "hoopscode")).toBe(true);
  });

  it("ignores surrounding whitespace", () => {
    expect(validateSignupCode("abc123", "  abc123\n")).toBe(true);
  });

  it("returns false instead of throwing when character counts match but byte lengths differ", () => {
    expect(() => validateSignupCode("abcde", "abcd\u00e9")).not.toThrow();
    expect(validateSignupCode("abcde", "abcd\u00e9")).toBe(false);
  });

  it("matches composed and decomposed forms of the same character", () => {
    expect(validateSignupCode("caf\u00e9", "cafe\u0301")).toBe(true);
  });

  it("folds case for non-ASCII letters", () => {
    expect(validateSignupCode("stra\u00dfe", "STRASSE")).toBe(true);
    expect(validateSignupCode("\u039f\u0394\u039f\u03a3", "\u03bf\u03b4\u03bf\u03c2")).toBe(true);
  });
});
