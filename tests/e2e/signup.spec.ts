import { test, expect } from "./fixtures";

// E2E_STUB_TURNSTILE=1 replaces Cloudflare's client widget script with a stub
// that immediately issues Cloudflare's documented dummy token. The browser then
// needs no Cloudflare access, but server-side siteverify still calls Cloudflare,
// and the server must run with a test secret (1x...AA) to accept that token.
const STUB_TURNSTILE_JS = `
  window.turnstile = {
    render: function (el, opts) { setTimeout(function () { opts.callback("XXXX.DUMMY.TOKEN.XXXX"); }, 0); return "stub"; },
    reset: function () {},
    remove: function () {},
  };
`;

test("signup form accepts valid input and reveals OTP step", async ({
  page,
}, testInfo) => {
  // Signup triggers a Supabase invite email; Supabase throttles auth emails
  // per-IP (~1/60s). Running this spec on both chromium and mobile back-to-back
  // trips the throttle. Keep it to one project.
  test.skip(
    testInfo.project.name !== "chromium",
    "signup only runs on chromium to avoid Supabase auth-email rate limit"
  );

  if (process.env.E2E_STUB_TURNSTILE === "1") {
    await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js*", (route) =>
      route.fulfill({ contentType: "application/javascript", body: STUB_TURNSTILE_JS })
    );
  }

  const signupCodeRequired = process.env.SIGNUP_CODE_REQUIRED === "true";
  const email = `e2e-signup-${Date.now()}@example.com`;

  if (signupCodeRequired) {
    const code = process.env.SIGNUP_CODE;
    expect(
      code,
      "SIGNUP_CODE must be set in .env.local when SIGNUP_CODE_REQUIRED=true"
    ).toBeTruthy();

    await page.goto(`/join?code=${code}`);
    await expect(page.getByLabel(/Access code/i)).toHaveValue(code!);
    await page.getByLabel(/^Name/i).fill("E2E Signup");
    await page.getByLabel(/^Email$/i).fill(email);
  } else {
    await page.goto("/join");
    await expect(page.getByLabel(/Access code/i)).toHaveCount(0);
    await page.getByLabel(/^Name/i).fill("E2E Signup");
    await page.getByLabel(/^Email$/i).fill(email);
  }

  // Submit stays disabled ("Verifying...") until Turnstile issues a token.
  await page.getByRole("button", { name: /Sign up/i }).click();

  // VerifyOtpForm replaces SignupForm on success
  await expect(page.getByText(/Check your email/i)).toBeVisible();
  await expect(page.getByLabel(/^Code$/i)).toBeVisible();
});
