/** @jest-environment node */
import { createClient } from "@supabase/supabase-js";

// The route is loaded through jest.isolateModules, which re-runs mock factories
// in a fresh registry. A forwarding factory keeps every copy pointed at this
// one jest.fn so tests can control it.
const mockVerifyTurnstile = jest.fn();
jest.mock("@/lib/turnstile", () => {
  const real = jest.requireActual<typeof import("@/lib/turnstile")>("@/lib/turnstile");
  return {
    ...real,
    verifyTurnstile: (...args: Parameters<typeof real.verifyTurnstile>) =>
      mockVerifyTurnstile(...args),
  };
});

const TOKEN = "test-turnstile-token";

// Adds a Turnstile token unless the body already sets the key (even to undefined).
function makeRequest(body: Record<string, unknown>) {
  const withToken = "turnstileToken" in body ? body : { ...body, turnstileToken: TOKEN };
  return new Request("http://localhost/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.9, 10.0.0.1" },
    body: JSON.stringify(withToken),
  });
}

async function userExists(email: string): Promise<boolean> {
  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
  // Page through everyone: the local DB accumulates test users across runs.
  const perPage = 1000;
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    if (data.users.some((u) => u.email === email)) return true;
    if (data.users.length < perPage) return false;
  }
}

beforeEach(() => {
  mockVerifyTurnstile.mockReset();
  mockVerifyTurnstile.mockResolvedValue({ ok: true });
});

type RouteModule = typeof import("@/app/api/auth/signup/route");

function loadRouteWithEnv(envPatch: Record<string, string | undefined>): RouteModule {
  const originalEnv = { ...process.env };
  for (const [k, v] of Object.entries(envPatch)) {
    if (v === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = v;
    }
  }
  let mod!: RouteModule;
  jest.isolateModules(() => {
    mod = require("@/app/api/auth/signup/route");
  });
  process.env = originalEnv;
  return mod;
}

describe("POST /api/auth/signup (enabled mode)", () => {
  const SIGNUP_CODE = "test-code-must-match-env";
  let POST: RouteModule["POST"];

  beforeAll(() => {
    ({ POST } = loadRouteWithEnv({
      SIGNUP_CODE_REQUIRED: "true",
      SIGNUP_CODE,
    }));
  });

  it("verifies the token with the signup action and client IP", async () => {
    await POST(makeRequest({ email: "verify-args@example.com", name: "X", code: "wrong" }));
    expect(mockVerifyTurnstile).toHaveBeenCalledWith(
      TOKEN,
      expect.objectContaining({ expectedAction: "signup", remoteIp: "203.0.113.9" })
    );
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["non-string", 12345],
    ["oversized", "x".repeat(2049)],
  ])("rejects a %s Turnstile token with 400 and creates no user", async (_label, token) => {
    const email = `no-token-${Date.now()}-${Math.random()}@example.com`;
    const res = await POST(
      makeRequest({ email, name: "X", code: SIGNUP_CODE, turnstileToken: token })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/bot check/i);
    expect(mockVerifyTurnstile).not.toHaveBeenCalled();
    expect(await userExists(email)).toBe(false);
  });

  it("rejects a token that fails verification with 403 and creates no user", async () => {
    mockVerifyTurnstile.mockResolvedValue({ ok: false, reason: "token rejected" });
    const email = `bad-token-${Date.now()}@example.com`;
    const res = await POST(makeRequest({ email, name: "X", code: SIGNUP_CODE }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/bot check/i);
    expect(await userExists(email)).toBe(false);
  });

  it("checks the bot token before the signup code (bad token + bad code -> 403)", async () => {
    mockVerifyTurnstile.mockResolvedValue({ ok: false, reason: "token rejected" });
    const res = await POST(
      makeRequest({ email: "order-test@example.com", name: "X", code: "wrong" })
    );
    expect(res.status).toBe(403);
  });

  it("rejects requests with a bad signup code", async () => {
    const res = await POST(
      makeRequest({ email: "bad-code-test@example.com", name: "X", code: "wrong" })
    );
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toMatch(/code/i);
  });

  it("rejects requests missing email", async () => {
    const res = await POST(makeRequest({ name: "X", code: SIGNUP_CODE }));
    expect(res.status).toBe(400);
  });

  it("accepts a valid signup and returns 200", async () => {
    const email = `signup-test-${Date.now()}@example.com`;
    const res = await POST(
      makeRequest({ email, name: "Signup Test", code: SIGNUP_CODE })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
  });

  it("rejects invalid phone format with 400", async () => {
    const res = await POST(
      makeRequest({
        email: `bad-phone-${Date.now()}@example.com`,
        name: "X",
        code: SIGNUP_CODE,
        phone: "not-a-phone",
      })
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/10.?15 digits/i);
  });

  it("accepts a valid phone and stores the normalized value on the player", async () => {
    // The signup route sets phone in user_metadata; the handle_new_user
    // trigger copies it into public.players.
    const { createClient: createSb } = await import("@supabase/supabase-js");
    const admin = createSb(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { autoRefreshToken: false, persistSession: false } }
    );

    const email = `signup-phone-${Date.now()}@example.com`;
    const res = await POST(
      makeRequest({
        email,
        name: "Phone Test",
        code: SIGNUP_CODE,
        phone: "(555) 123-4567",
      })
    );
    expect(res.status).toBe(200);

    // Look up the user, then the player row.
    const { data: list } = await admin.auth.admin.listUsers();
    const user = list.users.find((u) => u.email === email);
    expect(user).toBeTruthy(); // invited user should exist

    try {
      const { data: player, error } = await admin
        .from("players")
        .select("phone")
        .eq("id", user!.id)
        .single();
      expect(error).toBeNull();
      expect(player?.phone).toBe("5551234567");
    } finally {
      await admin.auth.admin.deleteUser(user!.id);
    }
  });

  it("accepts a signup without phone (key absent)", async () => {
    const email = `signup-no-phone-${Date.now()}@example.com`;
    const res = await POST(
      makeRequest({ email, name: "No Phone", code: SIGNUP_CODE })
    );
    expect(res.status).toBe(200);
  });
});

describe("POST /api/auth/signup (disabled mode)", () => {
  let POST: RouteModule["POST"];

  beforeAll(() => {
    ({ POST } = loadRouteWithEnv({
      SIGNUP_CODE_REQUIRED: undefined,
      SIGNUP_CODE: undefined,
    }));
  });

  it("accepts a signup with no code field", async () => {
    const email = `open-signup-${Date.now()}@example.com`;
    const res = await POST(makeRequest({ email, name: "Open Signup" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
  });

  it("ignores an incorrect code (does not reject)", async () => {
    const email = `open-signup-ignore-${Date.now()}@example.com`;
    const res = await POST(
      makeRequest({ email, name: "Open Signup", code: "wrong-but-ignored" })
    );
    expect(res.status).toBe(200);
  });

  it("rejects requests missing email", async () => {
    const res = await POST(makeRequest({ name: "X" }));
    expect(res.status).toBe(400);
  });

  it("rejects a token that fails verification with 403", async () => {
    mockVerifyTurnstile.mockResolvedValue({ ok: false, reason: "token rejected" });
    const email = `open-bad-token-${Date.now()}@example.com`;
    const res = await POST(makeRequest({ email, name: "X" }));
    expect(res.status).toBe(403);
    expect(await userExists(email)).toBe(false);
  });
});
