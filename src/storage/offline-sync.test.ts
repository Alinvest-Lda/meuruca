import {
  getPendingOfflineOperations,
  markOfflineOperationFailed,
  markOfflineOperationRejected,
  markOfflineOperationProcessing,
  markOfflineOperationSynced,
  resetStaleProcessingOperations,
} from "./offline-queue";
import {
  isRetryDue,
  retryDelayMinutes,
  synchronizeOfflineQueue,
} from "./offline-sync";
import { OfflineSyncPermanentError } from "./offline-sync-error";

jest.mock("./offline-queue", () => ({
  getPendingOfflineOperations: jest.fn(),
  markOfflineOperationFailed: jest.fn(),
  markOfflineOperationRejected: jest.fn(),
  markOfflineOperationProcessing: jest.fn(),
  markOfflineOperationSynced: jest.fn(),
  resetStaleProcessingOperations: jest.fn(),
}));

const queue = {
  get: getPendingOfflineOperations as jest.Mock,
  fail: markOfflineOperationFailed as jest.Mock,
  reject: markOfflineOperationRejected as jest.Mock,
  claim: markOfflineOperationProcessing as jest.Mock,
  synced: markOfflineOperationSynced as jest.Mock,
  recover: resetStaleProcessingOperations as jest.Mock,
};

describe("offline sync retry policy", () => {
  it("uses capped exponential backoff", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(retryDelayMinutes))
      .toEqual([1, 2, 4, 8, 16, 32, 60, 60]);
  });

  it("rejects invalid retry attempts", () => {
    expect(() => retryDelayMinutes(0)).toThrow("inteiro positivo");
    expect(() => retryDelayMinutes(1.5)).toThrow("inteiro positivo");
  });

  it("makes pending work immediately eligible and delays failed work", () => {
    const now = Date.parse("2026-12-12T10:00:00.000Z");
    expect(isRetryDue({
      status: "pending", attempts: 0, updatedAt: "invalid",
    }, now)).toBe(true);
    expect(isRetryDue({
      status: "failed", attempts: 2, updatedAt: "2026-12-12T09:59:00.000Z",
    }, now)).toBe(false);
    expect(isRetryDue({
      status: "failed", attempts: 2, updatedAt: "2026-12-12T09:55:00.000Z",
    }, now)).toBe(true);
    expect(isRetryDue({
      status: "failed", attempts: 8, updatedAt: "2026-12-12T09:00:00.000Z",
    }, now)).toBe(false);
  });
});

describe("synchronizeOfflineQueue", () => {
  beforeEach(() => jest.clearAllMocks());

  it("claims, sends with the idempotency key and confirms only after remote success", async () => {
    queue.recover.mockResolvedValue(0);
    queue.get.mockResolvedValue([{
      id: 7, organizationId: "org-a", actorId: "user-a", operation: "fuel.create",
      payload: { litres: 20 }, idempotencyKey: "idem-7",
      status: "pending", attempts: 0, updatedAt: "2026-12-12T09:00:00Z",
    }]);
    queue.claim.mockResolvedValue(true);
    queue.synced.mockResolvedValue(true);
    const send = jest.fn().mockResolvedValue(undefined);

    const result = await synchronizeOfflineQueue("org-a", "user-a", { send });

    expect(queue.recover).toHaveBeenCalledWith("org-a", "user-a");
    expect(queue.claim).toHaveBeenCalledWith(7, "org-a", "user-a");
    expect(send).toHaveBeenCalledWith({
      organizationId: "org-a", operation: "fuel.create",
      payload: { litres: 20 }, idempotencyKey: "idem-7",
    });
    expect(queue.synced).toHaveBeenCalledWith(7, "org-a", "user-a");
    expect(result.synced).toBe(1);
  });

  it("records a transport failure without marking the operation synced", async () => {
    queue.recover.mockResolvedValue(0);
    queue.get.mockResolvedValue([{
      id: 8, organizationId: "org-a", actorId: "user-a", operation: "incident.create",
      payload: {}, idempotencyKey: "idem-8",
      status: "pending", attempts: 0, updatedAt: "2026-12-12T09:00:00Z",
    }]);
    queue.claim.mockResolvedValue(true);
    queue.fail.mockResolvedValue(true);
    const send = jest.fn().mockRejectedValue(new Error("Sem ligação"));

    const result = await synchronizeOfflineQueue("org-a", "user-a", { send });

    expect(queue.fail).toHaveBeenCalledWith(8, "org-a", "user-a", "Sem ligação");
    expect(queue.synced).not.toHaveBeenCalled();
    expect(result.failed).toBe(1);
  });

  it("quarantines permanent server rejections instead of retrying them", async () => {
    queue.recover.mockResolvedValue(0);
    queue.get.mockResolvedValue([{
      id: 12, organizationId: "org-a", actorId: "user-a", operation: "vehicle.create",
      payload: { registration_number: "ABC-123" }, idempotencyKey: "idem-rejected",
      status: "pending", attempts: 0, updatedAt: "2026-12-12T09:00:00Z",
    }]);
    queue.claim.mockResolvedValue(true);
    queue.reject.mockResolvedValue(true);
    const send = jest.fn().mockRejectedValue(new OfflineSyncPermanentError("Sem autorização"));
    const result = await synchronizeOfflineQueue("org-a", "user-a", { send });
    expect(queue.reject).toHaveBeenCalledWith(12, "org-a", "user-a", "Sem autorização");
    expect(queue.fail).not.toHaveBeenCalled();
    expect(result.rejected).toBe(1);
    expect(result.failed).toBe(0);
  });

  it("queries only work owned by the active account within the organization", async () => {
    queue.recover.mockResolvedValue(0);
    queue.get.mockResolvedValue([]);
    const send = jest.fn();

    const result = await synchronizeOfflineQueue("org-a", "user-a", { send });

    expect(queue.get).toHaveBeenCalledWith("org-a", "user-a", 80);
    expect(send).not.toHaveBeenCalled();
    expect(result.synced).toBe(0);
  });

  it("never sends a queued operation owned by another account", async () => {
    queue.recover.mockResolvedValue(0);
    queue.get.mockResolvedValue([{
      id: 11, organizationId: "org-a", actorId: "user-b", operation: "vehicle.create",
      payload: { registration_number: "ABC-123" }, idempotencyKey: "idem-other-user",
      status: "pending", attempts: 0, updatedAt: "2026-12-12T09:00:00Z",
    }]);
    const send = jest.fn();

    const result = await synchronizeOfflineQueue("org-a", "user-a", { send });

    expect(queue.claim).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(result.skipped).toBe(1);
  });

  it("does not let delayed retries consume the send budget", async () => {
    queue.recover.mockResolvedValue(0);
    queue.get.mockResolvedValue([
      {
        id: 9, organizationId: "org-a", actorId: "user-a", operation: "fuel.create",
        payload: { litres: 10 }, idempotencyKey: "idem-delayed",
        status: "failed", attempts: 2, updatedAt: "2026-12-12T09:59:00.000Z",
      },
      {
        id: 10, organizationId: "org-a", actorId: "user-a", operation: "incident.create",
        payload: { description: "Falha na estrada" }, idempotencyKey: "idem-ready",
        status: "pending", attempts: 0, updatedAt: "2026-12-12T09:00:00.000Z",
      },
    ]);
    queue.claim.mockResolvedValue(true);
    queue.synced.mockResolvedValue(true);
    const send = jest.fn().mockResolvedValue(undefined);

    const result = await synchronizeOfflineQueue("org-a", "user-a", { send }, {
      limit: 1,
      now: () => Date.parse("2026-12-12T10:00:00.000Z"),
    });

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      idempotencyKey: "idem-ready",
      operation: "incident.create",
    }));
    expect(result.skipped).toBe(1);
    expect(result.synced).toBe(1);
  });

  it("rejects invalid batch limits", async () => {
    await expect(synchronizeOfflineQueue("org-a", "user-a", { send: jest.fn() }, { limit: 0 }))
      .rejects.toThrow("inteiro positivo");
  });
});
