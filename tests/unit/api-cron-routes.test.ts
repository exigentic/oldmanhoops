/** @jest-environment node */
const mockRunHousekeeping = jest.fn();
const mockRunReminders = jest.fn();
jest.mock("@/lib/jobs/housekeeping", () => ({
  runHousekeeping: (...args: unknown[]) => mockRunHousekeeping(...args),
}));
jest.mock("@/lib/jobs/remind", () => ({
  runReminders: (...args: unknown[]) => mockRunReminders(...args),
}));

import { POST as housekeepingPOST } from "@/app/api/cron/housekeeping/route";
import { POST as remindPOST } from "@/app/api/cron/remind/route";

// A binary-mode schedule CloudEvent, as Vercel dispatches to function targets.
function scheduleRequest(name: string): Request {
  return new Request(`http://localhost/api/cron/${name}`, {
    method: "POST",
    headers: {
      "ce-specversion": "1.0",
      "ce-type": "com.vercel.schedule.v1beta",
      "ce-source": "test",
      "ce-id": "exec-1",
      "ce-vssscheduledat": "2026-06-15T12:00:00.000Z",
      "ce-vssscheduleid": "sch_1",
      "ce-vssschedulename": name,
      "ce-vssnamespace": "default",
      "ce-vssschedulesource": "static",
      "ce-vssexpression": "0 8 * * *",
    },
  });
}

describe.each([
  ["housekeeping", housekeepingPOST, mockRunHousekeeping],
  ["remind", remindPOST, mockRunReminders],
] as const)("%s schedule route", (name, POST, mockJob) => {
  beforeEach(() => {
    mockJob.mockReset();
    mockJob.mockResolvedValue({ ok: true });
  });

  it("runs the job for a schedule dispatch", async () => {
    const res = await POST(scheduleRequest(name));
    expect(res.status).toBe(200);
    expect(mockJob).toHaveBeenCalledTimes(1);
  });

  it("rejects a request that is not a schedule dispatch without running the job", async () => {
    const res = await POST(new Request(`http://localhost/api/cron/${name}`, { method: "POST" }));
    expect(res.status).toBe(400);
    expect(mockJob).not.toHaveBeenCalled();
  });

  it("rethrows a job failure so the platform records a failed execution", async () => {
    mockJob.mockRejectedValue(new Error("boom"));
    await expect(POST(scheduleRequest(name))).rejects.toThrow("boom");
  });
});
