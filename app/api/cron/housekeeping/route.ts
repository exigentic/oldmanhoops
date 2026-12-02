import { handleSchedule } from "@vercel/schedules";
import { runHousekeeping } from "@/lib/jobs/housekeeping";

// Private Vercel Schedules function target (see vercel.json `schedules`).
// There is no public route to this handler, so it carries no auth check;
// `handleSchedule` rejects requests that aren't schedule dispatches.
export const POST = handleSchedule(async (metadata) => {
  console.log(
    JSON.stringify({
      job: "housekeeping",
      event: "start",
      executionId: metadata.executionId,
      scheduledAt: metadata.scheduledAt.toISOString(),
      source: metadata.source,
    })
  );
  const result = await runHousekeeping();
  console.log(
    JSON.stringify({ job: "housekeeping", event: "done", executionId: metadata.executionId, result })
  );
});
