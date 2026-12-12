jest.mock("./offline-queue", () => ({ enqueueOfflineOperation: jest.fn() }));
jest.mock("./supabase-offline-transport", () => ({ createSupabaseOfflineSyncTransport: jest.fn() }));

import { isTransientNetworkError } from "./network-error";
import { saveFleetCreate } from "./fleet-offline-create";
import { enqueueOfflineOperation } from "./offline-queue";
import { createSupabaseOfflineSyncTransport } from "./supabase-offline-transport";

describe("isTransientNetworkError", () => {
  it.each([
    new Error("Network request failed"),
    new Error("Failed to fetch"),
    Object.assign(new Error("Load failed"), { name: "NetworkError" }),
  ])("recognizes transient network failures", (error) => {
    expect(isTransientNetworkError(error)).toBe(true);
  });

  it.each([
    new Error("new row violates row-level security policy"),
    new Error("Invalid vehicle registration"),
    Object.assign(new Error("Request aborted"), { name: "AbortError" }),
    { code: "42501", message: "permission denied" },
  ])("does not queue authorization, validation, or aborted requests", (error) => {
    expect(isTransientNetworkError(error)).toBe(false);
  });
});

describe("saveFleetCreate account ownership", () => {
  beforeEach(() => jest.clearAllMocks());

  const input = {
    organizationId: "org-a",
    actorId: "user-a",
    operation: "vehicle.create" as const,
    payload: { registration_number: "ABC-123" },
  };

  it("refuses to save when the authenticated account changed", async () => {
    const client = { auth: { getSession: jest.fn().mockResolvedValue({
      data: { session: { user: { id: "user-b" } } }, error: null,
    }) } };

    await expect(saveFleetCreate(client as never, input)).rejects.toThrow("A sessão mudou");
    expect(createSupabaseOfflineSyncTransport).not.toHaveBeenCalled();
    expect(enqueueOfflineOperation).not.toHaveBeenCalled();
  });

  it("stores the originating account when a transient network error queues the operation", async () => {
    const client = { auth: { getSession: jest.fn().mockResolvedValue({
      data: { session: { user: { id: "user-a" } } }, error: null,
    }) } };
    const send = jest.fn().mockRejectedValue(new Error("Network request failed"));
    (createSupabaseOfflineSyncTransport as jest.Mock).mockReturnValue({ send });
    (enqueueOfflineOperation as jest.Mock).mockResolvedValue({});

    const result = await saveFleetCreate(client as never, input);

    expect(result.status).toBe("queued");
    expect(enqueueOfflineOperation).toHaveBeenCalledWith(expect.objectContaining({
      organizationId: "org-a", actorId: "user-a", operation: "vehicle.create",
      payload: { registration_number: "ABC-123" },
    }));
  });
});
