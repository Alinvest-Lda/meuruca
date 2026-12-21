import {
  analyzeFleetOperationalDiscrepancies,
  summarizeDriverFinancials,
  summarizeVehicleFinancials,
} from "./domain";
import type { FleetActivity, FleetFinancialAttribution } from "./types";

const activity: FleetActivity = {
  id: "activity-1",
  organization_id: "org-1",
  vehicle_id: "vehicle-1",
  driver_id: "driver-1",
  activity_type: "trip",
  status: "completed",
  started_at: "2026-12-10T08:00:00.000Z",
  completed_at: "2026-12-10T10:00:00.000Z",
  origin_label: "Maputo",
  destination_label: "Matola",
  external_reference: null,
  notes: null,
  odometer_start: 12000,
  odometer_end: 12035,
};

const income: FleetFinancialAttribution = {
  id: "income-1",
  organization_id: "org-1",
  record_type: "income",
  purpose_code: "trip_income",
  source_type: "cash",
  payment_transaction_id: null,
  vehicle_id: "vehicle-1",
  driver_id: "driver-1",
  activity_id: "activity-1",
  amount: 1250.5,
  currency: "MZN",
  occurred_at: "2026-12-10T10:05:00.000Z",
  description: "Receita da viagem",
  status: "confirmed",
  payment_status: null,
  voided_at: null,
  voided_by: null,
  void_reason: null,
};

const expense: FleetFinancialAttribution = {
  ...income,
  id: "expense-1",
  record_type: "expense",
  purpose_code: "fuel_expense",
  amount: 350.25,
  description: "Combustível da viagem",
};

const voided: FleetFinancialAttribution = {
  ...income,
  id: "voided-1",
  amount: 9999,
  status: "voided",
  voided_at: "2026-12-10T11:00:00.000Z",
  voided_by: "actor-1",
  void_reason: "Registo duplicado",
};

describe("fleet operational-to-financial contract", () => {
  it("reconciles a completed trip with its income and expenses", () => {
    const financialRecords = [income, expense];

    expect(analyzeFleetOperationalDiscrepancies({
      activities: [activity],
      fuelRecords: [],
      maintenanceOrders: [],
      financialRecords,
    })).toEqual([]);

    expect(summarizeVehicleFinancials(
      [...financialRecords, voided],
      "2026-12-01T00:00:00.000Z",
      "2027-01-01T00:00:00.000Z",
    )).toEqual([{
      vehicleId: "vehicle-1",
      incomeMzn: 1250.5,
      expenseMzn: 350.25,
      netMzn: 900.25,
      records: 2,
    }]);

    expect(summarizeDriverFinancials(
      [...financialRecords, voided],
      "2026-12-01T00:00:00.000Z",
      "2027-01-01T00:00:00.000Z",
    )).toEqual([{
      driverId: "driver-1",
      incomeMzn: 1250.5,
      expenseMzn: 350.25,
      netMzn: 900.25,
      records: 2,
    }]);
  });

  it("flags financial entries detached from the activity and vehicle", () => {
    const detached = { ...income, id: "detached-1", activity_id: null, vehicle_id: null };
    const issues = analyzeFleetOperationalDiscrepancies({
      activities: [activity],
      fuelRecords: [],
      maintenanceOrders: [],
      financialRecords: [detached],
    });

    expect(issues.map((issue) => issue.code)).toContain("financial_without_activity");
    expect(issues.some((issue) => issue.severity === "warning")).toBe(true);
  });

  it("detects odometer regressions across successive activities", () => {
    const nextActivity: FleetActivity = {
      ...activity,
      id: "activity-2",
      started_at: "2026-12-10T11:00:00.000Z",
      completed_at: "2026-12-10T12:00:00.000Z",
      odometer_start: 12030,
      odometer_end: 12045,
    };
    const issues = analyzeFleetOperationalDiscrepancies({
      activities: [activity, nextActivity],
      fuelRecords: [],
      maintenanceOrders: [],
      financialRecords: [],
    });

    expect(issues.some((issue) => issue.code === "odometer_regression"
      && issue.severity === "error" && issue.vehicleId === "vehicle-1")).toBe(true);
  });

  it("warns when a completed activity has no odometer readings", () => {
    const incomplete: FleetActivity = {
      ...activity,
      id: "activity-without-odometer",
      odometer_start: null,
      odometer_end: null,
    };
    const issues = analyzeFleetOperationalDiscrepancies({
      activities: [incomplete],
      fuelRecords: [],
      maintenanceOrders: [],
      financialRecords: [],
    });

    expect(issues.some((issue) => issue.code === "activity_missing_odometer"
      && issue.severity === "warning")).toBe(true);
  });

  it("flags provider payments that have not reached succeeded state", () => {
    const unsettled = {
      ...income,
      id: "unsettled-1",
      source_type: "payment" as const,
      payment_transaction_id: "payment-1",
      payment_status: "indeterminate" as const,
    };
    const issues = analyzeFleetOperationalDiscrepancies({
      activities: [activity],
      fuelRecords: [],
      maintenanceOrders: [],
      financialRecords: [unsettled],
    });

    expect(issues.map((issue) => issue.code)).toContain("payment_not_settled");
    expect(issues.some((issue) => issue.severity === "error")).toBe(true);
  });
});
