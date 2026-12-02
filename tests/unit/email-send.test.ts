/** @jest-environment node */
const mockBatchSend = jest.fn();
jest.mock("resend", () => ({
  Resend: jest.fn().mockImplementation(() => ({
    batch: { send: (...args: unknown[]) => mockBatchSend(...args) },
    emails: { send: jest.fn() },
  })),
}));

import { sendEmailBatch } from "@/lib/email/send";

const EMAILS = [{ to: "a@example.com", subject: "s", html: "<p>h</p>" }];

describe("sendEmailBatch", () => {
  beforeEach(() => mockBatchSend.mockReset());

  it("forwards the idempotency key to resend.batch.send", async () => {
    mockBatchSend.mockResolvedValue({ data: { data: [] }, error: null });
    const result = await sendEmailBatch(EMAILS, { idempotencyKey: "remind-g1" });
    expect(result).toEqual({ count: 1 });
    expect(mockBatchSend).toHaveBeenCalledTimes(1);
    const [payload, options] = mockBatchSend.mock.calls[0];
    expect(payload).toEqual([expect.objectContaining({ to: "a@example.com", subject: "s" })]);
    expect(options).toEqual({ idempotencyKey: "remind-g1" });
  });

  it("sends without options when no key is given", async () => {
    mockBatchSend.mockResolvedValue({ data: { data: [] }, error: null });
    await sendEmailBatch(EMAILS);
    expect(mockBatchSend.mock.calls[0]).toHaveLength(1);
  });

  it("passes through the provider error name, message and status code", async () => {
    mockBatchSend.mockResolvedValue({
      data: null,
      error: { name: "invalid_idempotent_request", message: "differs", statusCode: 409 },
    });
    expect(await sendEmailBatch(EMAILS, { idempotencyKey: "k" })).toEqual({
      error: { name: "invalid_idempotent_request", message: "differs", statusCode: 409 },
    });
  });

  it("normalizes a missing status code to null", async () => {
    mockBatchSend.mockResolvedValue({
      data: null,
      error: { name: "application_error", message: "bad body" },
    });
    expect(await sendEmailBatch(EMAILS)).toEqual({
      error: { name: "application_error", message: "bad body", statusCode: null },
    });
  });

  it("maps a thrown error to an exception with no status code", async () => {
    mockBatchSend.mockRejectedValue(new Error("socket hang up"));
    expect(await sendEmailBatch(EMAILS)).toEqual({
      error: { name: "exception", message: "socket hang up", statusCode: null },
    });
  });

  it("does not call the provider for an empty batch", async () => {
    expect(await sendEmailBatch([])).toEqual({ count: 0 });
    expect(mockBatchSend).not.toHaveBeenCalled();
  });
});
