import type { SupabaseClient } from "@supabase/supabase-js";

export interface TodaysGame {
  id: string;
  status: "scheduled" | "cancelled" | "completed";
  reminder_sent_at: string | null;
}

/**
 * Ensures a `games` row exists for `today` and returns it. Safe under
 * concurrent callers: the insert is an upsert that ignores a duplicate
 * `game_date`, and the row is re-selected afterwards so every caller sees the
 * same row whether it created it or not. Returns `created` for reporting.
 */
export async function ensureTodaysGame(
  admin: SupabaseClient,
  today: string
): Promise<{ game: TodaysGame; created: boolean }> {
  const { data: inserted, error: upsertErr } = await admin
    .from("games")
    .upsert(
      { game_date: today, status: "scheduled" },
      { onConflict: "game_date", ignoreDuplicates: true }
    )
    .select("id");
  if (upsertErr) throw new Error(`ensureTodaysGame upsert: ${upsertErr.message}`);

  const { data: game, error: selectErr } = await admin
    .from("games")
    .select("id, status, reminder_sent_at")
    .eq("game_date", today)
    .single();
  if (selectErr) throw new Error(`ensureTodaysGame select: ${selectErr.message}`);

  return { game: game as TodaysGame, created: (inserted ?? []).length > 0 };
}
