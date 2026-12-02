import { createAdminClient } from "@/lib/supabase/admin";
import { getToday, isGameDay } from "@/lib/date";
import { notifyAdmin } from "@/lib/email/send";
import { ensureTodaysGame } from "@/lib/jobs/games";

export interface HousekeepingResult {
  ok: true;
  today: string;
  todayIsGameDay: boolean;
  gamesCompleted: number;
  gameCreated: boolean;
}

/**
 * Daily housekeeping: completes past scheduled games and ensures today's game
 * exists on game days. Idempotent and safe to run concurrently (schedules are
 * delivered at least once). Emails the admin and rethrows on failure.
 */
export async function runHousekeeping(now: Date = new Date()): Promise<HousekeepingResult> {
  try {
    const admin = createAdminClient();
    const today = getToday(now);

    const { data: completed, error: completeErr } = await admin
      .from("games")
      .update({ status: "completed" })
      .lt("game_date", today)
      .eq("status", "scheduled")
      .select("id");
    if (completeErr) throw new Error(`completeErr: ${completeErr.message}`);

    const todayIsGameDay = isGameDay(today);
    let gameCreated = false;
    if (todayIsGameDay) {
      ({ created: gameCreated } = await ensureTodaysGame(admin, today));
    }

    return {
      ok: true,
      today,
      todayIsGameDay,
      gamesCompleted: completed?.length ?? 0,
      gameCreated,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error ? err.stack ?? "" : "";
    await notifyAdmin("Housekeeping job failed", `Error: ${message}\n\nStack:\n${stack}`);
    throw err;
  }
}
