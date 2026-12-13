import type { SupabaseClient } from "@supabase/supabase-js";
import { collectAllPages } from "./pagination";
import {
  assertOrganizationId,
  validateDriverInput,
  validateActivityInput,
  validateFinancialAttributionInput,
  validateActivityCancellationReason,
  validateVehicleInput,
} from "./domain";
import type {
  FleetActivity,
  FleetDriver,
  FleetVehicleAssignment,
  FleetFinancialAttribution,
  FleetPurposeCode,
  FleetVehicle,
  FleetVehicleType,
  FleetOwnershipType,
  FleetMaintenanceOrder,
  FleetFuelRecord,
  FleetFuelType,
  FleetIncident,
  FleetIncidentStatus,
  FleetIncidentType,
  FleetIncidentSeverity,
  FleetVehicleStatus,
  FleetDriverStatus,
  FleetEntityHistory,
  FleetDailyClosure,
  FleetDailyClosureEvent,
} from "./types";

function throwIfError(error: { message: string } | null): void {
  if (error) throw new Error(error.message);
}

export async function listFleetVehicles(
  client: SupabaseClient, organizationId: string,
): Promise<FleetVehicle[]> {
  assertOrganizationId(organizationId);
  return collectAllPages(async (from, to) => {
    const { data, error } = await client.from("fleet_vehicles").select("*")
      .eq("organization_id", organizationId)
      .order("registration_number").order("id")
      .range(from, to);
    throwIfError(error);
    return (data ?? []) as FleetVehicle[];
  });
}

export async function listFleetDrivers(
  client: SupabaseClient, organizationId: string,
): Promise<FleetDriver[]> {
  assertOrganizationId(organizationId);
  return collectAllPages(async (from, to) => {
    const { data, error } = await client.from("fleet_drivers").select("*")
      .eq("organization_id", organizationId)
      .order("full_name").order("id")
      .range(from, to);
    throwIfError(error);
    return (data ?? []) as FleetDriver[];
  });
}

export async function createFleetVehicle(
  client: SupabaseClient,
  input: {
    organizationId: string; registrationNumber: string; make?: string; model?: string;
    manufactureYear?: number | null; vehicleType: FleetVehicleType;
    ownershipType: FleetOwnershipType; notes?: string; createdBy: string;
  },
): Promise<FleetVehicle> {
  assertOrganizationId(input.organizationId);
  validateVehicleInput(input);
  const { data, error } = await client.from("fleet_vehicles").insert({
    organization_id: input.organizationId,
    registration_number: input.registrationNumber.trim().toUpperCase(),
    make: input.make?.trim() || null,
    model: input.model?.trim() || null,
    manufacture_year: input.manufactureYear ?? null,
    vehicle_type: input.vehicleType,
    ownership_type: input.ownershipType,
    notes: input.notes?.trim() || null,
    created_by: input.createdBy,
  }).select("*").single();
  throwIfError(error);
  if (!data) throw new Error("Não foi possível registar a viatura.");
  return data as FleetVehicle;
}

export async function createFleetDriver(
  client: SupabaseClient,
  input: {
    organizationId: string; fullName: string; phone?: string; licenceNumber?: string;
    licenceExpiry?: string; notes?: string; createdBy: string;
  },
): Promise<FleetDriver> {
  assertOrganizationId(input.organizationId);
  validateDriverInput(input);
  const { data, error } = await client.from("fleet_drivers").insert({
    organization_id: input.organizationId,
    full_name: input.fullName.trim(),
    phone: input.phone?.trim() || null,
    licence_number: input.licenceNumber?.trim() || null,
    licence_expiry: input.licenceExpiry || null,
    notes: input.notes?.trim() || null,
    created_by: input.createdBy,
  }).select("*").single();
  throwIfError(error);
  if (!data) throw new Error("Não foi possível registar o motorista.");
  return data as FleetDriver;
}

export async function createFleetAssignment(
  client: SupabaseClient,
  input: { organizationId: string; vehicleId: string; driverId: string; createdBy: string },
): Promise<void> {
  assertOrganizationId(input.organizationId);
  const { error } = await client.from("fleet_vehicle_assignments").insert({
    organization_id: input.organizationId,
    vehicle_id: input.vehicleId,
    driver_id: input.driverId,
    created_by: input.createdBy,
  });
  throwIfError(error);
}

export async function listFleetActivities(
  client: SupabaseClient, organizationId: string, vehicleId?: string,
): Promise<FleetActivity[]> {
  assertOrganizationId(organizationId);
  return collectAllPages(async (from, to) => {
    let query = client.from("fleet_activities").select("*")
      .eq("organization_id", organizationId)
      .order("started_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false });
    if (vehicleId) query = query.eq("vehicle_id", vehicleId);
    const { data, error } = await query.range(from, to);
    throwIfError(error);
    return (data ?? []) as FleetActivity[];
  });
}


export async function createFleetActivity(
  client: SupabaseClient,
  input: {
    organizationId: string; vehicleId: string; driverId?: string | null;
    activityType: FleetActivity["activity_type"]; status: FleetActivity["status"];
    startedAt?: string | null; completedAt?: string | null;
    originLabel?: string; destinationLabel?: string;
    externalReference?: string; notes?: string;
    odometerStart?: number | null; odometerEnd?: number | null;
    createdBy: string;
  },
): Promise<FleetActivity> {
  assertOrganizationId(input.organizationId);
  validateActivityInput(input);
  const { data, error } = await client.from("fleet_activities").insert({
    organization_id: input.organizationId,
    vehicle_id: input.vehicleId,
    driver_id: input.driverId || null,
    activity_type: input.activityType,
    status: input.status,
    started_at: input.startedAt || null,
    completed_at: input.completedAt || null,
    origin_label: input.originLabel?.trim() || null,
    destination_label: input.destinationLabel?.trim() || null,
    external_reference: input.externalReference?.trim() || null,
    notes: input.notes?.trim() || null,
    odometer_start: input.odometerStart ?? null,
    odometer_end: input.odometerEnd ?? null,
    created_by: input.createdBy,
  }).select("*").single();
  throwIfError(error);
  if (!data) throw new Error("Não foi possível registar a actividade.");
  return data as FleetActivity;
}

export async function createFleetFinancialAttribution(
  client: SupabaseClient,
  input: {
    organizationId: string; recordType: "income" | "expense";
    purposeCode: FleetPurposeCode;
    sourceType: "payment" | "cash" | "bank_transfer" | "manual";
    paymentTransactionId?: string | null;
    vehicleId?: string | null; driverId?: string | null; activityId?: string | null;
    amount: number; occurredAt?: string; description: string; createdBy: string;
  },
): Promise<FleetFinancialAttribution> {
  assertOrganizationId(input.organizationId);
  validateFinancialAttributionInput(input);
  const { data, error } = await client.from("fleet_financial_attributions").insert({
    organization_id: input.organizationId,
    record_type: input.recordType,
    purpose_code: input.purposeCode,
    source_type: input.sourceType,
    payment_transaction_id: input.paymentTransactionId || null,
    vehicle_id: input.vehicleId || null,
    driver_id: input.driverId || null,
    activity_id: input.activityId || null,
    amount: input.amount,
    occurred_at: input.occurredAt || new Date().toISOString(),
    description: input.description.trim(),
    created_by: input.createdBy,
  }).select("*").single();
  throwIfError(error);
  if (!data) throw new Error("Não foi possível registar o movimento financeiro.");
  return data as FleetFinancialAttribution;
}

export async function listFleetFinancialAttributions(
  client: SupabaseClient,
  organizationId: string,
  options: { vehicleId?: string; from?: string; to?: string } = {},
): Promise<FleetFinancialAttribution[]> {
  assertOrganizationId(organizationId);
  // Read the live payment state with each attribution. A provider reversal can
  // arrive after the original attribution was created; the immutable attribution
  // row alone is therefore not sufficient to determine report eligibility.
  const records = await collectAllPages(async (from, to) => {
    let query = client.from("fleet_financial_attributions")
      .select("*, payment_transactions(status)")
      .eq("organization_id", organizationId)
      .order("occurred_at", { ascending: false })
      .order("id", { ascending: false });
    if (options.vehicleId) query = query.eq("vehicle_id", options.vehicleId);
    if (options.from) query = query.gte("occurred_at", options.from);
    if (options.to) query = query.lt("occurred_at", options.to);

    const { data, error } = await query.range(from, to);
    throwIfError(error);
    return data ?? [];
  });

  return records.map((row: any) => ({
    ...row,
    payment_status: row.payment_transactions?.status ?? null,
    payment_transactions: undefined,
  })) as FleetFinancialAttribution[];
}


export async function listFleetAssignments(
  client: SupabaseClient,
  organizationId: string,
  options: { includeClosed?: boolean } = {},
): Promise<FleetVehicleAssignment[]> {
  assertOrganizationId(organizationId);
  return collectAllPages(async (from, to) => {
    let query = client.from("fleet_vehicle_assignments").select("*")
      .eq("organization_id", organizationId)
      .order("started_at", { ascending: false })
      .order("id", { ascending: false });
    if (!options.includeClosed) query = query.eq("status", "active");
    const { data, error } = await query.range(from, to);
    throwIfError(error);
    return (data ?? []) as FleetVehicleAssignment[];
  });
}

export async function closeFleetAssignment(
  client: SupabaseClient,
  input: { organizationId: string; assignmentId: string },
): Promise<void> {
  assertOrganizationId(input.organizationId);
  const { data, error } = await client.from("fleet_vehicle_assignments")
    .update({ status: "closed", ended_at: new Date().toISOString() })
    .eq("id", input.assignmentId)
    .eq("organization_id", input.organizationId)
    .eq("status", "active")
    .select("id")
    .maybeSingle();
  throwIfError(error);
  if (!data) throw new Error("A afectação já foi encerrada ou não está disponível.");
}

export async function completeFleetActivity(
  client: SupabaseClient,
  input: { organizationId: string; activityId: string; odometerEnd?: number | null },
): Promise<void> {
  assertOrganizationId(input.organizationId);
  if (input.odometerEnd != null
      && (!Number.isFinite(input.odometerEnd) || input.odometerEnd < 0)) {
    throw new Error("O odómetro final deve ser igual ou superior a zero.");
  }
  const { data, error } = await client.from("fleet_activities")
    .update({
      status: "completed",
      completed_at: new Date().toISOString(),
      ...(input.odometerEnd == null ? {} : { odometer_end: input.odometerEnd }),
    })
    .eq("id", input.activityId)
    .eq("organization_id", input.organizationId)
    .eq("status", "in_progress")
    .select("id")
    .maybeSingle();
  throwIfError(error);
  if (!data) throw new Error("A actividade já foi concluída ou não está disponível.");
}


export async function startFleetActivity(
  client: SupabaseClient,
  input: { organizationId: string; activityId: string },
): Promise<void> {
  assertOrganizationId(input.organizationId);
  const { data, error } = await client.from("fleet_activities")
    .update({ status: "in_progress", started_at: new Date().toISOString() })
    .eq("id", input.activityId)
    .eq("organization_id", input.organizationId)
    .eq("status", "planned")
    .select("id")
    .maybeSingle();
  throwIfError(error);
  if (!data) throw new Error("A actividade já foi iniciada, cancelada ou não está disponível.");
}

export async function cancelFleetActivity(
  client: SupabaseClient,
  input: { organizationId: string; activityId: string; reason: string },
): Promise<void> {
  assertOrganizationId(input.organizationId);
  validateActivityCancellationReason(input.reason);
  const reason = input.reason.trim();

  const { data: current, error: readError } = await client.from("fleet_activities")
    .select("status,notes")
    .eq("id", input.activityId)
    .eq("organization_id", input.organizationId)
    .in("status", ["planned", "in_progress"])
    .maybeSingle();
  throwIfError(readError);
  if (!current) throw new Error("Só é possível cancelar actividades planeadas ou em curso.");

  const notes = [current.notes, `Motivo do cancelamento: ${reason}`]
    .filter((value): value is string => Boolean(value?.trim()))
    .join("\
");

  const { data, error } = await client.from("fleet_activities")
    .update({ status: "cancelled", notes })
    .eq("id", input.activityId)
    .eq("organization_id", input.organizationId)
    .eq("status", current.status)
    .select("id")
    .maybeSingle();
  throwIfError(error);
  if (!data) throw new Error("A actividade foi alterada entretanto. Actualize a lista e tente novamente.");
}

export async function listFleetMaintenanceOrders(
  client: SupabaseClient, organizationId: string, vehicleId?: string,
): Promise<FleetMaintenanceOrder[]> {
  assertOrganizationId(organizationId);
  return collectAllPages(async (from, to) => {
    let query = client.from("fleet_maintenance_orders").select("*")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false }).order("id", { ascending: false });
    if (vehicleId) query = query.eq("vehicle_id", vehicleId);
    const { data, error } = await query.range(from, to);
    throwIfError(error);
    return (data ?? []) as FleetMaintenanceOrder[];
  });
}

export async function createFleetMaintenanceOrder(
  client: SupabaseClient,
  input: {
    organizationId: string; vehicleId: string;
    orderType: FleetMaintenanceOrder["order_type"]; title: string;
    description?: string; supplierName?: string; odometerReading?: number | null;
    scheduledDate?: string | null; costAmount?: number;
    nextServiceOdometer?: number | null; nextServiceDate?: string | null;
    createdBy: string;
  },
): Promise<FleetMaintenanceOrder> {
  assertOrganizationId(input.organizationId);
  if (input.title.trim().length < 3 || input.title.trim().length > 180) {
    throw new Error("A descrição da intervenção deve ter entre 3 e 180 caracteres.");
  }
  if (!Number.isFinite(input.costAmount ?? 0) || (input.costAmount ?? 0) < 0) {
    throw new Error("O custo deve ser igual ou superior a zero.");
  }
  for (const [label, value] of [["quilometragem", input.odometerReading], ["próxima revisão", input.nextServiceOdometer]] as const) {
    if (value != null && (!Number.isFinite(value) || value < 0)) {
      throw new Error(`A ${label} deve ser igual ou superior a zero.`);
    }
  }
  if (input.odometerReading != null && input.nextServiceOdometer != null
      && input.nextServiceOdometer < input.odometerReading) {
    throw new Error("A próxima revisão não pode ter uma quilometragem inferior à actual.");
  }
  const { data, error } = await client.from("fleet_maintenance_orders").insert({
    organization_id: input.organizationId, vehicle_id: input.vehicleId,
    order_type: input.orderType, title: input.title.trim(),
    description: input.description?.trim() || null,
    supplier_name: input.supplierName?.trim() || null,
    odometer_reading: input.odometerReading ?? null,
    scheduled_date: input.scheduledDate || null,
    cost_amount: input.costAmount ?? 0,
    next_service_odometer: input.nextServiceOdometer ?? null,
    next_service_date: input.nextServiceDate || null,
    created_by: input.createdBy,
  }).select("*").single();
  throwIfError(error);
  if (!data) throw new Error("Não foi possível registar a ordem de manutenção.");
  return data as FleetMaintenanceOrder;
}

export async function updateFleetMaintenanceStatus(
  client: SupabaseClient,
  input: { organizationId: string; orderId: string; expectedUpdatedAt: string; status: FleetMaintenanceOrder["status"] },
): Promise<void> {
  assertOrganizationId(input.organizationId);
  if (!input.expectedUpdatedAt || !Number.isFinite(Date.parse(input.expectedUpdatedAt))) {
    throw new Error("Actualize a lista de manutenção antes de alterar o estado da ordem.");
  }
  const patch = input.status === "in_progress"
    ? { status: input.status, opened_at: new Date().toISOString() }
    : input.status === "completed"
      ? { status: input.status, completed_at: new Date().toISOString() }
      : { status: input.status };
  const { data, error } = await client.from("fleet_maintenance_orders")
    .update(patch).eq("id", input.orderId).eq("organization_id", input.organizationId)
    .eq("updated_at", input.expectedUpdatedAt)
    .in("status", ["planned", "in_progress"]).select("id").maybeSingle();
  throwIfError(error);
  if (!data) {
    const { data: latest, error: latestError } = await client.from("fleet_maintenance_orders")
      .select("id,updated_at").eq("id", input.orderId)
      .eq("organization_id", input.organizationId).maybeSingle();
    throwIfError(latestError);
    if (latest) throw new Error("Conflito de edição: esta ordem de manutenção foi alterada por outro utilizador. Actualize a lista e confirme novamente a transição.");
    throw new Error("A ordem já foi encerrada ou não está disponível.");
  }
}

export async function listFleetFuelRecords(
  client: SupabaseClient, organizationId: string, vehicleId?: string,
): Promise<FleetFuelRecord[]> {
  assertOrganizationId(organizationId);
  return collectAllPages(async (from, to) => {
    let query = client.from("fleet_fuel_records_effective").select("*")
      .eq("organization_id", organizationId)
      .order("filled_at", { ascending: false }).order("id", { ascending: false });
    if (vehicleId) query = query.eq("vehicle_id", vehicleId);
    const { data, error } = await query.range(from, to);
    throwIfError(error);
    return (data ?? []) as FleetFuelRecord[];
  });
}

export async function correctFleetFuelRecord(
  client: SupabaseClient,
  input: {
    organizationId: string;
    record: FleetFuelRecord;
    reason: string;
    odometerReading: number;
    litres: number;
    unitPrice: number;
    isVoided?: boolean;
  },
): Promise<void> {
  assertOrganizationId(input.organizationId);
  if (input.reason.trim().length < 5 || input.reason.trim().length > 500) {
    throw new Error("O motivo da correcção deve ter entre 5 e 500 caracteres.");
  }
  if (!Number.isFinite(input.odometerReading) || input.odometerReading < 0) {
    throw new Error("O odómetro corrigido deve ser igual ou superior a zero.");
  }
  if (!Number.isFinite(input.litres) || input.litres <= 0 || input.litres > 10000) {
    throw new Error("A quantidade corrigida deve ser superior a zero e não exceder 10.000.");
  }
  if (!Number.isFinite(input.unitPrice) || input.unitPrice <= 0) {
    throw new Error("O preço unitário corrigido deve ser superior a zero.");
  }
  const { error } = await client.rpc("correct_fleet_fuel_record", {
    p_fuel_record_id: input.record.id,
    p_reason: input.reason.trim(),
    p_corrected_filled_at: input.record.filled_at,
    p_corrected_odometer_reading: input.odometerReading,
    p_corrected_fuel_type: input.record.fuel_type,
    p_corrected_litres: input.litres,
    p_corrected_unit_price: input.unitPrice,
    p_corrected_station_name: input.record.station_name,
    p_corrected_is_full_tank: input.record.is_full_tank,
    p_corrected_receipt_reference: input.record.receipt_reference,
    p_corrected_notes: input.record.notes,
    p_is_voided: Boolean(input.isVoided),
  });
  throwIfError(error);
}


export async function createFleetFuelRecord(
  client: SupabaseClient,
  input: {
    organizationId: string; vehicleId: string; driverId?: string | null;
    filledAt?: string; odometerReading: number; fuelType: FleetFuelType;
    litres: number; unitPrice: number; stationName?: string;
    isFullTank?: boolean; receiptReference?: string; notes?: string; createdBy: string;
  },
): Promise<FleetFuelRecord> {
  assertOrganizationId(input.organizationId);
  if (!Number.isFinite(input.odometerReading) || input.odometerReading < 0) {
    throw new Error("O odómetro deve ser igual ou superior a zero.");
  }
  if (!Number.isFinite(input.litres) || input.litres <= 0 || input.litres > 10000) {
    throw new Error("A quantidade deve ser superior a zero e não exceder 10.000 litros.");
  }
  if (!Number.isFinite(input.unitPrice) || input.unitPrice <= 0) {
    throw new Error("O preço por litro/unidade deve ser superior a zero.");
  }
  if (input.filledAt && !Number.isFinite(Date.parse(input.filledAt))) {
    throw new Error("A data do abastecimento não é válida.");
  }
  const { data, error } = await client.from("fleet_fuel_records").insert({
    organization_id: input.organizationId, vehicle_id: input.vehicleId,
    driver_id: input.driverId || null, filled_at: input.filledAt || new Date().toISOString(),
    odometer_reading: input.odometerReading, fuel_type: input.fuelType,
    litres: input.litres, unit_price: input.unitPrice,
    station_name: input.stationName?.trim() || null,
    is_full_tank: Boolean(input.isFullTank),
    receipt_reference: input.receiptReference?.trim() || null,
    notes: input.notes?.trim() || null, created_by: input.createdBy,
  }).select("*").single();
  throwIfError(error);
  if (!data) throw new Error("Não foi possível registar o abastecimento.");
  return data as FleetFuelRecord;
}


export async function listFleetIncidents(
  client: SupabaseClient, organizationId: string, vehicleId?: string,
): Promise<FleetIncident[]> {
  assertOrganizationId(organizationId);
  return collectAllPages(async (from, to) => {
    let query = client.from("fleet_incidents").select("*")
      .eq("organization_id", organizationId)
      .order("occurred_at", { ascending: false }).order("id", { ascending: false });
    if (vehicleId) query = query.eq("vehicle_id", vehicleId);
    const { data, error } = await query.range(from, to);
    throwIfError(error);
    return (data ?? []) as FleetIncident[];
  });
}

export async function createFleetIncident(
  client: SupabaseClient,
  input: {
    organizationId: string; vehicleId: string; driverId?: string | null;
    incidentType: FleetIncidentType; severity: FleetIncidentSeverity;
    occurredAt: string; locationLabel?: string; description: string;
    peopleInvolved?: string; evidenceReference?: string; reportedBy: string;
  },
): Promise<FleetIncident> {
  assertOrganizationId(input.organizationId);
  if (!input.vehicleId) throw new Error("Seleccione a viatura associada à ocorrência.");
  if (!Number.isFinite(Date.parse(input.occurredAt))) throw new Error("Indique uma data e hora válidas.");
  if (input.description.trim().length < 5 || input.description.trim().length > 3000) {
    throw new Error("A descrição deve ter entre 5 e 3.000 caracteres.");
  }
  if (input.locationLabel && input.locationLabel.trim().length > 240) {
    throw new Error("A localização não pode exceder 240 caracteres.");
  }
  if (input.evidenceReference && input.evidenceReference.trim().length > 500) {
    throw new Error("A referência da evidência não pode exceder 500 caracteres.");
  }
  const { data, error } = await client.from("fleet_incidents").insert({
    organization_id: input.organizationId,
    vehicle_id: input.vehicleId,
    driver_id: input.driverId || null,
    incident_type: input.incidentType,
    severity: input.severity,
    occurred_at: input.occurredAt,
    location_label: input.locationLabel?.trim() || null,
    description: input.description.trim(),
    people_involved: input.peopleInvolved?.trim() || null,
    evidence_reference: input.evidenceReference?.trim() || null,
    reported_by: input.reportedBy,
  }).select("*").single();
  throwIfError(error);
  if (!data) throw new Error("Não foi possível registar a ocorrência.");
  return data as FleetIncident;
}

export async function updateFleetIncidentStatus(
  client: SupabaseClient,
  input: { organizationId: string; incidentId: string; expectedUpdatedAt: string; status: FleetIncidentStatus; resolutionNotes?: string },
): Promise<void> {
  assertOrganizationId(input.organizationId);
  if (!input.expectedUpdatedAt || !Number.isFinite(Date.parse(input.expectedUpdatedAt))) {
    throw new Error("Actualize a lista de ocorrências antes de alterar o estado.");
  }
  if (input.status === "resolved" || input.status === "closed") {
    if ((input.resolutionNotes ?? "").trim().length < 3) {
      throw new Error("Registe uma nota de resolução com pelo menos 3 caracteres.");
    }
  }
  const { data: current, error: readError } = await client.from("fleet_incidents")
    .select("status,updated_at").eq("id", input.incidentId)
    .eq("organization_id", input.organizationId).maybeSingle();
  throwIfError(readError);
  if (!current) throw new Error("A ocorrência não está disponível.");
  if (current.updated_at !== input.expectedUpdatedAt) {
    throw new Error("Conflito de edição: esta ocorrência foi alterada por outro utilizador. Actualize a lista e reveja o estado antes de continuar.");
  }
  const allowed: Record<string, string[]> = {
    reported: ["investigating", "resolved"],
    investigating: ["resolved"],
    resolved: ["closed"],
    closed: [],
  };
  if (!allowed[current.status]?.includes(input.status)) {
    throw new Error("A transição de estado da ocorrência não é permitida.");
  }
  const patch: Record<string, string> = { status: input.status };
  if (input.status === "resolved" || input.status === "closed") {
    patch.resolution_notes = input.resolutionNotes!.trim();
    patch.resolved_at = new Date().toISOString();
  }
  const { data, error } = await client.from("fleet_incidents")
    .update(patch).eq("id", input.incidentId)
    .eq("organization_id", input.organizationId).eq("status", current.status)
    .eq("updated_at", input.expectedUpdatedAt)
    .select("id").maybeSingle();
  throwIfError(error);
  if (!data) throw new Error("A ocorrência foi alterada entretanto. Actualize a lista e tente novamente.");
}


export async function updateFleetVehicle(
  client: SupabaseClient,
  input: {
    organizationId: string; vehicleId: string; expectedUpdatedAt: string; registrationNumber: string;
    make?: string; model?: string; manufactureYear?: number | null;
    vehicleType: FleetVehicleType; ownershipType: FleetOwnershipType;
    notes?: string; status: FleetVehicleStatus;
  },
): Promise<void> {
  assertOrganizationId(input.organizationId);
  validateVehicleInput(input);
  const { data, error } = await client.from("fleet_vehicles").update({
    registration_number: input.registrationNumber.trim().toUpperCase(),
    make: input.make?.trim() || null,
    model: input.model?.trim() || null,
    manufacture_year: input.manufactureYear ?? null,
    vehicle_type: input.vehicleType,
    ownership_type: input.ownershipType,
    notes: input.notes?.trim() || null,
    status: input.status,
  }).eq("id", input.vehicleId).eq("organization_id", input.organizationId)
    .eq("updated_at", input.expectedUpdatedAt)
    .select("id").maybeSingle();
  throwIfError(error);
  if (!data) {
    const { data: latest, error: latestError } = await client.from("fleet_vehicles")
      .select("id,updated_at").eq("id", input.vehicleId)
      .eq("organization_id", input.organizationId).maybeSingle();
    throwIfError(latestError);
    if (latest) throw new Error("Conflito de edição: esta viatura foi alterada por outro utilizador. Actualize a lista, reveja os dados mais recentes e reaplique a sua alteração.");
    throw new Error("A viatura não está disponível para actualização.");
  }
}

export async function updateFleetDriver(
  client: SupabaseClient,
  input: {
    organizationId: string; driverId: string; expectedUpdatedAt: string; fullName: string;
    phone?: string; licenceNumber?: string; licenceExpiry?: string | null;
    notes?: string; status: FleetDriverStatus;
  },
): Promise<void> {
  assertOrganizationId(input.organizationId);
  validateDriverInput(input);
  if (!input.expectedUpdatedAt || !Number.isFinite(Date.parse(input.expectedUpdatedAt))) {
    throw new Error("Actualize os dados do motorista antes de guardar as alterações.");
  }
  if (input.licenceExpiry && !/^\d{4}-\d{2}-\d{2}$/.test(input.licenceExpiry)) {
    throw new Error("A validade da carta deve usar o formato AAAA-MM-DD.");
  }
  const { data, error } = await client.from("fleet_drivers").update({
    full_name: input.fullName.trim(),
    phone: input.phone?.trim() || null,
    licence_number: input.licenceNumber?.trim() || null,
    licence_expiry: input.licenceExpiry || null,
    notes: input.notes?.trim() || null,
    status: input.status,
  }).eq("id", input.driverId).eq("organization_id", input.organizationId)
    .eq("updated_at", input.expectedUpdatedAt)
    .select("id").maybeSingle();
  throwIfError(error);
  if (!data) {
    const { data: latest, error: latestError } = await client.from("fleet_drivers")
      .select("id,updated_at").eq("id", input.driverId)
      .eq("organization_id", input.organizationId).maybeSingle();
    throwIfError(latestError);
    if (latest) throw new Error("Conflito de edição: este motorista foi alterado por outro utilizador. Actualize a lista, reveja os dados mais recentes e reaplique a sua alteração.");
    throw new Error("O motorista não está disponível para actualização.");
  }
}

export async function listFleetEntityHistory(
  client: SupabaseClient,
  organizationId: string,
  entityType?: FleetEntityHistory["entity_type"],
  entityId?: string,
): Promise<FleetEntityHistory[]> {
  assertOrganizationId(organizationId);
  return collectAllPages(async (from, to) => {
    let query = client.from("fleet_entity_history").select("*")
      .eq("organization_id", organizationId)
      .order("changed_at", { ascending: false }).order("id", { ascending: false });
    if (entityType) query = query.eq("entity_type", entityType);
    if (entityId) query = query.eq("entity_id", entityId);
    const { data, error } = await query.range(from, to);
    throwIfError(error);
    return (data ?? []) as FleetEntityHistory[];
  });
}


export async function listFleetDailyClosures(
  client: SupabaseClient, organizationId: string,
): Promise<FleetDailyClosure[]> {
  assertOrganizationId(organizationId);
  const { data, error } = await client.from("fleet_daily_closures").select("*")
    .eq("organization_id", organizationId)
    .order("close_date", { ascending: false }).order("id", { ascending: false })
    .range(0, 99);
  throwIfError(error);
  return (data ?? []) as FleetDailyClosure[];
}

export async function listFleetDailyClosureEvents(
  client: SupabaseClient, organizationId: string, closureId?: string,
): Promise<FleetDailyClosureEvent[]> {
  assertOrganizationId(organizationId);
  let query = client.from("fleet_daily_closure_events").select("*")
    .eq("organization_id", organizationId)
    .order("occurred_at", { ascending: false }).order("id", { ascending: false });
  if (closureId) query = query.eq("closure_id", closureId);
  const { data, error } = await query.range(0, 99);
  throwIfError(error);
  return (data ?? []) as FleetDailyClosureEvent[];
}

export async function closeFleetDailyClosure(
  client: SupabaseClient,
  input: {
    organizationId: string; closeDate: string;
    summary: Record<string, unknown>;
    discrepancySnapshot: Record<string, unknown>[];
    notes?: string;
  },
): Promise<FleetDailyClosure> {
  assertOrganizationId(input.organizationId);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.closeDate)
    || !Number.isFinite(Date.parse(input.closeDate + "T00:00:00Z"))
    || new Date(input.closeDate + "T00:00:00Z").toISOString().slice(0, 10) !== input.closeDate) {
    throw new Error("Indique uma data real para o fecho no formato AAAA-MM-DD.");
  }
  if (input.notes && input.notes.trim().length > 2000) {
    throw new Error("As observações não podem exceder 2.000 caracteres.");
  }
  const { data, error } = await client.rpc("close_fleet_daily_closure", {
    p_organization_id: input.organizationId,
    p_close_date: input.closeDate,
    p_summary: input.summary,
    p_discrepancy_snapshot: input.discrepancySnapshot,
    p_notes: input.notes?.trim() || null,
  });
  throwIfError(error);
  if (!data) throw new Error("Não foi possível confirmar o fecho diário.");
  return data as FleetDailyClosure;
}

export async function reopenFleetDailyClosure(
  client: SupabaseClient,
  input: { organizationId: string; closureId: string; reason: string },
): Promise<FleetDailyClosure> {
  assertOrganizationId(input.organizationId);
  if (input.reason.trim().length < 3 || input.reason.trim().length > 1000) {
    throw new Error("Indique o motivo da reabertura (3 a 1.000 caracteres).");
  }
  const { data, error } = await client.rpc("reopen_fleet_daily_closure", {
    p_organization_id: input.organizationId,
    p_closure_id: input.closureId,
    p_reason: input.reason.trim(),
  });
  throwIfError(error);
  if (!data) throw new Error("Não foi possível reabrir o fecho diário.");
  return data as FleetDailyClosure;
}
