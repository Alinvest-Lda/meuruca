export type FleetVehicleType = "car" | "motorcycle" | "van" | "truck" | "other";
export type FleetOwnershipType = "owned" | "rented" | "leased";
export type FleetVehicleStatus = "active" | "inactive" | "maintenance";
export type FleetDriverStatus = "active" | "inactive" | "suspended";
export type FleetActivityType = "trip" | "delivery" | "rental" | "private_hire" | "other";
export type FleetActivityStatus = "planned" | "in_progress" | "completed" | "cancelled";
export type FleetPurposeCode =
  | "trip_income" | "delivery_income" | "vehicle_rental_income" | "driver_payout"
  | "fuel_expense" | "maintenance_expense" | "insurance_expense"
  | "licence_tax_expense" | "toll_parking_expense" | "platform_fee"
  | "customer_refund" | "other_income" | "other_expense";

export interface FleetVehicle {
  id: string;
  organization_id: string;
  registration_number: string;
  make: string | null;
  model: string | null;
  manufacture_year: number | null;
  vehicle_type: FleetVehicleType;
  ownership_type: FleetOwnershipType;
  status: FleetVehicleStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface FleetDriver {
  id: string;
  organization_id: string;
  user_id: string | null;
  full_name: string;
  phone: string | null;
  licence_number: string | null;
  licence_expiry: string | null;
  status: FleetDriverStatus;
  notes: string | null;
  updated_at: string;
}

export interface FleetActivity {
  id: string;
  organization_id: string;
  vehicle_id: string;
  driver_id: string | null;
  activity_type: FleetActivityType;
  status: FleetActivityStatus;
  started_at: string | null;
  completed_at: string | null;
  origin_label: string | null;
  destination_label: string | null;
  external_reference: string | null;
  notes: string | null;
  odometer_start: number | null;
  odometer_end: number | null;
}

export interface FleetFinancialAttribution {
  id: string;
  organization_id: string;
  record_type: "income" | "expense";
  purpose_code: FleetPurposeCode;
  source_type: "payment" | "cash" | "bank_transfer" | "manual";
  payment_transaction_id: string | null;
  vehicle_id: string | null;
  driver_id: string | null;
  activity_id: string | null;
  amount: number;
  currency: "MZN";
  occurred_at: string;
  description: string;
  status: "confirmed" | "voided";
  /** Current provider state for payment-linked records; required to treat reversals safely. */
  payment_status: "created" | "pending" | "indeterminate" | "succeeded" | "failed" | "expired" | "reversed" | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
}

export interface VehicleFinancialSummary {
  vehicleId: string;
  incomeMzn: number;
  expenseMzn: number;
  netMzn: number;
  records: number;
}

export interface FleetVehicleAssignment {
  id: string;
  organization_id: string;
  vehicle_id: string;
  driver_id: string;
  assignment_type: "primary" | "temporary";
  started_at: string;
  ended_at: string | null;
  status: "active" | "closed";
}

export interface DriverFinancialSummary {
  driverId: string;
  incomeMzn: number;
  expenseMzn: number;
  netMzn: number;
  records: number;
}

export type FleetMaintenanceOrderType = "preventive" | "corrective";
export type FleetMaintenanceStatus = "planned" | "in_progress" | "completed" | "cancelled";
export interface FleetMaintenanceOrder {
  id: string;
  organization_id: string;
  vehicle_id: string;
  order_type: FleetMaintenanceOrderType;
  status: FleetMaintenanceStatus;
  title: string;
  description: string | null;
  supplier_name: string | null;
  odometer_reading: number | null;
  scheduled_date: string | null;
  opened_at: string | null;
  completed_at: string | null;
  cost_amount: number;
  currency: "MZN";
  next_service_odometer: number | null;
  next_service_date: string | null;
  created_at: string;
  updated_at: string;
}
export type FleetFuelType = "petrol" | "diesel" | "electric" | "lpg" | "other";
export interface FleetFuelRecord {
  id: string;
  organization_id: string;
  vehicle_id: string;
  driver_id: string | null;
  filled_at: string;
  odometer_reading: number;
  fuel_type: FleetFuelType;
  litres: number;
  unit_price: number;
  total_amount: number;
  station_name: string | null;
  is_full_tank: boolean;
  receipt_reference: string | null;
  notes: string | null;
  created_at: string;
  is_voided?: boolean;
  correction_reason?: string | null;
  corrected_at?: string | null;
}


export type FleetIncidentType = "accident" | "damage" | "breakdown" | "theft" | "traffic_fine" | "safety" | "other";
export type FleetIncidentSeverity = "low" | "medium" | "high" | "critical";
export type FleetIncidentStatus = "reported" | "investigating" | "resolved" | "closed";
export interface FleetIncident {
  id: string;
  organization_id: string;
  vehicle_id: string;
  driver_id: string | null;
  incident_type: FleetIncidentType;
  severity: FleetIncidentSeverity;
  status: FleetIncidentStatus;
  occurred_at: string;
  location_label: string | null;
  description: string;
  people_involved: string | null;
  evidence_reference: string | null;
  resolution_notes: string | null;
  resolved_at: string | null;
  reported_by: string;
  created_at: string;
  updated_at: string;
}


export interface FleetEntityHistory {
  id: string;
  organization_id: string;
  entity_type: "vehicle" | "driver";
  entity_id: string;
  action: "created" | "profile_updated" | "status_changed";
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  changed_by: string | null;
  changed_at: string;
}


export type FleetDailyClosureStatus = "closed" | "reopened";
export interface FleetDailyClosure {
  id: string;
  organization_id: string;
  close_date: string;
  status: FleetDailyClosureStatus;
  summary: Record<string, unknown>;
  discrepancy_snapshot: Record<string, unknown>[];
  notes: string | null;
  closed_by: string;
  closed_at: string;
  reopened_by: string | null;
  reopened_at: string | null;
  reopen_reason: string | null;
  created_at: string;
  updated_at: string;
}
export interface FleetDailyClosureEvent {
  id: string;
  organization_id: string;
  closure_id: string;
  event_type: "closed" | "reopened";
  reason: string | null;
  actor_id: string;
  occurred_at: string;
}
