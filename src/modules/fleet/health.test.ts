import { buildFleetHealthSummary } from "./health";
import type { FleetActivity, FleetDriver, FleetFinancialAttribution, FleetIncident, FleetMaintenanceOrder, FleetVehicle } from "./types";

const vehicle = { id: "v1", status: "active" } as FleetVehicle;
const driver = { id: "d1", full_name: "Motorista", status: "active", licence_expiry: "2027-01-15" } as FleetDriver;
const activity = { id: "a1", status: "in_progress", driver_id: null } as FleetActivity;
const maintenance = { id: "m1", title: "Revisão", status: "planned", next_service_date: "2026-12-20" } as FleetMaintenanceOrder;
const incident = { id: "i1", status: "reported", severity: "critical" } as FleetIncident;
const income = { id: "p1", status: "confirmed", source_type: "cash", record_type: "income", amount: 1200 } as FleetFinancialAttribution;
const expense = { id: "p2", status: "confirmed", source_type: "payment", payment_status: "pending", record_type: "expense", amount: 300 } as FleetFinancialAttribution;

describe("cross-functional fleet health summary", () => {
  it("joins operational, workforce, maintenance, incident and finance signals", () => {
    const result = buildFleetHealthSummary({
      vehicles: [vehicle], drivers: [driver], activities: [activity],
      maintenanceOrders: [maintenance, { ...maintenance, id: "m2", status: "completed", next_service_date: null, cost_amount: 450 }], incidents: [incident],
      financialRecords: [income, expense],
      fuelRecords: [
        { id: "f1", total_amount: 800, is_voided: false } as any,
        { id: "f2", total_amount: 200, is_voided: true } as any,
      ],
      asOf: "2026-12-12T08:00:00.000Z",
    });
    expect(result.level).toBe("critical");
    expect(result.vehicles.active).toBe(1);
    expect(result.activities.inProgress).toBe(1);
    expect(result.maintenance.dueSoon).toBe(1);
    expect(result.incidents.highOrCritical).toBe(1);
    expect(result.finance).toMatchObject({
      confirmedIncomeMzn: 1200, confirmedExpenseMzn: 0, netMzn: 1200, unsettledPayments: 1,
      fuelCostMzn: 800, completedMaintenanceCostMzn: 450, directOperatingCostMzn: 1250,
    });
    expect(result.alerts.map(a => a.code)).toEqual(expect.arrayContaining([
      "open_critical_incident", "activity_without_driver", "maintenance_due", "unsettled_payment",
    ]));
  });

  it("does not count settled financial records twice or include voided records", () => {
    const result = buildFleetHealthSummary({
      vehicles: [], drivers: [], activities: [], maintenanceOrders: [], incidents: [],
      financialRecords: [
        income,
        { ...income, id: "p3", record_type: "expense", amount: 200 },
        { ...income, id: "p4", status: "voided", amount: 900 },
      ],
      asOf: "2026-12-12T08:00:00.000Z",
    });
    expect(result.level).toBe("healthy");
    expect(result.finance).toMatchObject({
      confirmedIncomeMzn: 1200, confirmedExpenseMzn: 200, netMzn: 1000, unsettledPayments: 0,
    });
  });

  it("uses the Maputo calendar date around UTC midnight", () => {
    const result = buildFleetHealthSummary({
      vehicles: [], drivers: [{ ...driver, licence_expiry: "2026-12-11" }], activities: [],
      maintenanceOrders: [], incidents: [], financialRecords: [],
      asOf: "2026-12-11T23:30:00.000Z",
    });
    expect(result.alerts.map(alert => alert.code)).toContain("licence_expired");
  });

  it("rejects an invalid reference date", () => {
    expect(() => buildFleetHealthSummary({
      vehicles: [], drivers: [], activities: [], maintenanceOrders: [], incidents: [],
      financialRecords: [], asOf: "invalid",
    })).toThrow();
  });
});
