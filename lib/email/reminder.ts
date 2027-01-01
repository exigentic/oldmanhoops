import { signToken, type RsvpStatus } from "@/lib/hmac";
import { formatLocalTime } from "@/lib/date";
import { RSVP_HINTS } from "@/lib/rsvp-copy";
import { SUPPORT_EMOJI, SUPPORT_TEXT, SUPPORT_URL } from "@/lib/support";

const EIGHT_HOURS_MS = 8 * 60 * 60 * 1000;
const STATUSES: RsvpStatus[] = ["in", "out", "maybe"];

const LABELS: Record<RsvpStatus, { label: string; bg: string }> = {
  in: { label: "I'm In", bg: "#065f46" },
  out: { label: "I'm Out", bg: "#991b1b" },
  maybe: { label: "Maybe", bg: "#854d0e" },
};

interface ReminderInput {
  playerName: string;
  playerId: string;
  gameId: string;
  gameDateText: string;
  baseUrl: string;
  hmacSecret: string;
  now?: number;
}

interface Email {
  subject: string;
  html: string;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildLink(
  base: string,
  playerId: string,
  gameId: string,
  status: RsvpStatus,
  token: string
): string {
  const u = new URL("/api/rsvp", base);
  u.searchParams.set("token", token);
  u.searchParams.set("status", status);
  u.searchParams.set("player_id", playerId);
  u.searchParams.set("game_id", gameId);
  return u.toString();
}

function buildPeekLink(base: string, token: string): string {
  const u = new URL("/api/auth/peek", base);
  u.searchParams.set("token", token);
  return u.toString();
}

function choice(href: string, label: string, bg: string, hint: string): string {
  return `
    <div style="margin:0 0 16px;">
      <a href="${href}"
         style="display:block;padding:12px 24px;
                border-radius:8px;background:${bg};color:#fff;
                font-weight:600;text-decoration:none;font-family:system-ui,sans-serif;">
        ${escapeHtml(label)}
      </a>
      <div style="margin:4px 0 0;font-size:14px;color:#555;">${escapeHtml(hint)}</div>
    </div>`;
}

export function buildReminderEmail(input: ReminderInput): Email {
  const now = input.now ?? Date.now();
  const expires = now + EIGHT_HOURS_MS;

  const choices = STATUSES.map((status) => {
    const token = signToken(
      { purpose: "rsvp", player_id: input.playerId, game_id: input.gameId, status, expires_at: expires },
      input.hmacSecret
    );
    const href = buildLink(input.baseUrl, input.playerId, input.gameId, status, token);
    const { label, bg } = LABELS[status];
    return choice(href, label, bg, RSVP_HINTS[status]);
  }).join("\n");

  const peekToken = signToken(
    { purpose: "login", player_id: input.playerId, expires_at: expires },
    input.hmacSecret
  );
  const peekUrl = buildPeekLink(input.baseUrl, peekToken);

  const greeting = input.playerName
    ? `Hey ${escapeHtml(input.playerName)},`
    : "Hey,";

  const safeDate = escapeHtml(input.gameDateText);
  const safeBase = escapeHtml(input.baseUrl);

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f5f5f5;font-family:system-ui,sans-serif;color:#111;">
    <div style="max-width:480px;margin:0 auto;background:#fff;border-radius:12px;padding:24px;">
      <h1 style="margin:0 0 8px;font-size:20px;color:#4338ca;">Old Man Hoops</h1>
      <p style="margin:0 0 16px;color:#555;">${safeDate} — noon at One Athletics.</p>
      <p style="margin:0 0 16px;">${greeting}</p>
      <p style="margin:0 0 20px;">Are you playing today?</p>
      <div style="text-align:center;">
        ${choices}
      </div>
      <p style="margin:16px 0 0;text-align:center;">
        <a href="${peekUrl}"
           style="color:#888;font-size:14px;text-decoration:underline;font-family:system-ui,sans-serif;">
          Just see who's playing &rarr;
        </a>
      </p>
      <p style="margin:24px 0 0;font-size:12px;color:#888;">
        Links expire at ${escapeHtml(formatLocalTime(expires))}. Manage preferences at ${safeBase}/settings.
      </p>
      <p style="margin:8px 0 0;font-size:12px;color:#888;">
        <span aria-hidden="true">${SUPPORT_EMOJI}</span>
        <a href="${SUPPORT_URL}" style="color:#888;text-decoration:underline;">${escapeHtml(SUPPORT_TEXT)}</a>
      </p>
    </div>
  </body>
</html>`;

  return {
    subject: "Old Man Hoops — Are you playing today?",
    html,
  };
}
