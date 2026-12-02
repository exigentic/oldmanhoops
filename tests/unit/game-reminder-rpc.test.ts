/**
 * @jest-environment node
 *
 * Integration test: exercises the reminder-marker RPCs against the local
 * Supabase DB via the service-role client (no mocks).
 */
import { createAdminClient } from "@/lib/supabase/admin";

// Far-future date owned by this suite only; the DB is shared with other suites.
const DATE = "2099-03-02";

async function resetGame(): Promise<string> {
  const admin = createAdminClient();
  await admin.from("games").delete().eq("game_date", DATE);
  const { data, error } = await admin
    .from("games")
    .insert({ game_date: DATE, status: "scheduled" })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

async function markers(gameId: string) {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("games")
    .select("reminder_claimed_at, reminder_sent_at")
    .eq("id", gameId)
    .single();
  if (error) throw error;
  return data;
}

async function claim(gameId: string): Promise<boolean> {
  const { data, error } = await createAdminClient().rpc("claim_game_reminder", {
    p_game_id: gameId,
  });
  if (error) throw error;
  return data as boolean;
}

describe("game reminder RPCs", () => {
  afterAll(async () => {
    await createAdminClient().from("games").delete().eq("game_date", DATE);
  });

  it("grants exactly one of two concurrent claims", async () => {
    const gameId = await resetGame();
    const results = await Promise.all([claim(gameId), claim(gameId)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await markers(gameId)).reminder_claimed_at).not.toBeNull();
  });

  it("refuses a claim once the reminder is marked sent", async () => {
    const gameId = await resetGame();
    expect(await claim(gameId)).toBe(true);
    const { error } = await createAdminClient().rpc("mark_game_reminder_sent", {
      p_game_id: gameId,
    });
    expect(error).toBeNull();
    // Even a reclaim window of zero must not reopen a sent reminder.
    const { data } = await createAdminClient().rpc("claim_game_reminder", {
      p_game_id: gameId,
      p_reclaim_after: "0 seconds",
    });
    expect(data).toBe(false);
  });

  it("refuses a fresh claim but allows reclaiming a stale one", async () => {
    const gameId = await resetGame();
    expect(await claim(gameId)).toBe(true);
    expect(await claim(gameId)).toBe(false);

    await createAdminClient()
      .from("games")
      .update({ reminder_claimed_at: new Date(Date.now() - 6 * 60_000).toISOString() })
      .eq("id", gameId);
    expect(await claim(gameId)).toBe(true);
  });

  it("release clears an unsent claim but is a no-op after sent", async () => {
    const admin = createAdminClient();
    const gameId = await resetGame();
    expect(await claim(gameId)).toBe(true);
    await admin.rpc("release_game_reminder", { p_game_id: gameId });
    expect((await markers(gameId)).reminder_claimed_at).toBeNull();

    expect(await claim(gameId)).toBe(true);
    await admin.rpc("mark_game_reminder_sent", { p_game_id: gameId });
    await admin.rpc("release_game_reminder", { p_game_id: gameId });
    const m = await markers(gameId);
    expect(m.reminder_claimed_at).not.toBeNull();
    expect(m.reminder_sent_at).not.toBeNull();
  });
});
