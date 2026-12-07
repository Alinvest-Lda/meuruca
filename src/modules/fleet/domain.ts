import type {
  FleetFinancialAttribution,
  FleetPurposeCode,
  VehicleFinancialSummary,
} from "./types";

const incomePurposes: readonly FleetPurposeCode[] = [
  "trip_income", "delivery_income", "vehicle_rental_income", "other_income",
];
const expensePurposes: readonly FleetPurposeCode[] = [
  "driver_payout", "fuel_expense", "maintenance_expense", "insurance_expense",
  "licence_tax_expense", "toll_parking_expense", "platform_fee",
  "customer_refund", "other_expense",
];

export function assertOrganizationId(value: string): void {
  if (!value || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error("Seleccione uma organização válida.");
  }
}

export function validateVehicleInput(input: {
  registrationNumber: string;
  manufactureYear?: number | null;
}): void {
  const registration = input.registrationNumber.trim();
  if (registration.length < 3 || registration.length > 24) {
    throw new Error("A matrícula deve ter entre 3 e 24 caracteres.");
  }
  if (input.manufactureYear != null
      && (!Number.isInteger(input.manufactureYear)
        || input.manufactureYear < 1950
        || input.manufactureYear > 2100)) {
    throw new Error("Indique um ano de fabrico válido.");
  }
}

export function validateDriverInput(input: {
  fullName: string;
  phone?: string | null;
}): void {
  if (input.fullName.trim().length < 2 || input.fullName.trim().length > 160) {
    throw new Error("O nome do motorista deve ter entre 2 e 160 caracteres.");
  }
  if (input.phone && !/^\+?258\d{9}$/.test(input.phone.replace(/[\s-]/g, ""))) {
    throw new Error("O telefone deve usar o indicativo de Moçambique (+258).");
  }
}

export function validateFinancialPurpose(
  recordType: "income" | "expense",
  purposeCode: FleetPurposeCode,
): void {
  const allowed = recordType === "income" ? incomePurposes : expensePurposes;
  if (!allowed.includes(purposeCode)) {
    throw new Error("A finalidade contabilística não corresponde ao tipo de movimento.");
  }
}

export function summarizeVehicleFinancials(
  records: readonly FleetFinancialAttribution[],
  fromInclusive: string,
  toExclusive: string,
): VehicleFinancialSummary[] {
  const from = Date.parse(fromInclusive);
  const to = Date.parse(toExclusive);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) {
    throw new Error("O intervalo de datas indicado não é válido.");
  }
  const totals = new Map<string, VehicleFinancialSummary>();
  for (const record of records) {
    if (record.status !== "confirmed" || !record.vehicle_id) continue;
    const occurredAt = Date.parse(record.occurred_at);
    if (!Number.isFinite(occurredAt) || occurredAt < from || occurredAt >= to) continue;
    const current = totals.get(record.vehicle_id) ?? {
      vehicleId: record.vehicle_id, incomeMzn: 0, expenseMzn: 0, netMzn: 0, records: 0,
    };
    if (record.record_type === "income") current.incomeMzn += record.amount;
    else current.expenseMzn += record.amount;
    current.netMzn = current.incomeMzn - current.expenseMzn;
    current.records += 1;
    totals.set(record.vehicle_id, current);
  }
  return [...totals.values()].sort((a, b) => a.vehicleId.localeCompare(b.vehicleId));
}
