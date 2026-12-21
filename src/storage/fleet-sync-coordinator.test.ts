import { synchronizeFleetPendingWork } from "./fleet-sync-coordinator";
import type { OfflineSyncResult } from "./offline-sync";

const cleanResult: OfflineSyncResult = {
  scanned: 2, synced: 2, failed: 0, rejected: 0, skipped: 0, exhausted: 0,
};

describe("synchronizeFleetPendingWork", () => {
  it("uploads documents only after all operational commands are confirmed", async () => {
    const events: string[] = [];
    const result = await synchronizeFleetPendingWork({
      synchronizeOperations: async () => { events.push("operations"); return cleanResult; },
      getQueueCounts: async () => { events.push("counts"); return { pending: 0, processing: 0, failed: 0, rejected: 0 }; },
      hasUnresolvedQueue: (counts) => counts.pending > 0 || counts.processing > 0
        || counts.failed > 0 || counts.rejected > 0,
      includeDocuments: true,
      synchronizeDocuments: async () => { events.push("documents"); },
    });

    expect(events).toEqual(["operations", "counts", "documents"]);
    expect(result.documentsSynced).toBe(true);
    expect(result.queueCounts).toEqual({ pending: 0, processing: 0, failed: 0, rejected: 0 });
  });

  it.each([
    ["pending during retry backoff", { pending: 1, processing: 0, failed: 0, rejected: 0 }],
    ["claimed by another synchronizer", { pending: 0, processing: 1, failed: 0, rejected: 0 }],
    ["failed and waiting for retry", { pending: 0, processing: 0, failed: 1, rejected: 0 }],
    ["permanently rejected", { pending: 0, processing: 0, failed: 0, rejected: 1 }],
  ])("holds document uploads when the queue contains work %s", async (_label, queueCounts) => {
    const synchronizeDocuments = jest.fn().mockResolvedValue(undefined);
    const result = await synchronizeFleetPendingWork({
      synchronizeOperations: async () => ({ ...cleanResult, scanned: 0, synced: 0 }),
      getQueueCounts: async () => queueCounts,
      hasUnresolvedQueue: (counts) => counts.pending > 0 || counts.processing > 0
        || counts.failed > 0 || counts.rejected > 0,
      includeDocuments: true,
      synchronizeDocuments,
    });

    expect(synchronizeDocuments).not.toHaveBeenCalled();
    expect(result.documentsSynced).toBe(false);
  });

  it.each([
    ["failed", { ...cleanResult, failed: 1 }],
    ["rejected", { ...cleanResult, rejected: 1 }],
    ["delayed or claimed", { ...cleanResult, skipped: 1 }],
    ["exhausted", { ...cleanResult, exhausted: 1 }],
  ])("holds document uploads when the current sync batch reports work as %s", async (_label, operationSync) => {
    const synchronizeDocuments = jest.fn().mockResolvedValue(undefined);
    const result = await synchronizeFleetPendingWork({
      synchronizeOperations: async () => operationSync as OfflineSyncResult,
      getQueueCounts: async () => ({ pending: 0, processing: 0, failed: 0, rejected: 0 }),
      hasUnresolvedQueue: (counts) => counts.pending > 0 || counts.processing > 0
        || counts.failed > 0 || counts.rejected > 0,
      includeDocuments: true,
      synchronizeDocuments,
    });

    expect(synchronizeDocuments).not.toHaveBeenCalled();
    expect(result.documentsSynced).toBe(false);
  });

  it("holds document uploads when the operation batch leaves candidates unprocessed", async () => {
    const synchronizeDocuments = jest.fn().mockResolvedValue(undefined);
    await synchronizeFleetPendingWork({
      synchronizeOperations: async () => ({ ...cleanResult, scanned: 30 }),
      getQueueCounts: async () => ({ pending: 0, processing: 0, failed: 0, rejected: 0 }),
      hasUnresolvedQueue: (counts) => counts.pending > 0 || counts.processing > 0
        || counts.failed > 0 || counts.rejected > 0,
      includeDocuments: true,
      synchronizeDocuments,
    });
    expect(synchronizeDocuments).not.toHaveBeenCalled();
  });

  it("does not attempt document uploads outside the documents workflow", async () => {
    const synchronizeDocuments = jest.fn().mockResolvedValue(undefined);
    await synchronizeFleetPendingWork({
      synchronizeOperations: async () => cleanResult,
      getQueueCounts: async () => ({ pending: 0 }),
      includeDocuments: false,
      synchronizeDocuments,
    });
    expect(synchronizeDocuments).not.toHaveBeenCalled();
  });

  it("propagates operational sync failures and never starts document upload", async () => {
    const synchronizeDocuments = jest.fn().mockResolvedValue(undefined);
    await expect(synchronizeFleetPendingWork({
      synchronizeOperations: async () => { throw new Error("SQLite indisponível"); },
      getQueueCounts: async () => ({ pending: 1 }),
      includeDocuments: true,
      synchronizeDocuments,
    })).rejects.toThrow("SQLite indisponível");
    expect(synchronizeDocuments).not.toHaveBeenCalled();
  });
});
