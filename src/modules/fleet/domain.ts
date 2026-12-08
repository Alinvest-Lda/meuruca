import type {
  FleetFinancialAttribution,
  FleetPurposeCode,
  VehicleFinancialSummary,
  FleetActivityType,
  DriverFinancialSummary,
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

export function validateActivityInput(input: {
  activityType: FleetActivityType;
  startedAt?: string | null;
  completedAt?: string | null;
  odometerStart?: number | null;
  odometerEnd?: number | null;
}): void {
  if (input.activityType === "other" && !input.startedAt) {
    throw new Error("Indique a data de início da actividade.");
  }
  if (input.startedAt && !Number.isFinite(Date.parse(input.startedAt))) {
    throw new Error("A data de início não é válida.");
  }
  if (input.completedAt && !Number.isFinite(Date.parse(input.completedAt))) {
    throw new Error("A data de conclusão não é válida.");
  }
  if (input.startedAt && input.completedAt
      && Date.parse(input.completedAt) < Date.parse(input.startedAt)) {
    throw new Error("A conclusão não pode anteceder o início.");
  }
  if (input.odometerStart != null
      && (!Number.isFinite(input.odometerStart) || input.odometerStart < 0)) {
    throw new Error("O odómetro inicial deve ser igual ou superior a zero.");
  }
  if (input.odometerEnd != null
      && (!Number.isFinite(input.odometerEnd) || input.odometerEnd < 0
        || (input.odometerStart != null && input.odometerEnd < input.odometerStart))) {
    throw new Error("O odómetro final não pode ser inferior ao inicial.");
  }
}

export function validateFinancialAttributionInput(input: {
  recordType: "income" | "expense";
  purposeCode: FleetPurposeCode;
  sourceType: "payment" | "cash" | "bank_transfer" | "manual";
  paymentTransactionId?: string | null;
  amount: number;
  description: string;
}): void {
  validateFinancialPurpose(input.recordType, input.purposeCode);
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error("O montante deve ser superior a zero.");
  }
  if (input.description.trim().length < 3 || input.description.trim().length > 500) {
    throw new Error("A descrição deve ter entre 3 e 500 caracteres.");
  }
  if ((input.sourceType === "payment") !== Boolean(input.paymentTransactionId)) {
    throw new Error("Associe um pagamento confirmado ou seleccione uma origem manual.");
  }
}

function isFinanciallyConfirmed(record: FleetFinancialAttribution): boolean {
  if (record.status !== "confirmed") return false;
  // Manual records have no provider state. Electronic records count only while
  // the provider still reports the payment as succeeded.
  return record.source_type !== "payment" || record.payment_status === "succeeded";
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
    if (!isFinanciallyConfirmed(record) || !record.vehicle_id) continue;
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


export function summarizeDriverFinancials(
  records: readonly FleetFinancialAttribution[],
  fromInclusive: string,
  toExclusive: string,
): DriverFinancialSummary[] {
  const from = Date.parse(fromInclusive);
  const to = Date.parse(toExclusive);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) {
    throw new Error("O intervalo de datas indicado não é válido.");
  }
  const totals = new Map<string, DriverFinancialSummary>();
  for (const record of records) {
    if (!isFinanciallyConfirmed(record) || !record.driver_id) continue;
    const occurredAt = Date.parse(record.occurred_at);
    if (!Number.isFinite(occurredAt) || occurredAt < from || occurredAt >= to) continue;
    const current = totals.get(record.driver_id) ?? {
      driverId: record.driver_id, incomeMzn: 0, expenseMzn: 0, netMzn: 0, records: 0,
    };
    if (record.record_type === "income") current.incomeMzn += record.amount;
    else current.expenseMzn += record.amount;
    current.netMzn = current.incomeMzn - current.expenseMzn;
    current.records += 1;
    totals.set(record.driver_id, current);
  }
  return [...totals.values()].sort((a, b) => a.driverId.localeCompare(b.driverId));
}


export function validateActivityCancellationReason(reason: string): void {
  const value = reason.trim();
  if (value.length < 3 || value.length > 500) {
    throw new Error("O motivo do cancelamento deve ter entre 3 e 500 caracteres.");
  }
}

export function calculateFuelEfficiency(
  previous: { odometer_reading: number; is_full_tank: boolean },
  current: { odometer_reading: number; litres: number; is_full_tank: boolean },
): number | null {
  if (!previous.is_full_tank || !current.is_full_tank) return null;
  if (!Number.isFinite(previous.odometer_reading) || !Number.isFinite(current.odometer_reading)
      || current.odometer_reading <= previous.odometer_reading) {
    throw new Error("A leitura actual do odómetro deve ser superior à anterior.");
  }
  if (!Number.isFinite(current.litres) || current.litres <= 0) {
    throw new Error("A quantidade abastecida deve ser superior a zero.");
  }
  return Number(((current.odometer_reading - previous.odometer_reading) / current.litres).toFixed(2));
}


export function validateFleetIncidentInput(input: {
  occurredAt: string; description: string; locationLabel?: string;
  evidenceReference?: string;
}): void {
  if (!Number.isFinite(Date.parse(input.occurredAt))) {
    throw new Error("Indique uma data e hora válidas para a ocorrência.");
  }
  if (input.description.trim().length < 5 || input.description.trim().length > 3000) {
    throw new Error("A descrição deve ter entre 5 e 3.000 caracteres.");
  }
  if (input.locationLabel && input.locationLabel.trim().length > 240) {
    throw new Error("A localização não pode exceder 240 caracteres.");
  }
  if (input.evidenceReference && input.evidenceReference.trim().length > 500) {
    throw new Error("A referência da evidência não pode exceder 500 caracteres.");
  }
}

export function validateFleetIncidentResolution(status: string, notes: string): void {
  if ((status === "resolved" || status === "closed") && notes.trim().length < 3) {
    throw new Error("Registe uma nota de resolução com pelo menos 3 caracteres.");
  }
}


export function validateFleetVehicleStatusTransition(
  current: "active" | "inactive" | "maintenance",
  next: "active" | "inactive" | "maintenance",
): void {
  const allowed: Record<typeof current, readonly string[]> = {
    active: ["inactive","maintenance"],
    inactive: ["active","maintenance"],
    maintenance: ["active","inactive"],
  };
  if (current !== next && !allowed[current].includes(next)) {
    throw new Error("A transição do estado da viatura não é permitida.");
  }
}

export function validateFleetDriverStatusTransition(
  current: "active" | "inactive" | "suspended",
  next: "active" | "inactive" | "suspended",
): void {
  const allowed: Record<typeof current, readonly string[]> = {
    active: ["inactive","suspended"],
    inactive: ["active","suspended"],
    suspended: ["active","inactive"],
  };
  if (current !== next && !allowed[current].includes(next)) {
    throw new Error("A transição do estado do motorista não é permitida.");
  }
}
