/** @jest-environment node */
import {
  isTestSecret,
  isTestSiteKey,
  verifyTurnstile,
  TURNSTILE_HOSTNAMES,
  SITEVERIFY_URL,
} from "@/lib/turnstile";

const REAL_SECRET = "0x4AAAAAAAreal-looking-secret";
const PASS_SECRET = "1x0000000000000000000000000000000AA";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fetchReturning(body: unknown, status = 200): jest.Mock {
  return jest.fn().mockResolvedValue(jsonResponse(body, status));
}

describe("isTestSecret", () => {
  it.each([
    "1x0000000000000000000000000000000AA",
    "2x0000000000000000000000000000000AA",
    "3x0000000000000000000000000000000AA",
  ])("recognizes Cloudflare test secret %s", (s) => {
    expect(isTestSecret(s)).toBe(true);
  });

  it.each([REAL_SECRET, "", "1x000AA-but-not-really", "4x0000000000000000000000000000000AA"])(
    "does not treat %p as a test secret",
    (s) => {
      expect(isTestSecret(s)).toBe(false);
    }
  );
});

describe("isTestSiteKey", () => {
  it.each(["1x00000000000000000000AA", "1x00000000000000000000BB", "3x00000000000000000000FF".replace("FF", "AA")])(
    "recognizes Cloudflare test site key %s",
    (k) => expect(isTestSiteKey(k)).toBe(true)
  );

  it("does not treat a real site key as a test key", () => {
    expect(isTestSiteKey("0x4AAAAAAAreal-site-key")).toBe(false);
  });
});

describe("verifyTurnstile", () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  it("returns ok for a successful response with matching action and hostname", async () => {
    const fetchImpl = fetchReturning({
      success: true,
      action: "signup",
      hostname: TURNSTILE_HOSTNAMES[0],
    });
    const result = await verifyTurnstile("tok", {
      secret: REAL_SECRET,
      expectedAction: "signup",
      remoteIp: "203.0.113.5",
      fetchImpl,
    });
    expect(result).toEqual({ ok: true });

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(SITEVERIFY_URL);
    expect(init.method).toBe("POST");
    const params = new URLSearchParams(init.body as string);
    expect(params.get("secret")).toBe(REAL_SECRET);
    expect(params.get("response")).toBe("tok");
    expect(params.get("remoteip")).toBe("203.0.113.5");
  });

  it("omits remoteip when not provided", async () => {
    const fetchImpl = fetchReturning({
      success: true,
      action: "signup",
      hostname: TURNSTILE_HOSTNAMES[0],
    });
    await verifyTurnstile("tok", { secret: REAL_SECRET, expectedAction: "signup", fetchImpl });
    const params = new URLSearchParams(fetchImpl.mock.calls[0][1].body as string);
    expect(params.has("remoteip")).toBe(false);
  });

  it("fails when Cloudflare reports success: false", async () => {
    const fetchImpl = fetchReturning({ success: false, "error-codes": ["invalid-input-response"] });
    const result = await verifyTurnstile("tok", {
      secret: REAL_SECRET,
      expectedAction: "signup",
      fetchImpl,
    });
    expect(result.ok).toBe(false);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("fails on action mismatch with a real secret", async () => {
    const fetchImpl = fetchReturning({
      success: true,
      action: "login",
      hostname: TURNSTILE_HOSTNAMES[0],
    });
    const result = await verifyTurnstile("tok", {
      secret: REAL_SECRET,
      expectedAction: "signup",
      fetchImpl,
    });
    expect(result.ok).toBe(false);
  });

  it("fails on hostname mismatch with a real secret", async () => {
    const fetchImpl = fetchReturning({
      success: true,
      action: "signup",
      hostname: "evil.example.com",
    });
    const result = await verifyTurnstile("tok", {
      secret: REAL_SECRET,
      expectedAction: "signup",
      fetchImpl,
    });
    expect(result.ok).toBe(false);
  });

  it("fails on network error", async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new TypeError("fetch failed"));
    const result = await verifyTurnstile("tok", {
      secret: REAL_SECRET,
      expectedAction: "signup",
      fetchImpl,
    });
    expect(result.ok).toBe(false);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("fails on timeout", async () => {
    const fetchImpl = jest
      .fn()
      .mockRejectedValue(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
    const result = await verifyTurnstile("tok", {
      secret: REAL_SECRET,
      expectedAction: "signup",
      fetchImpl,
    });
    expect(result.ok).toBe(false);
  });

  it("passes an abort signal to fetch", async () => {
    const fetchImpl = fetchReturning({
      success: true,
      action: "signup",
      hostname: TURNSTILE_HOSTNAMES[0],
    });
    await verifyTurnstile("tok", { secret: REAL_SECRET, expectedAction: "signup", fetchImpl });
    expect(fetchImpl.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("fails on a non-200 response", async () => {
    const fetchImpl = fetchReturning({ success: true }, 500);
    const result = await verifyTurnstile("tok", {
      secret: REAL_SECRET,
      expectedAction: "signup",
      fetchImpl,
    });
    expect(result.ok).toBe(false);
  });

  it("skips action and hostname checks for a test secret", async () => {
    // Cloudflare test secrets return hostname "example.com" and omit action.
    const fetchImpl = fetchReturning({ success: true, hostname: "example.com" });
    const result = await verifyTurnstile("tok", {
      secret: PASS_SECRET,
      expectedAction: "signup",
      fetchImpl,
    });
    expect(result).toEqual({ ok: true });
  });

  it("still fails a test secret when Cloudflare reports success: false", async () => {
    const fetchImpl = fetchReturning({ success: false, "error-codes": ["invalid-input-response"] });
    const result = await verifyTurnstile("tok", {
      secret: "2x0000000000000000000000000000000AA",
      expectedAction: "signup",
      fetchImpl,
    });
    expect(result.ok).toBe(false);
  });
});
