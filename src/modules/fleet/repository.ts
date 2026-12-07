import type { SupabaseClient } from "@supabase/supabase-js";
import {
  assertOrganizationId,
  validateDriverInput,
  validateVehicleInput,
} from "./domain";
import type {
  FleetActivity,
  FleetDriver,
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
  const { data, error } = await client.from("fleet_vehicles").select("*")
    .eq("organization_id", organizationId).order("registration_number");
  throwIfError(error);
  return (data ?? []) as FleetVehicle[];
}

export async function listFleetDrivers(
  client: SupabaseClient, organizationId: string,
): Promise<FleetDriver[]> {
  assertOrganizationId(organizationId);
  const { data, error } = await client.from("fleet_drivers").select("*")
    .eq("organization_id", organizationId).order("full_name");
  throwIfError(error);
  return (data ?? []) as FleetDriver[];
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
  let query = client.from("fleet_activities").select("*")
    .eq("organization_id", organizationId).order("started_at", { ascending: false });
  if (vehicleId) query = query.eq("vehicle_id", vehicleId);
  const { data, error } = await query.limit(100);
  throwIfError(error);
  return (data ?? []) as FleetActivity[];
}
