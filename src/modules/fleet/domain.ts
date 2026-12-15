import type {
  FleetFinancialAttribution,
  FleetPurposeCode,
  VehicleFinancialSummary,
  FleetActivityType,
  DriverFinancialSummary,
  FleetActivity,
  FleetFuelRecord,
  FleetMaintenanceOrder,
} from "./types";

const incomePurposes: readonly FleetPurposeCode[] = [
  "trip_income", "delivery_income", "vehicle_rental_income", "other_income",
];
const expensePurposes: readonly FleetPurposeCode[] = [
  "driver_payout", "fuel_expense", "maintenance_expense", "insurance_expense",
  "licence_tax_expense", "toll_parking_expense", "platform_fee",
  "customer_refund", "other_expense",
];

/** Validates an ISO calendar date without relying on the device timezone. */
export function isValidFleetDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

/** Returns UTC instants delimiting a Mozambique calendar month (UTC+02:00). */
export function getMaputoMonthRange(value: string): { from: string; to: string } {
  if (!/^\d{4}-\d{2}$/.test(value)) {
    throw new Error("Indique um mês válido no formato AAAA-MM.");
  }
  const [year, month] = value.split("-").map(Number);
  if (!Number.isInteger(year) || year < 1900 || year > 2200 || month < 1 || month > 12) {
    throw new Error("Indique um mês válido no formato AAAA-MM.");
  }
  const offsetMs = 2 * 60 * 60 * 1000;
  const from = Date.UTC(year, month - 1, 1) - offsetMs;
  const to = Date.UTC(year, month, 1) - offsetMs;
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}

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
  // PostgreSQL stores MZN amounts as numeric(18,2). Reject values that
  // would be rounded by the database or cannot be represented as safe cents.
  const cents = Math.round(input.amount * 100);
  if (!Number.isFinite(input.amount) || input.amount <= 0
      || !Number.isSafeInteger(cents)
      || Math.abs(input.amount * 100 - cents) > 1e-7) {
    throw new Error("O montante deve ser superior a zero e ter no máximo duas casas decimais.");
  }
  if (input.description.trim().length < 3 || input.description.trim().length > 500) {
    throw new Error("A descrição deve ter entre 3 e 500 caracteres.");
  }
  const paymentId = input.paymentTransactionId?.trim() ?? "";
  if ((input.sourceType === "payment") !== Boolean(paymentId)) {
    throw new Error("Associe um pagamento confirmado ou seleccione uma origem manual.");
  }
  if (paymentId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(paymentId)) {
    throw new Error("A referência do pagamento deve ser um identificador válido.");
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


export interface FleetOperationalDiscrepancy {
  code: "odometer_regression" | "activity_missing_odometer" | "financial_without_activity" | "payment_not_settled";
  severity: "warning" | "error";
  vehicleId: string | null;
  message: string;
}

/**
 * Cross-checks operational odometer events and finance attribution.
 * Missing links/readings are warnings; a decreasing odometer is an error.
 */
export function analyzeFleetOperationalDiscrepancies(input: {
  activities: readonly FleetActivity[];
  fuelRecords: readonly FleetFuelRecord[];
  maintenanceOrders: readonly FleetMaintenanceOrder[];
  financialRecords: readonly FleetFinancialAttribution[];
}): FleetOperationalDiscrepancy[] {
  const issues: FleetOperationalDiscrepancy[] = [];
  const events: Array<{ vehicleId: string; occurredAt: number; reading: number; source: string }> = [];

  for (const activity of input.activities) {
    if (activity.status === "completed" && (activity.odometer_start == null || activity.odometer_end == null)) {
      issues.push({
        code: "activity_missing_odometer", severity: "warning", vehicleId: activity.vehicle_id,
        message: "Actividade concluída sem leitura inicial e/ou final do odómetro.",
      });
    }
    if (activity.odometer_start != null && activity.started_at) {
      const occurredAt = Date.parse(activity.started_at);
      if (Number.isFinite(occurredAt) && Number.isFinite(activity.odometer_start)) {
        events.push({ vehicleId: activity.vehicle_id, occurredAt, reading: activity.odometer_start, source: "início de actividade" });
      }
    }
    if (activity.odometer_end != null && activity.completed_at) {
      const occurredAt = Date.parse(activity.completed_at);
      if (Number.isFinite(occurredAt) && Number.isFinite(activity.odometer_end)) {
        events.push({ vehicleId: activity.vehicle_id, occurredAt, reading: activity.odometer_end, source: "fim de actividade" });
      }
    }
  }

  for (const fuel of input.fuelRecords) {
    const occurredAt = Date.parse(fuel.filled_at);
    if (Number.isFinite(occurredAt) && Number.isFinite(fuel.odometer_reading)) {
      events.push({ vehicleId: fuel.vehicle_id, occurredAt, reading: fuel.odometer_reading, source: "abastecimento" });
    }
  }
  for (const order of input.maintenanceOrders) {
    if (order.odometer_reading == null) continue;
    const occurredAt = Date.parse(order.opened_at || order.created_at);
    if (Number.isFinite(occurredAt) && Number.isFinite(order.odometer_reading)) {
      events.push({ vehicleId: order.vehicle_id, occurredAt, reading: order.odometer_reading, source: "manutenção" });
    }
  }

  const byVehicle = new Map<string, typeof events>();
  for (const event of events) {
    const list = byVehicle.get(event.vehicleId) ?? [];
    list.push(event);
    byVehicle.set(event.vehicleId, list);
  }
  for (const [vehicleId, vehicleEvents] of byVehicle) {
    vehicleEvents.sort((a, b) => a.occurredAt - b.occurredAt);
    for (let index = 1; index < vehicleEvents.length; index += 1) {
      const previous = vehicleEvents[index - 1];
      const current = vehicleEvents[index];
      if (current.reading < previous.reading) {
        issues.push({
          code: "odometer_regression", severity: "error", vehicleId,
          message: `Odómetro decrescente: ${current.reading} km em ${current.source}, abaixo dos ${previous.reading} km registados anteriormente.`,
        });
      }
    }
  }

  for (const record of input.financialRecords) {
    if (record.status === "voided") continue;
    if (!record.vehicle_id || !record.activity_id) {
      issues.push({
        code: "financial_without_activity", severity: "warning", vehicleId: record.vehicle_id,
        message: "Movimento financeiro sem associação completa a viatura e actividade.",
      });
    }
    if (record.source_type === "payment" && record.payment_status !== "succeeded") {
      issues.push({
        code: "payment_not_settled", severity: "error", vehicleId: record.vehicle_id,
        message: "Movimento ligado a pagamento sem confirmação de liquidação pelo provedor.",
      });
    }
  }

  return issues;
}
