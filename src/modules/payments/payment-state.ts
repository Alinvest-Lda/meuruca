export type PaymentDirection = "collection" | "payout";
export type PaymentStatus =
  | "created"
  | "pending"
  | "succeeded"
  | "failed"
  | "expired"
  | "reversed"
  | "indeterminate";

const transitions: Record<PaymentStatus, readonly PaymentStatus[]> = {
  created: ["pending", "failed", "expired"],
  pending: ["succeeded", "failed", "expired", "indeterminate"],
  indeterminate: ["pending", "succeeded", "failed", "reversed"],
  succeeded: ["reversed"],
  failed: [],
  expired: [],
  reversed: [],
};

export function canTransitionPayment(from: PaymentStatus, to: PaymentStatus): boolean {
  return transitions[from].includes(to);
}

export function assertPaymentTransition(from: PaymentStatus, to: PaymentStatus): void {
  if (!canTransitionPayment(from, to)) {
    throw new Error(`Invalid payment transition: ${from} -> ${to}`);
  }
}

export interface PaymentRequest {
  organizationId: string;
  amountMzn: number;
  msisdn: string;
  direction: PaymentDirection;
  idempotencyKey: string;
  internalReference: string;
}

export interface ProviderInitiation {
  provider: "mpesa";
  mode: "simulated";
  accepted: boolean;
  providerReference: string;
  status: "pending" | "failed";
  message: string;
}

export interface PaymentProviderAdapter {
  initiate(request: PaymentRequest): Promise<ProviderInitiation>;
  query(providerReference: string): Promise<ProviderInitiation>;
}

/**
 * Deterministic simulator. It never contacts Vodacom or moves funds.
 * A real adapter must be implemented separately and enabled only after
 * credentials, production permissions, callback signatures and limits are verified.
 */
export class MpesaSimulatorAdapter implements PaymentProviderAdapter {
  async initiate(request: PaymentRequest): Promise<ProviderInitiation> {
    if (!request.organizationId || !request.idempotencyKey || !request.internalReference) {
      throw new Error("Missing payment identity or idempotency fields");
    }
    if (!Number.isFinite(request.amountMzn) || request.amountMzn <= 0) {
      throw new Error("Amount must be greater than zero");
    }
    if (!/^258\\d{9}$/.test(request.msisdn)) {
      throw new Error("MSISDN must use Mozambique international format: 258XXXXXXXXX");
    }
    return {
      provider: "mpesa",
      mode: "simulated",
      accepted: true,
      providerReference: `SIM-${request.internalReference}`,
      status: "pending",
      message: request.direction === "collection"
        ? "Pedido de cobrança simulado. Nenhum pedido foi enviado à carteira."
        : "Pedido de desembolso simulado. Nenhum valor foi transferido.",
    };
  }

  async query(providerReference: string): Promise<ProviderInitiation> {
    if (!providerReference.startsWith("SIM-")) throw new Error("Unknown simulator reference");
    return {
      provider: "mpesa",
      mode: "simulated",
      accepted: true,
      providerReference,
      status: "pending",
      message: "Aguardando confirmação simulada; não existe transacção financeira real.",
    };
  }
}
