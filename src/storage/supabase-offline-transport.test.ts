import { createSupabaseOfflineSyncTransport } from "./supabase-offline-transport";
import { OfflineSyncPermanentError } from "./offline-sync-error";

function makeClient(rpc: jest.Mock, userId = "user-a") {
  return {
    auth: { getSession: jest.fn().mockResolvedValue({ data: { session: { user: { id: userId } } }, error: null }) },
    rpc,
  };
}

describe("Supabase offline sync transport", () => {
  it("sends the allowlisted command to the authenticated idempotent RPC", async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: { id: "vehicle-1", registration_number: "ABC-123" },
      error: null,
    });
    const transport = createSupabaseOfflineSyncTransport(makeClient(rpc) as never, "user-a");

    await expect(transport.send({
      organizationId: "org-1",
      operation: "vehicle.create",
      payload: { registration_number: "ABC-123", vehicle_type: "car" },
      idempotencyKey: "offline-key-0001",
    })).resolves.toBeUndefined();

    expect(rpc).toHaveBeenCalledWith("sync_fleet_operation", {
      p_organization_id: "org-1",
      p_actor_id: "user-a",
      p_operation: "vehicle.create",
      p_payload: { registration_number: "ABC-123", vehicle_type: "car" },
      p_idempotency_key: "offline-key-0001",
    });
  });

  it("rejects unknown operations without contacting the server", async () => {
    const rpc = jest.fn();
    const transport = createSupabaseOfflineSyncTransport(makeClient(rpc) as never, "user-a");

    await expect(transport.send({
      organizationId: "org-1", operation: "vehicle.delete",
      payload: {}, idempotencyKey: "offline-key-0002",
    })).rejects.toThrow("não suportada");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("classifies permanent authorization errors for manual review", async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { code: "42501", message: "Sem autorização" } });
    const transport = createSupabaseOfflineSyncTransport(makeClient(rpc) as never, "user-a");
    await expect(transport.send({
      organizationId: "org-1", operation: "fuel.create",
      payload: {}, idempotencyKey: "offline-key-0006",
    })).rejects.toBeInstanceOf(OfflineSyncPermanentError);
  });

  it("does not acknowledge a response without a persisted record identifier", async () => {
    const rpc = jest.fn().mockResolvedValue({ data: { accepted: true }, error: null });
    const transport = createSupabaseOfflineSyncTransport(makeClient(rpc) as never, "user-a");

    await expect(transport.send({
      organizationId: "org-1", operation: "incident.create",
      payload: { description: "Falha mecânica" }, idempotencyKey: "offline-key-0003",
    })).rejects.toThrow("não confirmou");
  });

  it("does not send a queued operation if the active account changes mid-sync", async () => {
    const rpc = jest.fn();
    const client = makeClient(rpc);
    client.auth.getSession.mockResolvedValue({ data: { session: { user: { id: "user-b" } } }, error: null });
    const transport = createSupabaseOfflineSyncTransport(client as never, "user-a");

    await expect(transport.send({
      organizationId: "org-1", operation: "vehicle.create",
      payload: { registration_number: "ABC-123" }, idempotencyKey: "offline-key-0005",
    })).rejects.toThrow("sessão mudou");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("propagates server errors so the queue can retry", async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { message: "Sem autorização" } });
    const transport = createSupabaseOfflineSyncTransport(makeClient(rpc) as never, "user-a");

    await expect(transport.send({
      organizationId: "org-1", operation: "fuel.create",
      payload: {}, idempotencyKey: "offline-key-0004",
    })).rejects.toThrow("Sem autorização");
  });
});
