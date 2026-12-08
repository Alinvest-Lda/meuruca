import {
  assertPaymentTransition,
  canTransitionPayment,
  MpesaSimulatorAdapter,
  PaymentRequest,
} from "./payment-state";

describe("payment state machine", () => {
  it("preserves ambiguous outcomes for reconciliation instead of assuming failure", () => {
    expect(canTransitionPayment("created", "indeterminate")).toBe(true);
    expect(canTransitionPayment("pending", "indeterminate")).toBe(true);
    expect(canTransitionPayment("indeterminate", "succeeded")).toBe(true);
    expect(canTransitionPayment("indeterminate", "pending")).toBe(true);
  });

  it("does not allow retrying a failed or expired payment", () => {
    expect(canTransitionPayment("failed", "pending")).toBe(false);
    expect(canTransitionPayment("expired", "pending")).toBe(false);
    expect(() => assertPaymentTransition("failed", "pending")).toThrow();
  });

  it("allows reversal only after a succeeded or reconciled-indeterminate outcome", () => {
    expect(canTransitionPayment("succeeded", "reversed")).toBe(true);
    expect(canTransitionPayment("indeterminate", "reversed")).toBe(true);
    expect(canTransitionPayment("pending", "reversed")).toBe(false);
    expect(canTransitionPayment("succeeded", "failed")).toBe(false);
  });

  it("keeps terminal states terminal", () => {
    expect(canTransitionPayment("failed", "succeeded")).toBe(false);
    expect(canTransitionPayment("expired", "succeeded")).toBe(false);
    expect(canTransitionPayment("reversed", "pending")).toBe(false);
  });
});

describe("M-Pesa simulator", () => {
  const request: PaymentRequest = {
    organizationId: "org-test",
    amountMzn: 500,
    msisdn: "258841234567",
    direction: "collection",
    idempotencyKey: "idem-test-1",
    internalReference: "MEU-TEST-1",
  };

  it("returns a simulated pending collection without contacting the provider", async () => {
    const result = await new MpesaSimulatorAdapter().initiate(request);
    expect(result.mode).toBe("simulated");
    expect(result.status).toBe("pending");
    expect(result.providerReference).toBe("SIM-MEU-TEST-1");
    expect(result.message).toContain("Nenhum pedido foi enviado");
  });

  it("rejects invalid Mozambique MSISDN values", async () => {
    await expect(new MpesaSimulatorAdapter().initiate({ ...request, msisdn: "841234567" })).rejects.toThrow();
  });

  it("rejects non-positive amounts and missing idempotency", async () => {
    const adapter = new MpesaSimulatorAdapter();
    await expect(adapter.initiate({ ...request, amountMzn: 0 })).rejects.toThrow();
    await expect(adapter.initiate({ ...request, idempotencyKey: "" })).rejects.toThrow();
  });
});
