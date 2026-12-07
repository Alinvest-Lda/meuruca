import {
  assertPaymentTransition,
  canTransitionPayment,
  MpesaSimulatorAdapter,
  PaymentRequest,
} from "./payment-state";

describe("payment state machine", () => {
  it("allows pending payments to resolve", () => {
    expect(canTransitionPayment("pending", "succeeded")).toBe(true);
    expect(canTransitionPayment("pending", "indeterminate")).toBe(true);
  });

  it("does not allow retrying a failed payment", () => {
    expect(canTransitionPayment("failed", "pending")).toBe(false);
    expect(() => assertPaymentTransition("failed", "pending")).toThrow();
  });

  it("allows only a confirmed reversal after success", () => {
    expect(canTransitionPayment("succeeded", "reversed")).toBe(true);
    expect(canTransitionPayment("succeeded", "failed")).toBe(false);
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
});
