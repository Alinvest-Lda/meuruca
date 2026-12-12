jest.mock("expo-sqlite", () => ({}));

import {
  getPendingOfflineOperations,
  markOfflineOperationFailed,
  markOfflineOperationProcessing,
  markOfflineOperationSynced,
  resetStaleProcessingOperations,
} from "./offline-queue";

describe("offline queue input validation", () => {
  it("requires an organization and a valid integer limit", async () => {
    await expect(getPendingOfflineOperations("")).rejects.toThrow("organização");
    await expect(getPendingOfflineOperations("org-1", 0)).rejects.toThrow("inteiro positivo");
    await expect(getPendingOfflineOperations("org-1", 1.5)).rejects.toThrow("inteiro positivo");
    await expect(getPendingOfflineOperations("org-1", Number.NaN)).rejects.toThrow("inteiro positivo");
  });

  it("rejects invalid operation identifiers before touching SQLite", async () => {
    await expect(markOfflineOperationProcessing(0, "org-1")).rejects.toThrow("inteiro positivo");
    await expect(markOfflineOperationSynced(Number.NaN, "org-1")).rejects.toThrow("inteiro positivo");
    await expect(markOfflineOperationFailed(-1, "org-1", "erro")).rejects.toThrow("inteiro positivo");
  });

  it("requires a non-empty failure reason", async () => {
    await expect(markOfflineOperationFailed(1, "org-1", "   ")).rejects.toThrow("motivo");
  });

  it("rejects invalid stale-operation recovery intervals", async () => {
    await expect(resetStaleProcessingOperations("org-1", 0)).rejects.toThrow("número positivo");
    await expect(resetStaleProcessingOperations("org-1", Number.NaN)).rejects.toThrow("número positivo");
    await expect(resetStaleProcessingOperations("org-1", Number.POSITIVE_INFINITY)).rejects.toThrow("número positivo");
  });
});
