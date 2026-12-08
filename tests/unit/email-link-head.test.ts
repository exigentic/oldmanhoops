/** @jest-environment node */
// Mail security scanners (VirusTotal and others) probe email links with HEAD.
// Without an explicit HEAD export, Next.js answers HEAD by running the GET
// handler, which records an RSVP and mints a login session. The explicit
// HEAD exports must stay side-effect free. Routing of real HEAD requests is
// covered end to end in tests/e2e/rsvp-from-email.spec.ts.

const establishEmailSessionMock = jest.fn();
const createAdminClientMock = jest.fn();
const createServerClientMock = jest.fn();

jest.mock("@/lib/auth/email-session", () => ({
  establishEmailSession: (...args: unknown[]) => establishEmailSessionMock(...args),
}));

jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: (...args: unknown[]) => createAdminClientMock(...args),
}));

jest.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createServerClientMock(...args),
}));

import { HEAD as rsvpHead } from "@/app/api/rsvp/route";
import { HEAD as peekHead } from "@/app/api/auth/peek/route";
import { HEAD as confirmHead } from "@/app/auth/confirm/route";

beforeEach(() => {
  establishEmailSessionMock.mockReset();
  createAdminClientMock.mockReset();
  createServerClientMock.mockReset();
});

describe.each([
  ["/api/rsvp", rsvpHead],
  ["/api/auth/peek", peekHead],
  ["/auth/confirm", confirmHead],
])("HEAD %s", (_path, head) => {
  it("returns 204 with no body, no redirect, no cookies, and no side effects", async () => {
    const res = head();

    expect(res.status).toBe(204);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.text()).toBe("");
    expect(createAdminClientMock).not.toHaveBeenCalled();
    expect(createServerClientMock).not.toHaveBeenCalled();
    expect(establishEmailSessionMock).not.toHaveBeenCalled();
  });
});
