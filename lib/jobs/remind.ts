import { createAdminClient } from "@/lib/supabase/admin";
import { getToday, isGameDay, formatGameDate, getLocalHour, localHourOn } from "@/lib/date";
import { env } from "@/lib/env";
import { buildReminderEmail } from "@/lib/email/reminder";
import { sendEmailBatch, notifyAdmin, type SendBatchError } from "@/lib/email/send";
import { requireSiteOrigin } from "@/lib/site-url";
import { ensureTodaysGame, type TodaysGame } from "@/lib/jobs/games";

// Games tip off at noon local; a reminder delivered at or after this hour
// (late delivery after an outage, or a too-late manual re-run) is skipped.
const REMIND_CUTOFF_LOCAL_HOUR = 10;

// Token expiry is anchored to this local hour on the game date (not "now") so
// a retry on the same day produces a byte-identical batch, which the provider
// idempotency key requires.
const TOKEN_ANCHOR_LOCAL_HOUR = 8;

interface PlayerRow {
  id: string;
  name: string;
}

export type RemindResult =
  | { ok: true; skipped: "past-cutoff" | "no-game-today" | "cancelled" | "already-sent" | "in-flight-or-sent" | "in-flight" }
  | { ok: true; sent: number; failed: number; total: number; conflict?: true };

type SendOutcome = "sent" | "conflict" | "in-flight" | "definite-failure" | "ambiguous";

/**
 * Maps a batch-send result to what it tells us about delivery. Only outcomes
 * where the provider certainly did not accept the batch may release the claim.
 */
export function classifySendResult(result: { error?: SendBatchError }): SendOutcome {
  const err = result.error;
  if (!err) return "sent";
  if (err.name === "invalid_idempotent_request") return "conflict";
  if (err.name === "concurrent_idempotent_requests") return "in-flight";
  if (err.statusCode != null && err.statusCode >= 400 && err.statusCode < 500) {
    return "definite-failure";
  }
  return "ambiguous";
}

function log(event: string, data: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ job: "remind", event, ...data }));
}

/**
 * Sends today's reminder batch at most once per game. Safe under duplicate and
 * concurrent delivery: an atomic DB claim gates the send, and the provider
 * idempotency key (with a deterministic payload) covers ambiguous failures.
 * Emails the admin and rethrows on failure.
 */
export async function runReminders(opts: { now?: Date } = {}): Promise<RemindResult> {
  const now = opts.now ?? new Date();
  try {
    if (getLocalHour(now) >= REMIND_CUTOFF_LOCAL_HOUR) {
      log("skipped", { reason: "past-cutoff" });
      return { ok: true, skipped: "past-cutoff" };
    }

    const admin = createAdminClient();
    const today = getToday(now);

    let game: TodaysGame | null;
    if (isGameDay(today)) {
      const ensured = await ensureTodaysGame(admin, today);
      if (ensured.created) log("game-created", { today });
      game = ensured.game;
    } else {
      const { data, error } = await admin
        .from("games")
        .select("id, status, reminder_sent_at")
        .eq("game_date", today)
        .maybeSingle();
      if (error) throw new Error(`gameErr: ${error.message}`);
      game = data as TodaysGame | null;
    }
    if (!game) return { ok: true, skipped: "no-game-today" };
    if (game.status === "cancelled") return { ok: true, skipped: "cancelled" };
    if (game.reminder_sent_at) {
      log("skipped", { reason: "already-sent" });
      return { ok: true, skipped: "already-sent" };
    }
    const gameId = game.id;

    const { data: players, error: playersErr } = await admin
      .from("players")
      .select("id, name")
      .eq("active", true)
      .eq("reminder_email", true);
    if (playersErr) throw new Error(`playersErr: ${playersErr.message}`);
    // Batch order must be stable across retries for the idempotency key.
    const rows = ((players ?? []) as PlayerRow[]).sort((a, b) => a.id.localeCompare(b.id));

    const emailById = await loadEmails(admin);

    const baseUrl = requireSiteOrigin();
    const gameDateText = formatGameDate(today);
    const anchor = localHourOn(today, TOKEN_ANCHOR_LOCAL_HOUR);
    const batch: Array<{ to: string; subject: string; html: string }> = [];
    let failed = 0;
    for (const p of rows) {
      const email = emailById.get(p.id);
      if (!email) {
        console.error(`remind: no auth.users email for player ${p.id}`);
        failed += 1;
        continue;
      }
      const { subject, html } = buildReminderEmail({
        playerName: p.name,
        playerId: p.id,
        gameId,
        gameDateText,
        baseUrl,
        hmacSecret: env.HMAC_SECRET,
        now: anchor,
      });
      batch.push({ to: email, subject, html });
    }

    if (batch.length === 0) {
      await rpc(admin, "mark_game_reminder_sent", gameId);
      if (failed > 0) {
        await notifyAdmin(
          "Reminder had no deliverable recipients",
          `Game ${gameId}: ${failed} opted-in player(s) have no auth.users email; nothing was sent.`
        );
      }
      return { ok: true, sent: 0, failed, total: rows.length };
    }

    const { data: claimed, error: claimErr } = await admin.rpc("claim_game_reminder", {
      p_game_id: gameId,
    });
    if (claimErr) throw new Error(`claimErr: ${claimErr.message}`);
    if (!claimed) {
      log("claim-lost", { gameId });
      return { ok: true, skipped: "in-flight-or-sent" };
    }
    log("claim-acquired", { gameId });

    const result = await sendEmailBatch(batch, { idempotencyKey: `remind-${gameId}` });
    const outcome = classifySendResult(result);

    switch (outcome) {
      case "sent":
        log("send-ok", { gameId, count: result.count });
        await markSentOrAlert(admin, gameId);
        return { ok: true, sent: result.count ?? 0, failed, total: rows.length };

      case "conflict":
        // Same key, different payload: an earlier send was accepted and the
        // recipient set has since changed. Treat as sent; don't resend.
        log("idempotency-conflict", { gameId, error: result.error });
        await markSentOrAlert(admin, gameId);
        await notifyAdmin(
          "Reminder idempotency conflict",
          `Game ${gameId}: provider reported an earlier batch with a different payload. ` +
            `Treated as sent; no emails were re-sent.\n\n${result.error?.message ?? ""}`
        );
        return { ok: true, sent: 0, failed, total: rows.length, conflict: true };

      case "in-flight":
        // Another request with this key is still being processed. Keep the
        // claim; it becomes reclaimable after the window if that one dies.
        // Function targets aren't retried, so tell the admin in case that
        // other request fails: the runbook covers a manual re-send.
        log("send-in-flight", { gameId });
        await notifyAdmin(
          "Reminder send already in flight",
          `Game ${gameId}: the provider reported a concurrent request with the same ` +
            `idempotency key. The claim is kept and nothing was resent. If players ` +
            `did not receive the reminder, follow the re-send runbook in CLAUDE.md.`
        );
        return { ok: true, skipped: "in-flight" };

      case "definite-failure":
        await releaseClaim(admin, gameId);
        throw new Error(`sendEmailBatch: ${result.error?.name}: ${result.error?.message}`);

      case "ambiguous":
        // The provider may have accepted the batch. Keep the claim so nothing
        // resends inside the window; a later retry reuses the same key and
        // payload, which the provider dedupes.
        log("send-ambiguous", { gameId, error: result.error });
        throw new Error(`sendEmailBatch (ambiguous): ${result.error?.name}: ${result.error?.message}`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error ? err.stack ?? "" : "";
    await notifyAdmin("Reminder job failed", `Error: ${message}\n\nStack:\n${stack}`);
    throw err;
  }
}

type AdminClient = ReturnType<typeof createAdminClient>;

async function rpc(admin: AdminClient, fn: string, gameId: string): Promise<void> {
  const { error } = await admin.rpc(fn, { p_game_id: gameId });
  if (error) throw new Error(`${fn}: ${error.message}`);
}

// After the provider accepted the batch, a failed marker write must not
// release the claim (that could allow a resend); alert instead.
async function markSentOrAlert(admin: AdminClient, gameId: string): Promise<void> {
  try {
    await rpc(admin, "mark_game_reminder_sent", gameId);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log("marker-update-failed", { gameId, error: message });
    await notifyAdmin(
      "Reminder sent but marker update failed",
      `Game ${gameId}: emails were accepted by the provider but reminder_sent_at ` +
        `could not be set. The claim is kept, and the provider idempotency key ` +
        `prevents a resend for 24h.\n\n${message}`
    );
  }
}

async function releaseClaim(admin: AdminClient, gameId: string): Promise<void> {
  try {
    await rpc(admin, "release_game_reminder", gameId);
  } catch (err) {
    // The claim self-expires after the reclaim window.
    log("release-failed", { gameId, error: err instanceof Error ? err.message : String(err) });
  }
}

// auth.users emails, paginated; the cap guards against runaway loops.
async function loadEmails(admin: AdminClient): Promise<Map<string, string>> {
  const byId = new Map<string, string>();
  const MAX_PAGES = 10;
  const PER_PAGE = 200;
  let lastPageSize = PER_PAGE;
  for (let page = 1; page <= MAX_PAGES && lastPageSize === PER_PAGE; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: PER_PAGE });
    if (error) throw new Error(`listUsersErr: ${error.message}`);
    for (const u of data.users) {
      if (u.email) byId.set(u.id, u.email);
    }
    lastPageSize = data.users.length;
  }
  if (lastPageSize === PER_PAGE) {
    throw new Error(
      `listUsersErr: pagination cap hit (>${MAX_PAGES * PER_PAGE} users); bump MAX_PAGES`
    );
  }
  return byId;
}
