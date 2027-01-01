/** @jest-environment node */
import { buildReminderEmail } from "@/lib/email/reminder";
import { verifyToken } from "@/lib/hmac";

const SECRET = "test-secret-32-bytes-base64-abcdefg";
const NOW = 1_700_000_000_000;

describe("buildReminderEmail", () => {
  let nowSpy: jest.SpyInstance;

  beforeEach(() => {
    nowSpy = jest.spyOn(Date, "now").mockReturnValue(NOW);
  });

  afterEach(() => {
    nowSpy.mockRestore();
  });

  const baseInput = {
    playerName: "Jordan",
    playerId: "player-123",
    gameId: "game-456",
    gameDateText: "Monday, April 20",
    baseUrl: "https://oldmanhoops.test",
    hmacSecret: SECRET,
    now: NOW,
  };

  it("states the link expiry as a local wall-clock time", () => {
    // 2026-06-15 08:00 EDT anchor -> tokens expire 16:00 EDT.
    const anchor = Date.parse("2026-06-15T12:00:00Z");
    const email = buildReminderEmail({ ...baseInput, now: anchor });
    expect(email.html).toContain("Links expire at 4:00 PM EDT.");
  });

  it("returns a subject mentioning today's date", () => {
    const email = buildReminderEmail(baseInput);
    expect(email.subject).toMatch(/old ?man ?hoops/i);
    expect(email.subject).toMatch(/playing/i);
  });

  it("embeds three RSVP links with valid HMAC tokens", () => {
    const email = buildReminderEmail(baseInput);
    const hrefs = [...email.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    const rsvpHrefs = hrefs.filter((h) => h.includes("/api/rsvp"));
    expect(rsvpHrefs).toHaveLength(3);

    for (const status of ["in", "out", "maybe"] as const) {
      const link = rsvpHrefs.find((h) => h.includes(`status=${status}`));
      expect(link).toBeDefined();
      const url = new URL(link!);
      expect(url.origin).toBe("https://oldmanhoops.test");
      expect(url.pathname).toBe("/api/rsvp");
      expect(url.searchParams.get("player_id")).toBe("player-123");
      expect(url.searchParams.get("game_id")).toBe("game-456");
      expect(url.searchParams.get("status")).toBe(status);
      const token = url.searchParams.get("token")!;
      const v = verifyToken(token, SECRET);
      expect(v.ok).toBe(true);
      if (v.ok) {
        expect(v.payload.purpose).toBe("rsvp");
        if (v.payload.purpose === "rsvp") {
          expect(v.payload.player_id).toBe("player-123");
          expect(v.payload.game_id).toBe("game-456");
          expect(v.payload.status).toBe(status);
          expect(v.payload.expires_at).toBe(NOW + 8 * 60 * 60 * 1000);
        }
      }
    }
  });

  it("explains what each choice means", () => {
    const { html } = buildReminderEmail(baseInput);
    expect(html).toContain("I&#39;ll play if we get enough");
    expect(html).toContain("Don&#39;t know yet if I can make it");
    expect(html).toContain("Can&#39;t make it");
  });

  it("embeds a passive login link to /api/auth/peek with a valid login token", () => {
    const email = buildReminderEmail(baseInput);
    expect(email.html).toContain("Just see who's playing");

    const hrefs = [...email.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    const peekHrefs = hrefs.filter((h) => h.includes("/api/auth/peek"));
    expect(peekHrefs).toHaveLength(1);

    const url = new URL(peekHrefs[0]);
    expect(url.origin).toBe("https://oldmanhoops.test");
    expect(url.pathname).toBe("/api/auth/peek");

    const token = url.searchParams.get("token")!;
    const v = verifyToken(token, SECRET);
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.payload.purpose).toBe("login");
      expect(v.payload.player_id).toBe("player-123");
      expect(v.payload.expires_at).toBe(NOW + 8 * 60 * 60 * 1000);
    }
  });

  it("ends with a single Ko-fi link, after the RSVP and peek links", () => {
    const { html } = buildReminderEmail(baseInput);
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs.filter((h) => h.includes("ko-fi.com"))).toEqual(["https://ko-fi.com/oldmanhoops"]);
    expect(hrefs.at(-1)).toBe("https://ko-fi.com/oldmanhoops");
    expect(html).toContain("Help keep Old Man Hoops running");
    expect(html).toContain("💵");
  });

  it("greets the player by name", () => {
    const email = buildReminderEmail(baseInput);
    expect(email.html).toContain("Jordan");
  });

  it("falls back gracefully when name is empty", () => {
    const email = buildReminderEmail({ ...baseInput, playerName: "" });
    expect(email.html).toMatch(/old ?man ?hoops/i);
  });

  it("escapes HTML in player name and game date", () => {
    const email = buildReminderEmail({
      ...baseInput,
      playerName: `Evil <script>alert(1)</script>`,
      gameDateText: `Saturday & "Sunday"`,
    });
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;");
    expect(email.html).toContain("Saturday &amp;");
    expect(email.html).toContain("&quot;Sunday&quot;");
  });
});
