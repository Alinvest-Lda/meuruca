import {
  isValidFleetDateKey,
  getMaputoMonthRange,
  assertOrganizationId,
  calculateFuelEfficiency,
  summarizeVehicleFinancials,
  summarizeDriverFinancials,
  validateDriverInput,
  validateActivityInput,
  validateActivityCancellationReason,
  validateFinancialAttributionInput,
  validateFinancialPurpose,
  validateVehicleInput,
  validateFleetIncidentInput,
  validateFleetIncidentResolution,
  validateFleetVehicleStatusTransition,
  validateFleetDriverStatusTransition,
  analyzeFleetOperationalDiscrepancies,
} from "./domain";
import type { FleetFinancialAttribution } from "./types";

const base: FleetFinancialAttribution = {
  id: "1", organization_id: "org", record_type: "income", purpose_code: "trip_income",
  source_type: "cash", payment_transaction_id: null, vehicle_id: "vehicle-1",
  driver_id: null, activity_id: null, amount: 500, currency: "MZN",
  occurred_at: "2026-12-01T10:00:00.000Z", description: "Receita de viagem",
  status: "confirmed", payment_status: null, voided_at: null, voided_by: null, void_reason: null,
};

describe("Maputo daily reporting dates", () => {
  it("accepts real calendar dates and rejects impossible dates", () => {
    expect(isValidFleetDateKey("2026-12-08")).toBe(true);
    expect(isValidFleetDateKey("2026-02-29")).toBe(false);
    expect(isValidFleetDateKey("2026-13-01")).toBe(false);
    expect(isValidFleetDateKey("2026-2-01")).toBe(false);
  });

  it("uses UTC+02:00 boundaries for a Maputo calendar month", () => {
    expect(getMaputoMonthRange("2026-12")).toEqual({
      from: "2026-11-30T22:00:00.000Z",
      to: "2026-12-31T22:00:00.000Z",
    });
  });

  it("rejects malformed month values", () => {
    expect(() => getMaputoMonthRange("2026-13")).toThrow();
    expect(() => getMaputoMonthRange("2026-2")).toThrow();
  });
});

describe("fleet domain validation", () => {
  it("calculates consumption only between two full-tank fills", () => {
    expect(calculateFuelEfficiency(
      { odometer_reading: 10000, is_full_tank: true },
      { odometer_reading: 10400, litres: 40, is_full_tank: true },
    )).toBe(10);
    expect(calculateFuelEfficiency(
      { odometer_reading: 10000, is_full_tank: false },
      { odometer_reading: 10400, litres: 40, is_full_tank: true },
    )).toBeNull();
    expect(() => calculateFuelEfficiency(
      { odometer_reading: 10400, is_full_tank: true },
      { odometer_reading: 10300, litres: 40, is_full_tank: true },
    )).toThrow();
  });

  it("accepts a valid vehicle registration and year", () => {
    expect(() => validateVehicleInput({ registrationNumber: "AAA-123-MZ", manufactureYear: 2020 })).not.toThrow();
  });

  it("rejects invalid vehicle registration and year", () => {
    expect(() => validateVehicleInput({ registrationNumber: "A", manufactureYear: 2200 })).toThrow();
  });

  it("validates Mozambican driver phone format", () => {
    expect(() => validateDriverInput({ fullName: "Motorista", phone: "+258 84 123 4567" })).not.toThrow();
    expect(() => validateDriverInput({ fullName: "M", phone: "841234567" })).toThrow();
  });

  it("requires a valid organization UUID", () => {
    expect(() => assertOrganizationId("cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd")).not.toThrow();
    expect(() => assertOrganizationId("not-an-id")).toThrow();
  });

  it("validates activity chronology and odometer readings", () => {
    expect(() => validateActivityInput({
      activityType: "trip",
      startedAt: "2026-12-01T08:00:00.000Z",
      completedAt: "2026-12-01T09:00:00.000Z",
      odometerStart: 12000,
      odometerEnd: 12025,
    })).not.toThrow();
    expect(() => validateActivityInput({
      activityType: "trip",
      startedAt: "2026-12-01T09:00:00.000Z",
      completedAt: "2026-12-01T08:00:00.000Z",
    })).toThrow();
    expect(() => validateActivityInput({
      activityType: "trip", odometerStart: 12000, odometerEnd: 11900,
    })).toThrow();
  });

  it("requires a meaningful cancellation reason", () => {
    expect(() => validateActivityCancellationReason("Alteração do pedido do cliente")).not.toThrow();
    expect(() => validateActivityCancellationReason("  ")).toThrow();
    expect(() => validateActivityCancellationReason("ok")).toThrow();
    expect(() => validateActivityCancellationReason("x".repeat(501))).toThrow();
  });

  it("requires manual/payment source and amount consistency", () => {
    expect(() => validateFinancialAttributionInput({
      recordType: "expense", purposeCode: "fuel_expense", sourceType: "cash",
      amount: 800, description: "Abastecimento",
    })).not.toThrow();
    expect(() => validateFinancialAttributionInput({
      recordType: "income", purposeCode: "trip_income", sourceType: "payment",
      amount: 500, description: "Receita sem referência", paymentTransactionId: null,
    })).toThrow();
    expect(() => validateFinancialAttributionInput({
      recordType: "expense", purposeCode: "fuel_expense", sourceType: "manual",
      amount: 0, description: "Combustível",
    })).toThrow();
    expect(() => validateFinancialAttributionInput({
      recordType: "expense", purposeCode: "fuel_expense", sourceType: "cash",
      amount: 100.123, description: "Combustível",
    })).toThrow();
    expect(() => validateFinancialAttributionInput({
      recordType: "expense", purposeCode: "fuel_expense", sourceType: "cash",
      amount: Number.MAX_SAFE_INTEGER, description: "Combustível",
    })).toThrow();
    expect(() => validateFinancialAttributionInput({
      recordType: "income", purposeCode: "trip_income", sourceType: "payment",
      paymentTransactionId: "   ", amount: 100, description: "Receita da viagem",
    })).toThrow();
    expect(() => validateFinancialAttributionInput({
      recordType: "income", purposeCode: "trip_income", sourceType: "payment",
      paymentTransactionId: "not-a-uuid", amount: 100, description: "Receita da viagem",
    })).toThrow();
    expect(() => validateFinancialAttributionInput({
      recordType: "income", purposeCode: "trip_income", sourceType: "payment",
      paymentTransactionId: "cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd",
      amount: 100, description: "Receita da viagem",
    })).not.toThrow();
    expect(() => validateFinancialAttributionInput({
      recordType: "expense", purposeCode: "fuel_expense", sourceType: "cash",
      amount: 100.25, description: "Combustível",
    })).not.toThrow();
  });

  it("keeps income and expense purposes separate", () => {
    expect(() => validateFinancialPurpose("income", "trip_income")).not.toThrow();
    expect(() => validateFinancialPurpose("expense", "fuel_expense")).not.toThrow();
    expect(() => validateFinancialPurpose("income", "fuel_expense")).toThrow();
  });
});

describe("vehicle financial summary", () => {
  it("totals confirmed records by vehicle and excludes voided/out-of-period records", () => {
    const records = [
      base,
      { ...base, id: "2", record_type: "expense", purpose_code: "fuel_expense",
        amount: 100, occurred_at: "2026-12-02T10:00:00.000Z" },
      { ...base, id: "3", status: "voided", amount: 900 },
      { ...base, id: "4", vehicle_id: "vehicle-2", occurred_at: "2027-01-01T00:00:00.000Z" },
      { ...base, id: "5", vehicle_id: null, amount: 300 },
    ] as FleetFinancialAttribution[];

    expect(summarizeVehicleFinancials(records, "2026-12-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z"))
      .toEqual([{
        vehicleId: "vehicle-1", incomeMzn: 500, expenseMzn: 100, netMzn: 400, records: 2,
      }]);
  });

  it("excludes provider-reversed payments from vehicle and driver results", () => {
    const records = [
      { ...base, id: "manual", amount: 300, source_type: "cash" as const },
      { ...base, id: "paid", amount: 700, source_type: "payment" as const,
        payment_transaction_id: "payment-1", payment_status: "succeeded" as const,
        driver_id: "driver-1" },
      { ...base, id: "reversed", amount: 900, source_type: "payment" as const,
        payment_transaction_id: "payment-2", payment_status: "reversed" as const,
        driver_id: "driver-1" },
    ] as FleetFinancialAttribution[];

    expect(summarizeVehicleFinancials(records, "2026-12-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z"))
      .toEqual([{ vehicleId: "vehicle-1", incomeMzn: 1000, expenseMzn: 0, netMzn: 1000, records: 2 }]);
    expect(summarizeDriverFinancials(records, "2026-12-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z"))
      .toEqual([{ driverId: "driver-1", incomeMzn: 700, expenseMzn: 0, netMzn: 700, records: 1 }]);
  });

  it("rejects an invalid reporting period", () => {
    expect(() => summarizeVehicleFinancials([], "2027-01-01", "2026-01-01")).toThrow();
  });

  it("aggregates confirmed income and expenses by driver for the selected period", () => {
    const records = [
      { ...base, id: "d1", driver_id: "driver-1", amount: 700 },
      { ...base, id: "d2", driver_id: "driver-1", record_type: "expense",
        purpose_code: "fuel_expense", amount: 200 },
      { ...base, id: "d3", driver_id: "driver-2", amount: 400 },
      { ...base, id: "d4", driver_id: "driver-1", status: "voided", amount: 900 },
      { ...base, id: "d5", driver_id: "driver-1", occurred_at: "2027-01-01T00:00:00.000Z" },
    ] as FleetFinancialAttribution[];

    expect(summarizeDriverFinancials(records, "2026-12-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z"))
      .toEqual([
        { driverId: "driver-1", incomeMzn: 700, expenseMzn: 200, netMzn: 500, records: 2 },
        { driverId: "driver-2", incomeMzn: 400, expenseMzn: 0, netMzn: 400, records: 1 },
      ]);
  });
});


describe("fleet incident validation", () => {
  it("accepts valid incident details and evidence references", () => {
    expect(() => validateFleetIncidentInput({
      occurredAt: "2026-12-08T05:00:00.000Z",
      description: "A viatura sofreu uma avaria mecânica.",
      locationLabel: "Matola",
      evidenceReference: "storage/incidents/photo-1.jpg",
    })).not.toThrow();
  });

  it("rejects invalid date, short description and oversized references", () => {
    expect(() => validateFleetIncidentInput({
      occurredAt: "invalid", description: "Descrição suficiente",
    })).toThrow();
    expect(() => validateFleetIncidentInput({
      occurredAt: "2026-12-08T05:00:00.000Z", description: "abc",
    })).toThrow();
    expect(() => validateFleetIncidentInput({
      occurredAt: "2026-12-08T05:00:00.000Z", description: "Descrição válida",
      evidenceReference: "x".repeat(501),
    })).toThrow();
  });

  it("requires resolution notes only when resolving or closing", () => {
    expect(() => validateFleetIncidentResolution("investigating", "")).not.toThrow();
    expect(() => validateFleetIncidentResolution("resolved", "Reparado e testado")).not.toThrow();
    expect(() => validateFleetIncidentResolution("closed", "ok")).toThrow();
  });
});


describe("fleet entity lifecycle transitions", () => {
  it("accepts valid vehicle status transitions", () => {
    expect(() => validateFleetVehicleStatusTransition("active","maintenance")).not.toThrow();
    expect(() => validateFleetVehicleStatusTransition("maintenance","active")).not.toThrow();
    expect(() => validateFleetVehicleStatusTransition("inactive","active")).not.toThrow();
  });

  it("rejects invalid vehicle status transitions", () => {
    expect(() => validateFleetVehicleStatusTransition("active","active")).not.toThrow();
    expect(() => validateFleetVehicleStatusTransition("active","unknown" as never)).toThrow();
  });

  it("accepts valid driver activation, deactivation and suspension transitions", () => {
    expect(() => validateFleetDriverStatusTransition("active","suspended")).not.toThrow();
    expect(() => validateFleetDriverStatusTransition("suspended","active")).not.toThrow();
    expect(() => validateFleetDriverStatusTransition("inactive","suspended")).not.toThrow();
  });
});


describe("fleet operational discrepancy analysis", () => {
  it("detects odometer regression across activities and fuel records", () => {
    const activity = {
      id: "a1", organization_id: "org", vehicle_id: "v1", driver_id: null,
      activity_type: "trip", status: "completed",
      started_at: "2026-12-01T08:00:00.000Z", completed_at: "2026-12-01T10:00:00.000Z",
      origin_label: null, destination_label: null, external_reference: null, notes: null,
      odometer_start: 1000, odometer_end: 1050,
    } as const;
    const fuel = {
      id: "f1", organization_id: "org", vehicle_id: "v1", driver_id: null,
      filled_at: "2026-12-01T11:00:00.000Z", odometer_reading: 1030,
      fuel_type: "diesel", litres: 30, unit_price: 90, total_amount: 2700,
      station_name: null, is_full_tank: true, receipt_reference: null, notes: null,
      created_at: "2026-12-01T11:00:00.000Z",
    } as const;
    const issues = analyzeFleetOperationalDiscrepancies({
      activities: [activity], fuelRecords: [fuel], maintenanceOrders: [], financialRecords: [],
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].code).toBe("odometer_regression");
    expect(issues[0].severity).toBe("error");
  });

  it("flags completed activities missing odometer and unlinked financial records", () => {
    const activity = {
      id: "a2", organization_id: "org", vehicle_id: "v1", driver_id: null,
      activity_type: "trip", status: "completed", started_at: null, completed_at: null,
      origin_label: null, destination_label: null, external_reference: null, notes: null,
      odometer_start: null, odometer_end: null,
    } as const;
    const issues = analyzeFleetOperationalDiscrepancies({
      activities: [activity], fuelRecords: [], maintenanceOrders: [],
      financialRecords: [{ ...base, activity_id: null }],
    });
    expect(issues.map((issue) => issue.code)).toEqual([
      "activity_missing_odometer", "financial_without_activity",
    ]);
    expect(issues.every((issue) => issue.severity === "warning")).toBe(true);
  });

  it("does not count voided records or settled electronic payments as discrepancies", () => {
    const settled = {
      ...base, source_type: "payment" as const, payment_transaction_id: "p1",
      payment_status: "succeeded" as const, activity_id: "a1",
    };
    const voided = { ...base, id: "void", status: "voided" as const, activity_id: null };
    expect(analyzeFleetOperationalDiscrepancies({
      activities: [], fuelRecords: [], maintenanceOrders: [],
      financialRecords: [settled, voided],
    })).toEqual([]);
  });
});
