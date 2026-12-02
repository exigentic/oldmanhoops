import { handleSchedule } from "@vercel/schedules";
import { runReminders } from "@/lib/jobs/remind";

// Private Vercel Schedules function target (see vercel.json `schedules`).
// There is no public route to this handler, so it carries no auth check;
// `handleSchedule` rejects requests that aren't schedule dispatches.
// Duplicate and late deliveries are handled inside runReminders.
export const POST = handleSchedule(async (metadata) => {
  console.log(
    JSON.stringify({
      job: "remind",
      event: "start",
      executionId: metadata.executionId,
      scheduledAt: metadata.scheduledAt.toISOString(),
      source: metadata.source,
    })
  );
  const result = await runReminders();
  console.log(
    JSON.stringify({ job: "remind", event: "done", executionId: metadata.executionId, result })
  );
});
