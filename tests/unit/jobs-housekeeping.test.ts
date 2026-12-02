/**
 * @jest-environment node
 *
 * Integration test: runs the housekeeping job against the local Supabase DB.
 */
const mockNotify = jest.fn();
jest.mock("@/lib/email/send", () => ({
  notifyAdmin: (...args: unknown[]) => mockNotify(...args),
}));

import { runHousekeeping } from "@/lib/jobs/housekeeping";
import { createAdminClient } from "@/lib/supabase/admin";
import { getToday } from "@/lib/date";

// Only clean dates this suite touches — the DB is shared with other suites.
const PAST_DATE = "2020-01-06"; // a Monday, safely in the past
// 2026-06-15 is a Monday (game day); 2026-06-13 is a Saturday.
const WEEKDAY_NOW = new Date("2026-06-15T12:00:00Z");
const WEEKEND_NOW = new Date("2026-06-13T12:00:00Z");

async function wipeGames() {
  const admin = createAdminClient();
  await admin
    .from("games")
    .delete()
    .in("game_date", [PAST_DATE, getToday(WEEKDAY_NOW), getToday(WEEKEND_NOW)]);
}

describe("runHousekeeping", () => {
  beforeEach(async () => {
    mockNotify.mockReset();
    await wipeGames();
  });

  afterAll(async () => {
    await wipeGames();
  });

  it("marks past scheduled games as completed", async () => {
    const admin = createAdminClient();
    await admin.from("games").insert({ game_date: PAST_DATE, status: "scheduled" });

    const result = await runHousekeeping(WEEKDAY_NOW);
    expect(result.gamesCompleted).toBeGreaterThanOrEqual(1);

    const { data } = await admin
      .from("games")
      .select("status")
      .eq("game_date", PAST_DATE)
      .single();
    expect(data?.status).toBe("completed");
  });

  it("creates today's game on a weekday, idempotently", async () => {
    const first = await runHousekeeping(WEEKDAY_NOW);
    const second = await runHousekeeping(WEEKDAY_NOW);
    expect(first).toMatchObject({ todayIsGameDay: true, gameCreated: true });
    expect(second).toMatchObject({ todayIsGameDay: true, gameCreated: false });

    const { data } = await createAdminClient()
      .from("games")
      .select("status")
      .eq("game_date", getToday(WEEKDAY_NOW));
    expect(data).toEqual([{ status: "scheduled" }]);
  });

  it("does not create a game on a weekend", async () => {
    const result = await runHousekeeping(WEEKEND_NOW);
    expect(result).toMatchObject({ todayIsGameDay: false, gameCreated: false });
    const { data } = await createAdminClient()
      .from("games")
      .select("id")
      .eq("game_date", getToday(WEEKEND_NOW));
    expect(data).toEqual([]);
  });

  it("tolerates concurrent duplicate deliveries without alerting", async () => {
    const results = await Promise.all([
      runHousekeeping(WEEKDAY_NOW),
      runHousekeeping(WEEKDAY_NOW),
    ]);
    expect(results.filter((r) => r.gameCreated)).toHaveLength(1);
    expect(mockNotify).not.toHaveBeenCalled();

    const { data } = await createAdminClient()
      .from("games")
      .select("id")
      .eq("game_date", getToday(WEEKDAY_NOW));
    expect(data).toHaveLength(1);
  });
});
