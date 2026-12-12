import { createSupabaseOfflineSyncTransport } from "./supabase-offline-transport";

describe("Supabase offline sync transport", () => {
  it("sends the allowlisted command to the authenticated idempotent RPC", async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: { id: "vehicle-1", registration_number: "ABC-123" },
      error: null,
    });
    const transport = createSupabaseOfflineSyncTransport({ rpc } as never);

    await expect(transport.send({
      organizationId: "org-1",
      operation: "vehicle.create",
      payload: { registration_number: "ABC-123", vehicle_type: "car" },
      idempotencyKey: "offline-key-0001",
    })).resolves.toBeUndefined();

    expect(rpc).toHaveBeenCalledWith("sync_fleet_operation", {
      p_organization_id: "org-1",
      p_operation: "vehicle.create",
      p_payload: { registration_number: "ABC-123", vehicle_type: "car" },
      p_idempotency_key: "offline-key-0001",
    });
  });

  it("rejects unknown operations without contacting the server", async () => {
    const rpc = jest.fn();
    const transport = createSupabaseOfflineSyncTransport({ rpc } as never);

    await expect(transport.send({
      organizationId: "org-1", operation: "vehicle.delete",
      payload: {}, idempotencyKey: "offline-key-0002",
    })).rejects.toThrow("não suportada");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not acknowledge a response without a persisted record identifier", async () => {
    const rpc = jest.fn().mockResolvedValue({ data: { accepted: true }, error: null });
    const transport = createSupabaseOfflineSyncTransport({ rpc } as never);

    await expect(transport.send({
      organizationId: "org-1", operation: "incident.create",
      payload: { description: "Falha mecânica" }, idempotencyKey: "offline-key-0003",
    })).rejects.toThrow("não confirmou");
  });

  it("propagates server errors so the queue can retry", async () => {
    const rpc = jest.fn().mockResolvedValue({ data: null, error: { message: "Sem autorização" } });
    const transport = createSupabaseOfflineSyncTransport({ rpc } as never);

    await expect(transport.send({
      organizationId: "org-1", operation: "fuel.create",
      payload: {}, idempotencyKey: "offline-key-0004",
    })).rejects.toThrow("Sem autorização");
  });
});
