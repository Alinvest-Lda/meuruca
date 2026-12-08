import type { SupabaseClient } from "@supabase/supabase-js";
import { collectAllPages } from "./pagination";
import {
  assertOrganizationId,
  validateDriverInput,
  validateActivityInput,
  validateFinancialAttributionInput,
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
  const reason = input.reason.trim();
  if (reason.length < 3 || reason.length > 500) {
    throw new Error("O motivo do cancelamento deve ter entre 3 e 500 caracteres.");
  }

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
    .join("\\n");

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
