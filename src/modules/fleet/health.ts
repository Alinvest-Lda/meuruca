import type {
  FleetActivity, FleetDriver, FleetFinancialAttribution, FleetIncident,
  FleetMaintenanceOrder, FleetVehicle, FleetFuelRecord,
} from "./types";

export type FleetHealthLevel = "critical" | "attention" | "healthy";
export interface FleetHealthAlert {
  code: "open_critical_incident" | "open_high_incident" | "maintenance_overdue"
    | "maintenance_due" | "licence_expired" | "licence_expiring"
    | "activity_without_driver" | "unsettled_payment";
  level: "critical" | "warning";
  entityId: string;
  message: string;
}
export interface FleetHealthSummary {
  level: FleetHealthLevel;
  vehicles: { total: number; active: number; inactive: number; inMaintenance: number };
  drivers: { total: number; active: number; inactive: number; suspended: number };
  activities: { planned: number; inProgress: number; completed: number; cancelled: number };
  maintenance: { open: number; overdue: number; dueSoon: number };
  incidents: { open: number; highOrCritical: number };
  finance: { confirmedIncomeMzn: number; confirmedExpenseMzn: number; netMzn: number; unsettledPayments: number; fuelCostMzn: number; completedMaintenanceCostMzn: number; directOperatingCostMzn: number };
  alerts: FleetHealthAlert[];
}

/**
 * Produces a cross-functional operational snapshot. It is intentionally
 * descriptive rather than a weighted score: every alert points to a record
 * that an operator can inspect and resolve.
 */
export function buildFleetHealthSummary(input: {
  vehicles: readonly FleetVehicle[];
  drivers: readonly FleetDriver[];
  activities: readonly FleetActivity[];
  maintenanceOrders: readonly FleetMaintenanceOrder[];
  incidents: readonly FleetIncident[];
  financialRecords: readonly FleetFinancialAttribution[];
  fuelRecords?: readonly FleetFuelRecord[];
  asOf?: string;
}): FleetHealthSummary {
  const asOf = input.asOf ?? new Date().toISOString();
  const now = Date.parse(asOf);
  if (!Number.isFinite(now)) throw new Error("A data de referência do estado da frota é inválida.");
  const maputoDateKey = (value: number) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Maputo", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date(value));
    const part = (type: string) => parts.find(item => item.type === type)?.value ?? "";
    return `${part("year")}-${part("month")}-${part("day")}`;
  };
  const today = maputoDateKey(now);
  const soon = maputoDateKey(now + 30 * 24 * 60 * 60 * 1000);
  const alerts: FleetHealthAlert[] = [];

  const maintenanceOpen = input.maintenanceOrders.filter(o => o.status === "planned" || o.status === "in_progress");
  let maintenanceOverdue = 0;
  let maintenanceDueSoon = 0;
  for (const order of maintenanceOpen) {
    if (!order.next_service_date) continue;
    if (order.next_service_date < today) {
      maintenanceOverdue += 1;
      alerts.push({ code: "maintenance_overdue", level: "critical", entityId: order.id,
        message: `Manutenção vencida: ${order.title}.` });
    } else if (order.next_service_date <= soon) {
      maintenanceDueSoon += 1;
      alerts.push({ code: "maintenance_due", level: "warning", entityId: order.id,
        message: `Manutenção a vencer: ${order.title}.` });
    }
  }

  for (const driver of input.drivers) {
    if (!driver.licence_expiry || driver.status !== "active") continue;
    if (driver.licence_expiry < today) {
      alerts.push({ code: "licence_expired", level: "critical", entityId: driver.id,
        message: `Carta de condução expirada: ${driver.full_name}.` });
    } else if (driver.licence_expiry <= soon) {
      alerts.push({ code: "licence_expiring", level: "warning", entityId: driver.id,
        message: `Carta de condução próxima do vencimento: ${driver.full_name}.` });
    }
  }

  for (const incident of input.incidents) {
    if (incident.status === "resolved" || incident.status === "closed") continue;
    if (incident.severity === "critical") alerts.push({
      code: "open_critical_incident", level: "critical", entityId: incident.id,
      message: "Incidente crítico ainda não resolvido.",
    });
    else if (incident.severity === "high") alerts.push({
      code: "open_high_incident", level: "warning", entityId: incident.id,
      message: "Incidente de severidade alta ainda não resolvido.",
    });
  }

  for (const activity of input.activities) {
    if (activity.status === "in_progress" && !activity.driver_id) alerts.push({
      code: "activity_without_driver", level: "warning", entityId: activity.id,
      message: "Actividade em curso sem motorista associado.",
    });
  }

  let confirmedIncomeMzn = 0;
  let confirmedExpenseMzn = 0;
  let unsettledPayments = 0;
  for (const record of input.financialRecords) {
    if (record.status !== "confirmed") continue;
    if (record.source_type === "payment" && record.payment_status !== "succeeded") {
      unsettledPayments += 1;
      alerts.push({ code: "unsettled_payment", level: "critical", entityId: record.id,
        message: "Movimento financeiro associado a pagamento não liquidado." });
      continue;
    }
    if (record.record_type === "income") confirmedIncomeMzn += record.amount;
    else confirmedExpenseMzn += record.amount;
  }

  const fuelCostMzn = (input.fuelRecords ?? []).filter(r => !r.is_voided).reduce((sum, r) => sum + r.total_amount, 0);
  const completedMaintenanceCostMzn = input.maintenanceOrders.filter(o => o.status === "completed").reduce((sum, o) => sum + o.cost_amount, 0);

  const countVehicle = (status: FleetVehicle["status"]) => input.vehicles.filter(v => v.status === status).length;
  const countDriver = (status: FleetDriver["status"]) => input.drivers.filter(d => d.status === status).length;
  const countActivity = (status: FleetActivity["status"]) => input.activities.filter(a => a.status === status).length;
  const openIncidents = input.incidents.filter(i => i.status !== "resolved" && i.status !== "closed");
  const highOrCritical = openIncidents.filter(i => i.severity === "high" || i.severity === "critical").length;
  const level: FleetHealthLevel = alerts.some(a => a.level === "critical") ? "critical"
    : alerts.length ? "attention" : "healthy";

  return {
    level,
    vehicles: { total: input.vehicles.length, active: countVehicle("active"),
      inactive: countVehicle("inactive"), inMaintenance: countVehicle("maintenance") },
    drivers: { total: input.drivers.length, active: countDriver("active"),
      inactive: countDriver("inactive"), suspended: countDriver("suspended") },
    activities: { planned: countActivity("planned"), inProgress: countActivity("in_progress"),
      completed: countActivity("completed"), cancelled: countActivity("cancelled") },
    maintenance: { open: maintenanceOpen.length, overdue: maintenanceOverdue, dueSoon: maintenanceDueSoon },
    incidents: { open: openIncidents.length, highOrCritical },
    finance: { confirmedIncomeMzn, confirmedExpenseMzn,
      netMzn: confirmedIncomeMzn - confirmedExpenseMzn, unsettledPayments, fuelCostMzn, completedMaintenanceCostMzn, directOperatingCostMzn: fuelCostMzn + completedMaintenanceCostMzn },
    alerts: alerts.sort((a, b) => (a.level === b.level ? a.code.localeCompare(b.code) : a.level === "critical" ? -1 : 1)),
  };
}
