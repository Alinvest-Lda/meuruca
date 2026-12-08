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
