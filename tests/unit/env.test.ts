const TEST_SECRET = "1x0000000000000000000000000000000AA";

describe("env", () => {
  const originalEnv = process.env;

  function setBaseRequired() {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:55321";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
    process.env.HMAC_SECRET = "hmac";
    process.env.CRON_SECRET = "cron";
    process.env.APP_TIMEZONE = "America/New_York";
    process.env.ADMIN_EMAIL = "admin@example.com";
    process.env.RESEND_API_KEY = "re_xxx";
    process.env.EMAIL_FROM = "Old Man Hoops <onboarding@resend.dev>";
    process.env.TURNSTILE_SITE_KEY = "1x00000000000000000000BB";
    process.env.TURNSTILE_SECRET_KEY = TEST_SECRET;
  }

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...originalEnv };
    delete process.env.SIGNUP_CODE;
    delete process.env.SIGNUP_CODE_REQUIRED;
    delete process.env.VERCEL_ENV;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("returns the value when an env var is set", () => {
    setBaseRequired();
    process.env.SIGNUP_CODE_REQUIRED = "true";
    process.env.SIGNUP_CODE = "test-code-123";
    const { env } = require("@/lib/env");
    expect(env.NEXT_PUBLIC_SUPABASE_URL).toBe("http://127.0.0.1:55321");
    expect(env.SIGNUP_CODE).toBe("test-code-123");
    expect(env.SIGNUP_CODE_REQUIRED).toBe(true);
    expect(env.EMAIL_FROM).toBe("Old Man Hoops <onboarding@resend.dev>");
  });

  it("throws when a required env var is missing", () => {
    setBaseRequired();
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    expect(() => require("@/lib/env")).toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
  });

  it("defaults SIGNUP_CODE_REQUIRED to false when unset", () => {
    setBaseRequired();
    const { env } = require("@/lib/env");
    expect(env.SIGNUP_CODE_REQUIRED).toBe(false);
    expect(env.SIGNUP_CODE).toBeUndefined();
  });

  it("treats SIGNUP_CODE_REQUIRED='false' as disabled", () => {
    setBaseRequired();
    process.env.SIGNUP_CODE_REQUIRED = "false";
    const { env } = require("@/lib/env");
    expect(env.SIGNUP_CODE_REQUIRED).toBe(false);
  });

  it("throws when SIGNUP_CODE_REQUIRED='true' and SIGNUP_CODE is missing", () => {
    setBaseRequired();
    process.env.SIGNUP_CODE_REQUIRED = "true";
    expect(() => require("@/lib/env")).toThrow(/SIGNUP_CODE/);
  });

  it("exposes Turnstile keys", () => {
    setBaseRequired();
    const { env } = require("@/lib/env");
    expect(env.TURNSTILE_SITE_KEY).toBe("1x00000000000000000000BB");
    expect(env.TURNSTILE_SECRET_KEY).toBe(TEST_SECRET);
  });

  it("throws when TURNSTILE_SECRET_KEY is missing", () => {
    setBaseRequired();
    delete process.env.TURNSTILE_SECRET_KEY;
    expect(() => require("@/lib/env")).toThrow(
      "Missing required env var: TURNSTILE_SECRET_KEY"
    );
  });

  it("throws when TURNSTILE_SITE_KEY is missing", () => {
    setBaseRequired();
    delete process.env.TURNSTILE_SITE_KEY;
    expect(() => require("@/lib/env")).toThrow(/TURNSTILE_SITE_KEY/);
  });

  it("refuses a Cloudflare test secret in Vercel production", () => {
    setBaseRequired();
    process.env.VERCEL_ENV = "production";
    process.env.TURNSTILE_SITE_KEY = "0x4AAAAAAAreal-site-key";
    expect(() => require("@/lib/env")).toThrow(/TURNSTILE_SECRET_KEY.*test/i);
  });

  it("allows a Cloudflare test secret in Vercel preview", () => {
    setBaseRequired();
    process.env.VERCEL_ENV = "preview";
    expect(() => require("@/lib/env")).not.toThrow();
  });

  it("refuses a Cloudflare test site key in Vercel production", () => {
    setBaseRequired();
    process.env.VERCEL_ENV = "production";
    process.env.TURNSTILE_SECRET_KEY = "0x4AAAAAAAreal-looking-secret";
    expect(() => require("@/lib/env")).toThrow(/TURNSTILE_SITE_KEY.*test/i);
  });

  it("allows real keys in Vercel production", () => {
    setBaseRequired();
    process.env.VERCEL_ENV = "production";
    process.env.TURNSTILE_SITE_KEY = "0x4AAAAAAAreal-site-key";
    process.env.TURNSTILE_SECRET_KEY = "0x4AAAAAAAreal-looking-secret";
    expect(() => require("@/lib/env")).not.toThrow();
  });
});
