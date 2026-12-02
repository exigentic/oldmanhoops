/**
 * @jest-environment node
 *
 * Integration test: runs the reminder job against the local Supabase DB with
 * the email provider mocked. Clock is injected via `now`.
 */
const mockBatch = jest.fn();
const mockNotify = jest.fn();
jest.mock("@/lib/email/send", () => ({
  sendEmailBatch: (...args: unknown[]) => mockBatch(...args),
  notifyAdmin: (...args: unknown[]) => mockNotify(...args),
}));

// Pass-through admin client that lets a test force a specific RPC to fail, or
// return the players query in reverse order.
const mockRpcFailures = new Set<string>();
const mockReversePlayers = { on: false };
const mockNoAuthEmails = { on: false };
jest.mock("@/lib/supabase/admin", () => {
  const actual = jest.requireActual("@/lib/supabase/admin");
  return {
    createAdminClient: () => {
      const client = actual.createAdminClient();
      const realRpc = client.rpc.bind(client);
      client.rpc = (fn: string, args?: unknown) =>
        mockRpcFailures.has(fn)
          ? Promise.resolve({ data: null, error: { message: `forced ${fn} failure` } })
          : realRpc(fn, args);
      const realListUsers = client.auth.admin.listUsers.bind(client.auth.admin);
      client.auth.admin.listUsers = ((params?: unknown) =>
        mockNoAuthEmails.on
          ? Promise.resolve({ data: { users: [], aud: "authenticated" }, error: null })
          : realListUsers(params as never)) as typeof client.auth.admin.listUsers;
      const realFrom = client.from.bind(client);
      // Wrap every builder in the chain; when the final one is awaited,
      // reverse the returned rows.
      const wrap = (b: object): object =>
        new Proxy(b, {
          get(target, prop) {
            const v = Reflect.get(target, prop, target);
            if (prop === "then" && typeof v === "function") {
              return (res: (r: unknown) => unknown, rej?: (e: unknown) => unknown) =>
                v.call(
                  target,
                  (r: { data: unknown }) => {
                    if (Array.isArray(r.data)) r.data = r.data.slice().reverse();
                    return res(r);
                  },
                  rej
                );
            }
            if (typeof v !== "function") return v;
            return (...a: unknown[]) => {
              const out = v.apply(target, a);
              return out && typeof out === "object" ? wrap(out) : out;
            };
          },
        });
      client.from = ((table: string) =>
        table === "players" && mockReversePlayers.on
          ? wrap(realFrom(table))
          : realFrom(table)) as typeof client.from;
      return client;
    },
  };
});

// Email links need a canonical origin; lib/env reads it at module init, so set
// it before requiring the modules under test (imports would be hoisted above).
process.env.NEXT_PUBLIC_SITE_URL ??= "https://oldmanhoops.test";
/* eslint-disable @typescript-eslint/no-require-imports */
const { runReminders, classifySendResult } =
  require("@/lib/jobs/remind") as typeof import("@/lib/jobs/remind");
const { createAdminClient } =
  require("@/lib/supabase/admin") as typeof import("@/lib/supabase/admin");
const { getToday } = require("@/lib/date") as typeof import("@/lib/date");
/* eslint-enable @typescript-eslint/no-require-imports */

// Monday 2026-06-15 during EDT: 12:00Z = 08:00 local.
const AT_0800 = new Date("2026-06-15T12:00:00Z");
const AT_0807 = new Date("2026-06-15T12:07:00Z");
const AT_0959 = new Date("2026-06-15T13:59:00Z");
const AT_1000 = new Date("2026-06-15T14:00:00Z");
// Saturday 2026-06-13, 08:00 local.
const SATURDAY = new Date("2026-06-13T12:00:00Z");
const TODAY = getToday(AT_0800);

type Batch = Array<{ to: string; subject: string; html: string }>;

async function clearGame(date: string = TODAY) {
  const admin = createAdminClient();
  const { data: game } = await admin.from("games").select("id").eq("game_date", date).maybeSingle();
  if (game) {
    await admin.from("rsvps").delete().eq("game_id", game.id);
    await admin.from("games").delete().eq("id", game.id);
  }
}

async function seedGame(status: "scheduled" | "cancelled" = "scheduled"): Promise<string> {
  const { data, error } = await createAdminClient()
    .from("games")
    .insert({ game_date: TODAY, status })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

async function markers(gameId: string) {
  const { data } = await createAdminClient()
    .from("games")
    .select("reminder_claimed_at, reminder_sent_at")
    .eq("id", gameId)
    .single();
  return data!;
}

async function backdateClaim(gameId: string, minutes: number) {
  await createAdminClient()
    .from("games")
    .update({ reminder_claimed_at: new Date(Date.now() - minutes * 60_000).toISOString() })
    .eq("id", gameId);
}

async function createPlayer(opts: { email: string; name: string; active?: boolean; reminder_email?: boolean }) {
  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.createUser({
    email: opts.email,
    email_confirm: true,
    user_metadata: { name: opts.name },
  });
  if (error) throw error;
  const userId = data.user!.id;
  if (opts.active !== undefined || opts.reminder_email !== undefined) {
    await admin
      .from("players")
      .update({
        ...(opts.active !== undefined ? { active: opts.active } : {}),
        ...(opts.reminder_email !== undefined ? { reminder_email: opts.reminder_email } : {}),
      })
      .eq("id", userId);
  }
  return { userId, email: opts.email };
}

async function deletePlayer(userId: string) {
  await createAdminClient().auth.admin.deleteUser(userId);
}

function okBatch() {
  mockBatch.mockImplementation(async (emails: Batch) => ({ count: emails.length }));
}

function batchCall(i: number): { emails: Batch; options: { idempotencyKey?: string } } {
  const [emails, options] = mockBatch.mock.calls[i];
  return { emails, options };
}

describe("classifySendResult", () => {
  it.each([
    [{}, "sent"],
    [{ error: { name: "invalid_idempotent_request", message: "", statusCode: 409 } }, "conflict"],
    [{ error: { name: "concurrent_idempotent_requests", message: "", statusCode: 409 } }, "in-flight"],
    [{ error: { name: "validation_error", message: "", statusCode: 422 } }, "definite-failure"],
    [{ error: { name: "invalid_from_address", message: "", statusCode: 403 } }, "definite-failure"],
    [{ error: { name: "invalid_api_key", message: "", statusCode: 401 } }, "definite-failure"],
    [{ error: { name: "rate_limit_exceeded", message: "", statusCode: 429 } }, "definite-failure"],
    [{ error: { name: "daily_quota_exceeded", message: "", statusCode: 429 } }, "definite-failure"],
    [{ error: { name: "internal_server_error", message: "", statusCode: 500 } }, "ambiguous"],
    [{ error: { name: "application_error", message: "", statusCode: 503 } }, "ambiguous"],
    [{ error: { name: "exception", message: "socket hang up", statusCode: null } }, "ambiguous"],
    [{ error: { name: "application_error", message: "", statusCode: undefined as unknown as null } }, "ambiguous"],
  ] as const)("%j -> %s", (result, expected) => {
    expect(classifySendResult(result)).toBe(expected);
  });
});

describe("runReminders", () => {
  let players: Array<{ userId: string; email: string }> = [];

  beforeEach(async () => {
    mockBatch.mockReset();
    mockNotify.mockReset();
    mockRpcFailures.clear();
    mockReversePlayers.on = false;
    mockNoAuthEmails.on = false;
    okBatch();
    await clearGame();
    await clearGame(getToday(SATURDAY));
    const stamp = Date.now();
    players = [
      await createPlayer({ email: `remind-a-${stamp}@example.com`, name: "Alpha" }),
      await createPlayer({ email: `remind-b-${stamp}@example.com`, name: "Beta" }),
      await createPlayer({ email: `remind-c-${stamp}@example.com`, name: "Charlie" }),
    ];
  });

  afterEach(async () => {
    for (const p of players) await deletePlayer(p.userId);
    players = [];
  });

  afterAll(async () => {
    await clearGame();
  });

  it("skips at or after the 10:00 local cutoff but sends at 09:59", async () => {
    await seedGame();
    expect(await runReminders({ now: AT_1000 })).toEqual({ ok: true, skipped: "past-cutoff" });
    expect(mockBatch).not.toHaveBeenCalled();

    const result = await runReminders({ now: AT_0959 });
    expect(result).toMatchObject({ ok: true });
    expect(mockBatch).toHaveBeenCalledTimes(1);
  });

  it("skips when today's game is cancelled", async () => {
    await seedGame("cancelled");
    expect(await runReminders({ now: AT_0800 })).toEqual({ ok: true, skipped: "cancelled" });
    expect(mockBatch).not.toHaveBeenCalled();
  });

  it("skips on a non-game day with no game row", async () => {
    expect(await runReminders({ now: SATURDAY })).toEqual({ ok: true, skipped: "no-game-today" });
    expect(mockBatch).not.toHaveBeenCalled();
  });

  it("creates today's game on a game day when housekeeping hasn't run, then sends", async () => {
    const result = await runReminders({ now: AT_0800 });
    expect(result).toMatchObject({ ok: true });
    expect(mockBatch).toHaveBeenCalledTimes(1);
    const { data } = await createAdminClient().from("games").select("status").eq("game_date", TODAY);
    expect(data).toEqual([{ status: "scheduled" }]);
  });

  it("batches opted-in active players only, with the per-game idempotency key", async () => {
    const gameId = await seedGame();
    const stamp = Date.now();
    const optedOut = await createPlayer({ email: `remind-x-${stamp}@example.com`, name: "X", reminder_email: false });
    const inactive = await createPlayer({ email: `remind-y-${stamp}@example.com`, name: "Y", active: false });
    players.push(optedOut, inactive);

    await runReminders({ now: AT_0800 });

    expect(mockBatch).toHaveBeenCalledTimes(1);
    const { emails, options } = batchCall(0);
    const to = emails.map((e) => e.to);
    for (const p of players.slice(0, 3)) expect(to).toContain(p.email);
    expect(to).not.toContain(optedOut.email);
    expect(to).not.toContain(inactive.email);
    expect(options).toEqual({ idempotencyKey: `remind-${gameId}` });
    expect((await markers(gameId)).reminder_sent_at).not.toBeNull();
  });

  it("produces an identical batch even when the players query returns rows in reverse", async () => {
    const gameId = await seedGame();
    await runReminders({ now: AT_0800 });

    await createAdminClient()
      .from("games")
      .update({ reminder_sent_at: null, reminder_claimed_at: null })
      .eq("id", gameId);
    mockReversePlayers.on = true;
    try {
      await runReminders({ now: AT_0807 });
    } finally {
      mockReversePlayers.on = false;
    }

    expect(mockBatch).toHaveBeenCalledTimes(2);
    expect(batchCall(1)).toEqual(batchCall(0));
    const ours = players
      .slice()
      .sort((a, b) => a.userId.localeCompare(b.userId))
      .map((p) => p.email);
    const ourOrder = batchCall(0).emails.map((e) => e.to).filter((to) => ours.includes(to));
    expect(ourOrder).toEqual(ours);
  });

  it("does not resend on a second sequential delivery", async () => {
    await seedGame();
    await runReminders({ now: AT_0800 });
    expect(await runReminders({ now: AT_0807 })).toEqual({ ok: true, skipped: "already-sent" });
    expect(mockBatch).toHaveBeenCalledTimes(1);
  });

  it("sends exactly once under concurrent duplicate delivery", async () => {
    await seedGame();
    await Promise.all([runReminders({ now: AT_0800 }), runReminders({ now: AT_0800 })]);
    expect(mockBatch).toHaveBeenCalledTimes(1);
  });

  it("releases the claim on a definite failure so a retry can send", async () => {
    const gameId = await seedGame();
    mockBatch.mockResolvedValueOnce({
      error: { name: "validation_error", message: "bad from", statusCode: 422 },
    });
    await expect(runReminders({ now: AT_0800 })).rejects.toThrow(/validation_error/);
    expect(mockNotify).toHaveBeenCalledTimes(1);
    expect(await markers(gameId)).toEqual({ reminder_claimed_at: null, reminder_sent_at: null });

    await runReminders({ now: AT_0807 });
    expect(mockBatch).toHaveBeenCalledTimes(2);
    expect((await markers(gameId)).reminder_sent_at).not.toBeNull();
  });

  it("keeps the claim on an ambiguous failure; a later retry resends an identical payload with the same key", async () => {
    const gameId = await seedGame();
    mockBatch.mockResolvedValueOnce({
      error: { name: "internal_server_error", message: "boom", statusCode: 500 },
    });
    await expect(runReminders({ now: AT_0800 })).rejects.toThrow(/ambiguous/);
    expect(mockNotify).toHaveBeenCalledTimes(1);
    expect((await markers(gameId)).reminder_claimed_at).not.toBeNull();

    // Inside the reclaim window: no second send.
    expect(await runReminders({ now: AT_0807 })).toEqual({ ok: true, skipped: "in-flight-or-sent" });
    expect(mockBatch).toHaveBeenCalledTimes(1);

    // After the window: retry with a byte-identical batch and the same key.
    await backdateClaim(gameId, 6);
    await runReminders({ now: AT_0959 });
    expect(mockBatch).toHaveBeenCalledTimes(2);
    expect(batchCall(1)).toEqual(batchCall(0));
    expect((await markers(gameId)).reminder_sent_at).not.toBeNull();
  });

  it("treats an idempotency conflict as already sent and alerts", async () => {
    const gameId = await seedGame();
    mockBatch.mockResolvedValueOnce({
      error: { name: "invalid_idempotent_request", message: "payload differs", statusCode: 409 },
    });
    const result = await runReminders({ now: AT_0800 });
    expect(result).toMatchObject({ ok: true, conflict: true });
    expect(mockNotify).toHaveBeenCalledTimes(1);
    expect((await markers(gameId)).reminder_sent_at).not.toBeNull();
  });

  it("keeps the claim and does not throw when the same key is still in flight", async () => {
    const gameId = await seedGame();
    mockBatch.mockResolvedValueOnce({
      error: { name: "concurrent_idempotent_requests", message: "in progress", statusCode: 409 },
    });
    expect(await runReminders({ now: AT_0800 })).toEqual({ ok: true, skipped: "in-flight" });
    expect(mockNotify).toHaveBeenCalledTimes(1);
    const m = await markers(gameId);
    expect(m.reminder_claimed_at).not.toBeNull();
    expect(m.reminder_sent_at).toBeNull();
  });

  it("keeps the claim and alerts when marking sent fails after a successful send", async () => {
    const gameId = await seedGame();
    mockRpcFailures.add("mark_game_reminder_sent");
    const result = await runReminders({ now: AT_0800 });
    expect(result).toMatchObject({ ok: true });
    expect(mockNotify).toHaveBeenCalledTimes(1);
    const m = await markers(gameId);
    expect(m.reminder_claimed_at).not.toBeNull();
    expect(m.reminder_sent_at).toBeNull();

    // A redelivery inside the window does not resend.
    mockRpcFailures.clear();
    expect(await runReminders({ now: AT_0807 })).toEqual({ ok: true, skipped: "in-flight-or-sent" });
    expect(mockBatch).toHaveBeenCalledTimes(1);
  });

  it("marks the game sent when there are no deliverable recipients", async () => {
    const gameId = await seedGame();
    const admin = createAdminClient();
    // Temporarily opt everyone out so the batch is empty.
    const { data: optedIn } = await admin
      .from("players")
      .select("id")
      .eq("active", true)
      .eq("reminder_email", true);
    const ids = (optedIn ?? []).map((r) => r.id as string);
    await admin.from("players").update({ reminder_email: false }).in("id", ids);
    try {
      expect(await runReminders({ now: AT_0800 })).toMatchObject({ ok: true, sent: 0 });
      expect(mockBatch).not.toHaveBeenCalled();
      expect((await markers(gameId)).reminder_sent_at).not.toBeNull();
    } finally {
      await admin.from("players").update({ reminder_email: true }).in("id", ids);
    }
  });

  it("marks sent and alerts when no opted-in player has an email address", async () => {
    const gameId = await seedGame();
    mockNoAuthEmails.on = true;
    const result = await runReminders({ now: AT_0800 });
    expect(result).toMatchObject({ ok: true, sent: 0 });
    expect((result as { failed: number }).failed).toBeGreaterThan(0);
    expect(mockBatch).not.toHaveBeenCalled();
    expect(mockNotify).toHaveBeenCalledTimes(1);
    expect((await markers(gameId)).reminder_sent_at).not.toBeNull();
  });
});
