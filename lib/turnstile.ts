// Server-side Cloudflare Turnstile verification.
// Supabase's own captcha setting does not cover auth.admin.inviteUserByEmail,
// so routes that send invite emails must verify the token themselves.

export const SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

// Hostnames a production token may have been issued on. Tokens from other hosts
// (including *.vercel.app deployment URLs) are rejected when real keys are used.
export const TURNSTILE_HOSTNAMES: readonly string[] = [
  "www.oldmanhoops.net",
  "oldmanhoops.net",
];

const TIMEOUT_MS = 5000;

// Cloudflare's dummy secrets (1x… always passes, 2x… always fails,
// 3x… "token already spent"). They return hostname "example.com" and no action.
const TEST_SECRET_PATTERN = /^[123]x0+AA$/;

export function isTestSecret(secret: string): boolean {
  return TEST_SECRET_PATTERN.test(secret);
}

// Cloudflare's dummy site keys (…AA visible, …BB invisible, …CC forced challenge).
const TEST_SITE_KEY_PATTERN = /^[123]x0+(AA|BB|CC)$/;

export function isTestSiteKey(siteKey: string): boolean {
  return TEST_SITE_KEY_PATTERN.test(siteKey);
}

export type TurnstileResult = { ok: true } | { ok: false; reason: string };

interface SiteverifyResponse {
  success?: boolean;
  action?: string;
  hostname?: string;
  "error-codes"?: string[];
}

export interface VerifyTurnstileOptions {
  secret: string;
  expectedAction: string;
  remoteIp?: string;
  fetchImpl?: typeof fetch;
}

function fail(reason: string, detail?: unknown): TurnstileResult {
  console.error(`Turnstile verification failed: ${reason}`, detail ?? "");
  return { ok: false, reason };
}

export async function verifyTurnstile(
  token: string,
  { secret, expectedAction, remoteIp, fetchImpl = fetch }: VerifyTurnstileOptions
): Promise<TurnstileResult> {
  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp) body.set("remoteip", remoteIp);

  let res: Response;
  try {
    res = await fetchImpl(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    return fail("siteverify request error", err);
  }

  if (!res.ok) {
    return fail(`siteverify HTTP ${res.status}`);
  }

  let data: SiteverifyResponse;
  try {
    data = (await res.json()) as SiteverifyResponse;
  } catch (err) {
    return fail("siteverify returned invalid JSON", err);
  }

  if (data.success !== true) {
    return fail("token rejected", data["error-codes"]);
  }

  // Test secrets omit action and report hostname "example.com"; the decision to
  // skip is based on the configured secret, never on the response.
  if (!isTestSecret(secret)) {
    if (data.action !== expectedAction) {
      return fail(`action mismatch (got ${String(data.action)})`);
    }
    if (!data.hostname || !TURNSTILE_HOSTNAMES.includes(data.hostname)) {
      return fail(`hostname mismatch (got ${String(data.hostname)})`);
    }
  }

  return { ok: true };
}

// First hop of x-forwarded-for (set by Vercel), if present.
export function clientIp(request: Request): string | undefined {
  const xff = request.headers.get("x-forwarded-for");
  const first = xff?.split(",")[0]?.trim();
  return first || undefined;
}
