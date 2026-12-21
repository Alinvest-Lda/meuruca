import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator, AppState, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import * as Network from "expo-network";
import { supabase } from "@/lib/supabase";
import {
  closeFleetAssignment, completeFleetActivity, createFleetFinancialAttribution,
  listFleetActivities, listFleetAssignments, listFleetDrivers,
  listFleetFinancialAttributions, listFleetVehicles, startFleetActivity, cancelFleetActivity,
  listFleetMaintenanceOrders, updateFleetMaintenanceStatus,
  correctFleetFuelRecord, listFleetFuelRecords,
  listFleetIncidents, updateFleetIncidentStatus,
  updateFleetVehicle, updateFleetDriver, listFleetEntityHistory,
  listFleetDailyClosures, listFleetDailyClosureEvents, closeFleetDailyClosure, reopenFleetDailyClosure,
} from "@/modules/fleet/repository";
import { analyzeFleetOperationalDiscrepancies, calculateFuelEfficiency, getMaputoMonthRange, isValidFleetDateKey, summarizeDriverFinancials, summarizeVehicleFinancials } from "@/modules/fleet/domain";
import { buildFleetHealthSummary } from "@/modules/fleet/health";
import type {
  FleetActivity, FleetActivityType, FleetDriver, FleetPurposeCode, FleetVehicle, FleetVehicleAssignment, FleetVehicleType,
  FleetMaintenanceOrder, FleetFuelRecord, FleetFuelType, FleetIncident,
  FleetIncidentType, FleetIncidentSeverity, FleetVehicleStatus, FleetDriverStatus, FleetEntityHistory, FleetDailyClosure, FleetDailyClosureEvent,
} from "@/modules/fleet/types";
import { getOfflineQueueCounts } from "@/storage/offline-queue";
import { synchronizeOfflineQueue } from "@/storage/offline-sync";
import { createSupabaseOfflineSyncTransport } from "@/storage/supabase-offline-transport";
import { synchronizeFleetPendingWork } from "@/storage/fleet-sync-coordinator";
import { saveFleetCreate } from "@/storage/fleet-offline-create";
import { classifyFleetDocumentExpiry, createFleetDocument, createFleetDocumentSignedUrl, listFleetDocuments, synchronizeQueuedFleetDocumentUploads } from "@/storage/fleet-documents";
import { inspectFleetDocumentUploadFile, restoreFleetDocumentUploadFile } from "@/storage/fleet-document-queue";
import type { FleetDocument, FleetDocumentEntityType, FleetDocumentType } from "@/storage/fleet-documents";

type Tab = "vehicles" | "drivers" | "activities" | "maintenance" | "incidents" | "finance" | "daily" | "documents";

const activityLabels: Record<FleetActivityType, string> = {
  trip: "Viagem", delivery: "Entrega", rental: "Aluguer",
  private_hire: "Transporte privado", other: "Outra",
};
const vehicleTypeLabels: Record<FleetVehicleType, string> = {
  car: "Carro", motorcycle: "Motorizada", van: "Carrinha", truck: "Camião", other: "Outro",
};
const purposeLabels: Record<FleetPurposeCode, string> = {
  trip_income: "Receita de viagem", delivery_income: "Receita de entrega",
  vehicle_rental_income: "Aluguer de viatura", other_income: "Outra receita",
  driver_payout: "Pagamento ao motorista", fuel_expense: "Combustível",
  maintenance_expense: "Manutenção", insurance_expense: "Seguro",
  licence_tax_expense: "Licenças e impostos", toll_parking_expense: "Portagens e estacionamento",
  platform_fee: "Comissão da plataforma", customer_refund: "Reembolso ao cliente",
  other_expense: "Outra despesa",
};
const incomePurposes: FleetPurposeCode[] = ["trip_income", "delivery_income", "vehicle_rental_income", "other_income"];
const vehicleDocumentTypes: FleetDocumentType[] = ["registration","insurance","inspection","licence_tax","vehicle_photo","maintenance_invoice","fuel_receipt","incident_evidence","other"];
const driverDocumentTypes: FleetDocumentType[] = ["driving_licence","employment_contract","training_certificate","other"];
const documentTypeLabels: Record<FleetDocumentType,string> = { registration:"Livrete / registo", insurance:"Seguro", inspection:"Inspecção", licence_tax:"Imposto / licença", vehicle_photo:"Fotografia da viatura", maintenance_invoice:"Factura de manutenção", fuel_receipt:"Comprovativo de combustível", incident_evidence:"Evidência de ocorrência", driving_licence:"Carta de condução", employment_contract:"Contrato", training_certificate:"Certificado de formação", other:"Outro documento" };
const expensePurposes: FleetPurposeCode[] = ["driver_payout", "fuel_expense", "maintenance_expense", "insurance_expense", "licence_tax_expense", "toll_parking_expense", "platform_fee", "customer_refund", "other_expense"];

function getMonthRange(value: string) {
  return getMaputoMonthRange(value);
}

function localDateKey(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Maputo", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function shiftMonth(value: string, offset: number): string {
  const [year, month] = value.split("-").map(Number);
  const next = new Date(year, month - 1 + offset, 1);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
}

const money = new Intl.NumberFormat("pt-MZ", {
  style: "currency", currency: "MZN", maximumFractionDigits: 2,
});

export default function FleetScreen() {
  const params = useLocalSearchParams<{ organizationId?: string | string[] }>();
  const organizationId = Array.isArray(params.organizationId) ? params.organizationId[0] : params.organizationId;
  const router = useRouter();

  const [tab, setTab] = useState<Tab>("vehicles");
  const [vehicles, setVehicles] = useState<FleetVehicle[]>([]);
  const [drivers, setDrivers] = useState<FleetDriver[]>([]);
  const [activities, setActivities] = useState<FleetActivity[]>([]);
  const [assignments, setAssignments] = useState<FleetVehicleAssignment[]>([]);
  const [financial, setFinancial] = useState<Awaited<ReturnType<typeof listFleetFinancialAttributions>>>([]);
  const [maintenanceOrders, setMaintenanceOrders] = useState<FleetMaintenanceOrder[]>([]);
  const [fuelRecords, setFuelRecords] = useState<FleetFuelRecord[]>([]);
  const [incidents, setIncidents] = useState<FleetIncident[]>([]);
  const [entityHistory, setEntityHistory] = useState<FleetEntityHistory[]>([]);
  const [dailyClosures, setDailyClosures] = useState<FleetDailyClosure[]>([]);
  const [dailyClosureEvents, setDailyClosureEvents] = useState<FleetDailyClosureEvent[]>([]);
  const [dailyClosureLoadError, setDailyClosureLoadError] = useState("");
  const [userId, setUserId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [queueCounts, setQueueCounts] = useState({ pending: 0, processing: 0, synced: 0, failed: 0, rejected: 0, unassigned: 0 });
  const [showAssignmentHistory, setShowAssignmentHistory] = useState(false);
  const synchronizationInProgress = useRef(false);
  const synchronizationRequestedAgain = useRef(false);
  const latestSynchronizationRequest = useRef<(() => Promise<void>) | null>(null);

  const [registration, setRegistration] = useState("");
  const [make, setMake] = useState("");
  const [model, setModel] = useState("");
  const [year, setYear] = useState("");
  const [vehicleType, setVehicleType] = useState<FleetVehicleType>("car");
  const [ownership, setOwnership] = useState<"owned" | "rented" | "leased">("owned");
  const [driverName, setDriverName] = useState("");
  const [driverPhone, setDriverPhone] = useState("");
  const [licenceNumber, setLicenceNumber] = useState("");
  const [editVehicleRegistration, setEditVehicleRegistration] = useState("");
  const [editVehicleMake, setEditVehicleMake] = useState("");
  const [editVehicleModel, setEditVehicleModel] = useState("");
  const [editVehicleYear, setEditVehicleYear] = useState("");
  const [editVehicleStatus, setEditVehicleStatus] = useState<FleetVehicleStatus>("active");
  const [editVehicleNotes, setEditVehicleNotes] = useState("");
  const [editDriverName, setEditDriverName] = useState("");
  const [editDriverPhone, setEditDriverPhone] = useState("");
  const [editDriverLicence, setEditDriverLicence] = useState("");
  const [editDriverExpiry, setEditDriverExpiry] = useState("");
  const [editDriverStatus, setEditDriverStatus] = useState<FleetDriverStatus>("active");
  const [editDriverNotes, setEditDriverNotes] = useState("");
  const [selectedVehicleId, setSelectedVehicleId] = useState("");
  const [selectedDriverId, setSelectedDriverId] = useState("");
  const [activityType, setActivityType] = useState<FleetActivityType>("trip");
  const [activityStatus, setActivityStatus] = useState<"planned" | "in_progress">("in_progress");
  const [activityOrigin, setActivityOrigin] = useState("");
  const [activityDestination, setActivityDestination] = useState("");
  const [activityReference, setActivityReference] = useState("");
  const [activityNotes, setActivityNotes] = useState("");
  const [cancellationReasonByActivity, setCancellationReasonByActivity] = useState<Record<string, string>>({});
  const [odometerStart, setOdometerStart] = useState("");
  const [odometerEndByActivity, setOdometerEndByActivity] = useState<Record<string, string>>({});
  const [financialRecordType, setFinancialRecordType] = useState<"income" | "expense">("income");
  const [financialPurpose, setFinancialPurpose] = useState<FleetPurposeCode>("trip_income");
  const [financialSource, setFinancialSource] = useState<"cash" | "bank_transfer" | "manual">("cash");
  const [financialAmount, setFinancialAmount] = useState("");
  const [financialDescription, setFinancialDescription] = useState("");
  const [financialActivityId, setFinancialActivityId] = useState("");
  const [maintenanceVehicleId, setMaintenanceVehicleId] = useState("");
  const [maintenanceType, setMaintenanceType] = useState<"preventive" | "corrective">("preventive");
  const [maintenanceTitle, setMaintenanceTitle] = useState("");
  const [maintenanceDescription, setMaintenanceDescription] = useState("");
  const [maintenanceSupplier, setMaintenanceSupplier] = useState("");
  const [maintenanceOdometer, setMaintenanceOdometer] = useState("");
  const [maintenanceCost, setMaintenanceCost] = useState("");
  const [maintenanceNextOdometer, setMaintenanceNextOdometer] = useState("");
  const [maintenanceNextDate, setMaintenanceNextDate] = useState("");
  const [fuelVehicleId, setFuelVehicleId] = useState("");
  const [fuelDriverId, setFuelDriverId] = useState("");
  const [fuelOdometer, setFuelOdometer] = useState("");
  const [fuelType, setFuelType] = useState<FleetFuelType>("diesel");
  const [fuelLitres, setFuelLitres] = useState("");
  const [fuelUnitPrice, setFuelUnitPrice] = useState("");
  const [fuelStation, setFuelStation] = useState("");
  const [fuelReceipt, setFuelReceipt] = useState("");
  const [fuelFullTank, setFuelFullTank] = useState(false);
  const [fuelCorrectionInputs, setFuelCorrectionInputs] = useState<Record<string, { odometer: string; litres: string; unitPrice: string; reason: string }>>({});
  const [incidentVehicleId, setIncidentVehicleId] = useState("");
  const [incidentDriverId, setIncidentDriverId] = useState("");
  const [incidentType, setIncidentType] = useState<FleetIncidentType>("breakdown");
  const [incidentSeverity, setIncidentSeverity] = useState<FleetIncidentSeverity>("medium");
  const [incidentOccurredAt, setIncidentOccurredAt] = useState(() => new Date().toISOString().slice(0, 16));
  const [incidentLocation, setIncidentLocation] = useState("");
  const [incidentDescription, setIncidentDescription] = useState("");
  const [incidentPeople, setIncidentPeople] = useState("");
  const [incidentEvidence, setIncidentEvidence] = useState("");
  const [incidentResolutionById, setIncidentResolutionById] = useState<Record<string, string>>({});
  const [dailyReportDate, setDailyReportDate] = useState(() => localDateKey(new Date().toISOString()));
  const [reportMonth, setReportMonth] = useState(() => dailyReportDate.slice(0, 7));
  const [dailyCloseNotes, setDailyCloseNotes] = useState("");
  const [dailyReopenReason, setDailyReopenReason] = useState("");
  const [fleetDocuments, setFleetDocuments] = useState<FleetDocument[]>([]);
  const [documentLoadError, setDocumentLoadError] = useState("");
  const [documentEntityType, setDocumentEntityType] = useState<FleetDocumentEntityType>("vehicle");
  const [documentEntityId, setDocumentEntityId] = useState("");
  const [documentType, setDocumentType] = useState<FleetDocumentType>("registration");
  const [documentNumber, setDocumentNumber] = useState("");
  const [documentIssuedOn, setDocumentIssuedOn] = useState("");
  const [documentExpiresOn, setDocumentExpiresOn] = useState("");
  const [documentNotes, setDocumentNotes] = useState("");

  const reload = useCallback(async () => {
    if (!supabase || !organizationId) return;
    const { from, to } = getMonthRange(reportMonth);
    const [vehicleRows, driverRows, activityRows, assignmentRows, financialRows, maintenanceRows, fuelRows, incidentRows] = await Promise.all([
      listFleetVehicles(supabase, organizationId),
      listFleetDrivers(supabase, organizationId),
      listFleetActivities(supabase, organizationId),
      listFleetAssignments(supabase, organizationId, { includeClosed: showAssignmentHistory }),
      listFleetFinancialAttributions(supabase, organizationId, { from, to }),
      listFleetMaintenanceOrders(supabase, organizationId),
      listFleetFuelRecords(supabase, organizationId),
      listFleetIncidents(supabase, organizationId),
    ]);
    setVehicles(vehicleRows);
    setDrivers(driverRows);
    setActivities(activityRows);
    setAssignments(assignmentRows);
    setFinancial(financialRows);
    setMaintenanceOrders(maintenanceRows);
    setFuelRecords(fuelRows);
    setIncidents(incidentRows);
    setEntityHistory(await listFleetEntityHistory(supabase, organizationId));
    try {
      const [closureRows, closureEventRows] = await Promise.all([
        listFleetDailyClosures(supabase, organizationId),
        listFleetDailyClosureEvents(supabase, organizationId),
      ]);
      setDailyClosures(closureRows);
      setDailyClosureEvents(closureEventRows);
      setDailyClosureLoadError("");
    } catch (error) {
      // Keep the operational fleet screen usable while the daily-close migration
      // is not yet installed or when the current role cannot read closure history.
      setDailyClosures([]);
      setDailyClosureEvents([]);
      setDailyClosureLoadError(error instanceof Error ? error.message : "Histórico de fechos ainda indisponível.");
    }
  }, [organizationId, reportMonth, showAssignmentHistory]);

  useEffect(() => {
    let active = true;
    const start = async () => {
      if (!supabase || !organizationId) {
        setMessage("Não foi possível identificar a organização. Volte e seleccione uma organização.");
        setLoading(false);
        return;
      }
      try {
        const { data, error } = await supabase.auth.getUser();
        if (error) throw error;
        if (!data.user) throw new Error("A sessão expirou. Inicie sessão novamente.");
        if (active) {
          setUserId(data.user.id);
          setQueueCounts(await getOfflineQueueCounts(organizationId, data.user.id));
        }
        await reload();
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : "Não foi possível carregar a frota.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void start();
    return () => { active = false; };
  }, [organizationId, reload]);

  useEffect(() => {
    const client = supabase;
    if (!client || !organizationId || !userId) return;
    let active = true;
    let wasOnline = false;
    const synchronizePendingWork = async () => {
      // This lock survives effect cleanup/recreation (for example, tab changes),
      // preventing two app-level sync cycles from overlapping.
      if (!active) return;
      if (synchronizationInProgress.current) {
        synchronizationRequestedAgain.current = true;
        return;
      }
      synchronizationInProgress.current = true;
      try {
        const result = await synchronizeFleetPendingWork({
          synchronizeOperations: () => synchronizeOfflineQueue(
            organizationId, userId, createSupabaseOfflineSyncTransport(client, userId), { limit: 20 },
          ),
          getQueueCounts: () => getOfflineQueueCounts(organizationId, userId),
          hasUnresolvedQueue: (counts) => counts.pending > 0 || counts.processing > 0
            || counts.failed > 0 || counts.rejected > 0,
          includeDocuments: tab === "documents",
          synchronizeDocuments: async () => {
            await synchronizeQueuedFleetDocumentUploads(client, organizationId, userId, 10);
            const rows = await listFleetDocuments(client, organizationId, {}, userId);
            if (active) { setFleetDocuments(rows); setDocumentLoadError(""); }
          },
        });
        if (active) setQueueCounts(result.queueCounts);
      } catch (error) {
        if (active && tab === "documents") {
          setDocumentLoadError(error instanceof Error ? error.message : "Não foi possível sincronizar os documentos.");
        }
      } finally {
        synchronizationInProgress.current = false;
        if (synchronizationRequestedAgain.current) {
          synchronizationRequestedAgain.current = false;
          const latestRequest = latestSynchronizationRequest.current;
          if (latestRequest) void latestRequest();
        }
      }
    };
    latestSynchronizationRequest.current = synchronizePendingWork;
    const checkInitialNetwork = async () => {
      try {
        const state = await Network.getNetworkStateAsync();
        wasOnline = state.isConnected === true && state.isInternetReachable !== false;
        if (wasOnline) void synchronizePendingWork();
      } catch { wasOnline = false; }
    };
    void checkInitialNetwork();
    const networkSubscription = Network.addNetworkStateListener((state) => {
      const online = state.isConnected === true && state.isInternetReachable !== false;
      const reconnected = online && !wasOnline;
      wasOnline = online;
      if (reconnected && active) void synchronizePendingWork();
    });
    const appStateSubscription = AppState.addEventListener("change", (state) => {
      if (state === "active" && active) void synchronizePendingWork();
    });
    return () => {
      active = false;
      if (latestSynchronizationRequest.current === synchronizePendingWork) {
        latestSynchronizationRequest.current = null;
      }
      networkSubscription.remove();
      appStateSubscription.remove();
    };
  }, [tab, organizationId, userId]);

  useEffect(() => {
    if (!supabase || !organizationId) return;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      const nextUserId = session?.user?.id || "";
      setUserId(nextUserId);
      if (nextUserId) {
        void getOfflineQueueCounts(organizationId, nextUserId)
          .then(setQueueCounts)
          .catch(() => setQueueCounts({ pending: 0, processing: 0, synced: 0, failed: 0, rejected: 0, unassigned: 0 }));
      } else {
        setQueueCounts({ pending: 0, processing: 0, synced: 0, failed: 0, rejected: 0, unassigned: 0 });
      }
    });
    return () => subscription.unsubscribe();
  }, [organizationId]);

  const uploadFleetDocument = () => runSave(async () => {
    if (!supabase || !organizationId || !userId || !documentEntityId) throw new Error("Seleccione uma viatura ou um motorista e confirme a sessão.");
    const picked = await DocumentPicker.getDocumentAsync({ type: ["application/pdf","image/jpeg","image/png","image/webp"], copyToCacheDirectory: true, multiple: false });
    if (picked.canceled) return "Selecção de ficheiro cancelada.";
    const asset = picked.assets?.[0];
    if (!asset) throw new Error("Não foi possível obter o ficheiro seleccionado.");
    let created: FleetDocument;
    try {
      created = await createFleetDocument(supabase, { organizationId, entityType: documentEntityType, entityId: documentEntityId, documentType, documentNumber, issuedOn: documentIssuedOn, expiresOn: documentExpiresOn, notes: documentNotes, file: { uri: asset.uri, name: asset.name, mimeType: asset.mimeType, size: asset.size } });
    } catch (error) {
      try { setFleetDocuments(await listFleetDocuments(supabase, organizationId, {}, userId)); } catch { /* Preserve the original upload error. */ }
      throw error;
    }
    setDocumentNumber(""); setDocumentIssuedOn(""); setDocumentExpiresOn(""); setDocumentNotes("");
    let refreshMessage = "";
    try { setFleetDocuments(await listFleetDocuments(supabase, organizationId, {}, userId)); } catch { refreshMessage = " Actualize a lista para confirmar os metadados."; }
    return created.upload_status === "available"
      ? "Documento carregado e confirmado: " + created.file_name + "." + refreshMessage
      : "Documento guardado neste dispositivo e pendente de sincronização: " + created.file_name + ". Será enviado quando a ligação estiver disponível." + refreshMessage;
  }, "Documento carregado com sucesso.");

  const openFleetDocument = async (document: FleetDocument) => {
    if (!supabase) return;
    try { const url = await createFleetDocumentSignedUrl(supabase, document, 120); await Linking.openURL(url); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Não foi possível abrir o documento."); }
  };

  const retryFleetDocument = (document: FleetDocument) => runSave(async () => {
    if (!supabase || !organizationId || !userId) throw new Error("A sessão ou organização não está disponível.");
    // Reconcile with the server first: a previous upload may have succeeded
    // even if the local completion/cleanup was interrupted.
    let result = await synchronizeQueuedFleetDocumentUploads(supabase, organizationId, userId, 1, true, document.id);
    if (result.uploadedIds.includes(document.id)) {
      setFleetDocuments(await listFleetDocuments(supabase, organizationId, {}, userId));
      return "O documento " + document.file_name + " já estava confirmado no servidor; a fila local foi reconciliada.";
    }
    const health = await inspectFleetDocumentUploadFile(document.id, organizationId, userId);
    if (!health.exists || !health.sizeMatches) {
      const picked = await DocumentPicker.getDocumentAsync({ type: ["application/pdf","image/jpeg","image/png","image/webp"], copyToCacheDirectory: true, multiple: false });
      if (picked.canceled) return "Recuperação cancelada. O documento continua pendente e os metadados foram preservados.";
      const asset = picked.assets?.[0];
      if (!asset?.size || !asset.mimeType) throw new Error("Não foi possível validar o ficheiro seleccionado para recuperação.");
      await restoreFleetDocumentUploadFile({
        documentId: document.id, organizationId, actorId: userId, sourceUri: asset.uri,
        fileName: asset.name, contentType: asset.mimeType, fileSizeBytes: asset.size,
      });
    }
    result = await synchronizeQueuedFleetDocumentUploads(supabase, organizationId, userId, 1, true, document.id);
    setFleetDocuments(await listFleetDocuments(supabase, organizationId, {}, userId));
    if (result.uploadedIds.includes(document.id)) return "O documento " + document.file_name + " foi recuperado, sincronizado e confirmado no servidor.";
    if (result.failedIds.includes(document.id)) return "A cópia local foi verificada, mas o envio falhou. O documento continua na fila para nova tentativa.";
    throw new Error("Não foi encontrada uma cópia local recuperável deste documento.");
  }, "Sincronização de documentos concluída.");

  const saveIncident = () => runSave(async () => {
    if (!supabase || !organizationId || !userId || !incidentVehicleId) throw new Error("Seleccione a viatura e confirme a sessão.");
    const result = await saveFleetCreate(supabase, {
      organizationId, actorId: userId, operation: "incident.create",
      payload: {
        vehicle_id: incidentVehicleId, driver_id: incidentDriverId || null,
        incident_type: incidentType, severity: incidentSeverity,
        occurred_at: new Date(incidentOccurredAt).toISOString(), location_label: incidentLocation.trim() || null,
        description: incidentDescription.trim(), people_involved: incidentPeople.trim() || null,
        evidence_reference: incidentEvidence.trim() || null,
      },
    });
    setIncidentDescription(""); setIncidentPeople(""); setIncidentEvidence("");
    return result.status === "queued" ? "Ocorrência guardada neste dispositivo. Pendente de sincronização." : undefined;
  }, "Ocorrência registada com sucesso.");

  const changeIncidentStatus = (incidentId: string, status: "investigating" | "resolved" | "closed") => runSave(async () => {
    if (!supabase || !organizationId) throw new Error("A sessão ou organização não está disponível.");
    const current = incidents.find((item) => item.id === incidentId);
    if (!current) throw new Error("A ocorrência seleccionada já não existe.");
    await updateFleetIncidentStatus(supabase, {
      organizationId, incidentId, expectedUpdatedAt: current.updated_at, status,
      resolutionNotes: incidentResolutionById[incidentId] || current.resolution_notes || "",
    });
    setIncidentResolutionById((current) => ({ ...current, [incidentId]: "" }));
  }, status === "investigating" ? "Ocorrência em investigação." : status === "resolved" ? "Ocorrência resolvida." : "Ocorrência encerrada.");

  const summaries = useMemo(() => {
    const { from, to } = getMonthRange(reportMonth);
    return summarizeVehicleFinancials(financial, from, to);
  }, [financial, reportMonth]);

  const runSave = async (action: () => Promise<string | void>, successMessage: string) => {
    setSaving(true);
    setMessage("");
    try {
      const actionMessage = await action();
      let refreshWarning = "";
      try {
        await reload();
      } catch {
        refreshWarning = " O registo foi processado, mas a lista remota não pôde ser actualizada agora.";
      }
      if (organizationId) setQueueCounts(await getOfflineQueueCounts(organizationId, userId));
      setMessage((typeof actionMessage === "string" ? actionMessage : successMessage) + refreshWarning);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Não foi possível guardar os dados.");
    } finally {
      setSaving(false);
    }
  };

  const synchronizePendingOperations = () => runSave(async () => {
    if (!supabase || !organizationId || !userId) throw new Error("A sessão ou organização não está disponível.");
    const { data: authData, error: authError } = await supabase.auth.getSession();
    if (authError) throw authError;
    if (!authData.session?.user || authData.session.user.id !== userId) throw new Error("A sessão mudou. Actualize a página antes de sincronizar.");
    const result = await synchronizeOfflineQueue(organizationId, userId, createSupabaseOfflineSyncTransport(supabase, userId));
    return `Sincronização concluída: ${result.synced} enviadas, ${result.failed} com falha temporária, ${result.rejected} rejeitadas para revisão, ${result.skipped} adiadas.`;
  }, "Sincronização concluída.");

  const saveVehicle = () => runSave(async () => {
    if (!supabase || !organizationId || !userId) throw new Error("A sessão ou organização não está disponível.");
    const result = await saveFleetCreate(supabase, {
      organizationId, actorId: userId, operation: "vehicle.create",
      payload: {
        registration_number: registration.trim(), make: make.trim() || null, model: model.trim() || null,
        manufacture_year: year.trim() ? Number(year) : null, vehicle_type: vehicleType, ownership_type: ownership,
      },
    });
    setRegistration(""); setMake(""); setModel(""); setYear("");
    return result.status === "queued" ? "Viatura guardada neste dispositivo. Pendente de sincronização." : undefined;
  }, "Viatura registada com sucesso.");

  const saveDriver = () => runSave(async () => {
    if (!supabase || !organizationId || !userId) throw new Error("A sessão ou organização não está disponível.");
    const result = await saveFleetCreate(supabase, {
      organizationId, actorId: userId, operation: "driver.create",
      payload: { full_name: driverName.trim(), phone: driverPhone.trim() || null, licence_number: licenceNumber.trim() || null },
    });
    setDriverName(""); setDriverPhone(""); setLicenceNumber("");
    return result.status === "queued" ? "Motorista guardado neste dispositivo. Pendente de sincronização." : undefined;
  }, "Motorista registado com sucesso.");

  const selectVehicleForEdit = (vehicle: FleetVehicle) => {
    setSelectedVehicleId(vehicle.id);
    setEditVehicleRegistration(vehicle.registration_number);
    setEditVehicleMake(vehicle.make || "");
    setEditVehicleModel(vehicle.model || "");
    setEditVehicleYear(vehicle.manufacture_year?.toString() || "");
    setEditVehicleStatus(vehicle.status);
    setEditVehicleNotes(vehicle.notes || "");
  };

  const saveVehicleChanges = () => runSave(async () => {
    if (!supabase || !organizationId || !selectedVehicleId) throw new Error("Seleccione uma viatura.");
    const current = vehicles.find((item) => item.id === selectedVehicleId);
    if (!current) throw new Error("A viatura seleccionada já não existe.");
    await updateFleetVehicle(supabase, {
      organizationId, vehicleId: selectedVehicleId, expectedUpdatedAt: current.updated_at,
      registrationNumber: editVehicleRegistration, make: editVehicleMake, model: editVehicleModel,
      manufactureYear: editVehicleYear.trim() ? Number(editVehicleYear) : null,
      vehicleType: current.vehicle_type, ownershipType: current.ownership_type,
      notes: editVehicleNotes, status: editVehicleStatus,
    });
  }, "Dados e estado da viatura actualizados. A alteração ficou no histórico.");

  const selectDriverForEdit = (driver: FleetDriver) => {
    setSelectedDriverId(driver.id);
    setEditDriverName(driver.full_name); setEditDriverPhone(driver.phone || "");
    setEditDriverLicence(driver.licence_number || ""); setEditDriverExpiry(driver.licence_expiry || "");
    setEditDriverStatus(driver.status); setEditDriverNotes(driver.notes || "");
  };

  const saveDriverChanges = () => runSave(async () => {
    if (!supabase || !organizationId || !selectedDriverId) throw new Error("Seleccione um motorista.");
    const current = drivers.find((item) => item.id === selectedDriverId);
    if (!current) throw new Error("O motorista seleccionado já não existe.");
    await updateFleetDriver(supabase, {
      organizationId, driverId: selectedDriverId, expectedUpdatedAt: current.updated_at,
      fullName: editDriverName,
      phone: editDriverPhone, licenceNumber: editDriverLicence,
      licenceExpiry: editDriverExpiry || null, notes: editDriverNotes, status: editDriverStatus,
    });
  }, "Dados e estado do motorista actualizados. A alteração ficou no histórico.");

  const assignDriver = () => runSave(async () => {
    if (!supabase || !organizationId || !userId || !selectedVehicleId || !selectedDriverId) {
      throw new Error("Seleccione uma viatura e um motorista.");
    }
    const result = await saveFleetCreate(supabase, {
      organizationId, actorId: userId, operation: "assignment.create",
      payload: { vehicle_id: selectedVehicleId, driver_id: selectedDriverId, assignment_type: "primary" },
    });
    return result.status === "queued" ? "Afectação guardada neste dispositivo. Pendente de sincronização." : undefined;
  }, "Afectação registada. A viatura e o motorista ficam associados.");

  const saveActivity = () => runSave(async () => {
    if (!supabase || !organizationId || !userId || !selectedVehicleId) {
      throw new Error("Seleccione a viatura da actividade.");
    }
    const result = await saveFleetCreate(supabase, {
      organizationId, actorId: userId, operation: "activity.create",
      payload: {
        vehicle_id: selectedVehicleId, driver_id: selectedDriverId || null,
        activity_type: activityType, status: activityStatus,
        started_at: activityStatus === "in_progress" ? new Date().toISOString() : null,
        origin_label: activityOrigin.trim() || null, destination_label: activityDestination.trim() || null,
        external_reference: activityReference.trim() || null, notes: activityNotes.trim() || null,
        odometer_start: odometerStart.trim() ? Number(odometerStart) : null,
      },
    });
    setActivityOrigin(""); setActivityDestination(""); setActivityReference("");
    setActivityNotes(""); setOdometerStart("");
    return result.status === "queued" ? "Actividade guardada neste dispositivo. Pendente de sincronização." : undefined;
  }, activityStatus === "planned" ? "Actividade planeada com sucesso." : "Actividade iniciada com sucesso.");

  const startPlannedActivity = (activityId: string) => runSave(async () => {
    if (!supabase || !organizationId) throw new Error("A sessão ou organização não está disponível.");
    await startFleetActivity(supabase, { organizationId, activityId });
  }, "Actividade iniciada.");

  const cancelActivity = (activityId: string) => runSave(async () => {
    if (!supabase || !organizationId) throw new Error("A sessão ou organização não está disponível.");
    await cancelFleetActivity(supabase, {
      organizationId, activityId, reason: cancellationReasonByActivity[activityId] || "",
    });
    setCancellationReasonByActivity((current) => ({ ...current, [activityId]: "" }));
  }, "Actividade cancelada. O motivo ficou guardado no histórico.");

  const saveMaintenanceOrder = () => runSave(async () => {
    if (!supabase || !organizationId || !userId) throw new Error("A sessão ou organização não está disponível.");
    if (!maintenanceVehicleId) throw new Error("Seleccione a viatura para a manutenção.");
    const result = await saveFleetCreate(supabase, {
      organizationId, actorId: userId, operation: "maintenance.create",
      payload: {
        vehicle_id: maintenanceVehicleId, order_type: maintenanceType, title: maintenanceTitle.trim(),
        description: maintenanceDescription.trim() || null, supplier_name: maintenanceSupplier.trim() || null,
        odometer_reading: maintenanceOdometer.trim() ? Number(maintenanceOdometer.replace(",", ".")) : null,
        cost_amount: maintenanceCost.trim() ? Number(maintenanceCost.replace(",", ".")) : 0,
        next_service_odometer: maintenanceNextOdometer.trim() ? Number(maintenanceNextOdometer.replace(",", ".")) : null,
        next_service_date: maintenanceNextDate || null,
      },
    });
    setMaintenanceTitle(""); setMaintenanceDescription(""); setMaintenanceSupplier("");
    setMaintenanceOdometer(""); setMaintenanceCost(""); setMaintenanceNextOdometer(""); setMaintenanceNextDate("");
    return result.status === "queued" ? "Manutenção guardada neste dispositivo. Pendente de sincronização." : undefined;
  }, "Ordem de manutenção registada.");

  const changeMaintenanceStatus = (orderId: string, status: FleetMaintenanceOrder["status"]) => runSave(async () => {
    if (!supabase || !organizationId) throw new Error("A sessão ou organização não está disponível.");
    const current = maintenanceOrders.find((item) => item.id === orderId);
    if (!current) throw new Error("A ordem de manutenção seleccionada já não existe.");
    await updateFleetMaintenanceStatus(supabase, {
      organizationId, orderId, expectedUpdatedAt: current.updated_at, status,
    });
  }, status === "completed" ? "Manutenção concluída." : status === "in_progress" ? "Manutenção iniciada." : "Ordem actualizada.");

  const saveFuelRecord = () => runSave(async () => {
    if (!supabase || !organizationId || !userId) throw new Error("A sessão ou organização não está disponível.");
    if (!fuelVehicleId) throw new Error("Seleccione a viatura abastecida.");
    const result = await saveFleetCreate(supabase, {
      organizationId, actorId: userId, operation: "fuel.create",
      payload: {
        vehicle_id: fuelVehicleId, driver_id: fuelDriverId || null,
        odometer_reading: Number(fuelOdometer.replace(",", ".")), fuel_type: fuelType,
        litres: Number(fuelLitres.replace(",", ".")), unit_price: Number(fuelUnitPrice.replace(",", ".")),
        station_name: fuelStation.trim() || null, receipt_reference: fuelReceipt.trim() || null, is_full_tank: fuelFullTank,
      },
    });
    setFuelOdometer(""); setFuelLitres(""); setFuelUnitPrice(""); setFuelStation(""); setFuelReceipt("");
    setFuelFullTank(false);
    return result.status === "queued" ? "Abastecimento guardado neste dispositivo. Pendente de sincronização." : undefined;
  }, "Abastecimento registado. O total foi calculado e o odómetro validado pelo servidor.");

  const correctFuelRecord = (record: FleetFuelRecord, isVoided = false) => runSave(async () => {
    if (!supabase || !organizationId) throw new Error("A sessão ou organização não está disponível.");
    const values = fuelCorrectionInputs[record.id] || {
      odometer: String(record.odometer_reading),
      litres: String(record.litres),
      unitPrice: String(record.unit_price),
      reason: "",
    };
    await correctFleetFuelRecord(supabase, {
      organizationId, record, reason: values.reason,
      odometerReading: Number(values.odometer.replace(",", ".")),
      litres: Number(values.litres.replace(",", ".")),
      unitPrice: Number(values.unitPrice.replace(",", ".")),
      isVoided,
    });
    setFuelCorrectionInputs((current) => {
      const next = { ...current };
      delete next[record.id];
      return next;
    });
  }, isVoided ? "Abastecimento anulado com registo de auditoria." : "Correcção do abastecimento registada e aplicada aos totais operacionais.");

  const saveFinancialRecord = () => runSave(async () => {
    if (!supabase || !organizationId || !userId) throw new Error("A sessão ou organização não está disponível.");
    if (!selectedVehicleId) throw new Error("Seleccione a viatura associada ao movimento.");
    const amount = Number(financialAmount.replace(",", "."));
    await createFleetFinancialAttribution(supabase, {
      organizationId,
      recordType: financialRecordType,
      purposeCode: financialPurpose,
      sourceType: financialSource,
      vehicleId: selectedVehicleId,
      driverId: selectedDriverId || null,
      activityId: financialActivityId || null,
      amount,
      description: financialDescription,
      createdBy: userId,
    });
    setFinancialAmount("");
    setFinancialDescription("");
    setFinancialActivityId("");
  }, "Movimento financeiro registado. Este registo ainda não representa um lançamento automático no ledger.");

  const closeAssignment = (assignmentId: string) => runSave(async () => {
    if (!supabase || !organizationId) throw new Error("A sessão ou organização não está disponível.");
    await closeFleetAssignment(supabase, { organizationId, assignmentId });
  }, "Afectação encerrada. Já pode atribuir outra viatura ou motorista.");

  const finishActivity = (activityId: string) => runSave(async () => {
    if (!supabase || !organizationId) throw new Error("A sessão ou organização não está disponível.");
    const value = odometerEndByActivity[activityId]?.trim();
    await completeFleetActivity(supabase, {
      organizationId, activityId, odometerEnd: value ? Number(value) : null,
    });
    setOdometerEndByActivity((current) => ({ ...current, [activityId]: "" }));
  }, "Actividade concluída.");

  const confirmDailyClose = () => runSave(async () => {
    if (!supabase || !organizationId) throw new Error("A sessão ou organização não está disponível.");
    if (!isValidFleetDateKey(dailyReportDate)) throw new Error("Corrija a data antes de confirmar o fecho.");
    const summary = {
      close_date: dailyReportDate,
      timezone: "Africa/Maputo",
      active_vehicle_count: dailyReport.activeVehicleCount,
      activities_started: dailyReport.activitiesStarted.length,
      activities_completed: dailyReport.activitiesCompleted.length,
      pending_activities_count: dailyReport.pendingActivities.length,
      confirmed_income_mzn: dailyReport.incomeMzn,
      confirmed_expense_mzn: dailyReport.expenseMzn,
      net_operational_mzn: dailyReport.netMzn,
      eligible_financial_movements: dailyReport.dailyMovements.length,
      known_mileage_km: dailyReport.knownMileage,
      completed_without_full_odometer: dailyReport.mileageMissing.length,
      fuel_records_count: dailyReport.dailyFuel.length,
      fuel_total_mzn: dailyReport.dailyFuel.reduce((sum, item) => sum + Number(item.total_amount), 0),
      maintenance_orders_count: dailyReport.dailyMaintenance.length,
      maintenance_total_mzn: dailyReport.dailyMaintenance.reduce((sum, item) => sum + Number(item.cost_amount), 0),
      open_incidents_backlog: dailyReport.openIncidents.length,
      high_or_critical_incidents_backlog: dailyReport.openIncidents.filter((item) => item.severity === "critical" || item.severity === "high").length,
      backlog_scope: "Current fleet backlog at the moment of close, not restricted to close_date",
      discrepancy_scope: "Fleet-wide discrepancies from currently loaded records, not restricted to close_date",
      discrepancy_count: operationalDiscrepancies.length,
    };
    await closeFleetDailyClosure(supabase, {
      organizationId, closeDate: dailyReportDate, summary,
      discrepancySnapshot: operationalDiscrepancies.map((item) => ({
        code: item.code, severity: item.severity, message: item.message,
        vehicle_id: item.vehicleId || null,
      })),
      notes: dailyCloseNotes,
    });
    setDailyCloseNotes("");
  }, "Fecho diário confirmado e guardado com snapshot e trilho de auditoria.");

  const reopenDailyClose = (closureId: string) => runSave(async () => {
    if (!supabase || !organizationId) throw new Error("A sessão ou organização não está disponível.");
    await reopenFleetDailyClosure(supabase, {
      organizationId, closureId, reason: dailyReopenReason,
    });
    setDailyReopenReason("");
  }, "Fecho reaberto. A próxima confirmação criará uma nova versão auditada.");

  const driverSummaries = useMemo(() => {
    const { from, to } = getMonthRange(reportMonth);
    return summarizeDriverFinancials(financial, from, to);
  }, [financial, reportMonth]);

  const dailyReport = useMemo(() => {
    const activitiesStarted = activities.filter((item) => localDateKey(item.started_at) === dailyReportDate);
    const activitiesCompleted = activities.filter((item) => localDateKey(item.completed_at) === dailyReportDate);
    const dailyMovements = financial.filter((item) => localDateKey(item.occurred_at) === dailyReportDate && item.status === "confirmed" && !(item.source_type === "payment" && item.payment_status !== "succeeded"));
    const incomeMzn = dailyMovements.filter((item) => item.record_type === "income").reduce((sum, item) => sum + Number(item.amount), 0);
    const expenseMzn = dailyMovements.filter((item) => item.record_type === "expense").reduce((sum, item) => sum + Number(item.amount), 0);
    const dailyFuel = fuelRecords.filter((item) => !item.is_voided && localDateKey(item.filled_at) === dailyReportDate);
    const dailyMaintenance = maintenanceOrders.filter((item) => localDateKey(item.created_at) === dailyReportDate);
    const openIncidents = incidents.filter((item) => item.status !== "closed");
    const pendingActivities = activities.filter((item) => item.status === "planned" || item.status === "in_progress");
    const knownMileage = activitiesCompleted.filter((item) => item.odometer_start != null && item.odometer_end != null && item.odometer_end >= item.odometer_start).reduce((sum, item) => sum + (item.odometer_end! - item.odometer_start!), 0);
    const mileageMissing = activitiesCompleted.filter((item) => item.odometer_start == null || item.odometer_end == null);
    const activeVehicles = new Set([...activitiesStarted, ...activitiesCompleted].map((item) => item.vehicle_id));
    return { activitiesStarted, activitiesCompleted, dailyMovements, incomeMzn, expenseMzn, netMzn: incomeMzn - expenseMzn, dailyFuel, dailyMaintenance, openIncidents, pendingActivities, knownMileage, mileageMissing, activeVehicleCount: activeVehicles.size };
  }, [activities, financial, fuelRecords, incidents, maintenanceOrders, dailyReportDate]);

  const selectedDailyClosure = dailyClosures.find((item) => item.close_date === dailyReportDate);

  const operationalDiscrepancies = useMemo(() => analyzeFleetOperationalDiscrepancies({
    activities, fuelRecords: fuelRecords.filter((item) => !item.is_voided), maintenanceOrders, financialRecords: financial,
  }), [activities, fuelRecords, maintenanceOrders, financial]);

  const fleetHealth = useMemo(() => buildFleetHealthSummary({
    vehicles, drivers, activities, maintenanceOrders, incidents, financialRecords: financial,
    fuelRecords: fuelRecords.filter((item) => !item.is_voided),
  }), [vehicles, drivers, activities, maintenanceOrders, incidents, financial, fuelRecords]);

  const selectedVehicle = vehicles.find((item) => item.id === selectedVehicleId);
  const selectedDriver = drivers.find((item) => item.id === selectedDriverId);

  if (loading) return <View style={s.center}><ActivityIndicator size="large" color="#176B55" /><Text style={s.body}>A carregar a frota...</Text></View>;

  return (
    <ScrollView style={s.page} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
      <Pressable onPress={() => router.back()} style={s.back}><Text style={s.link}>← Voltar às organizações</Text></Pressable>
      <Text style={s.brand}>MEURUCA · FROTA</Text>
      <Text style={s.title}>Gestão da operação</Text>
      <Text style={s.body}>Registe viaturas, motoristas e actividades. Os dados ficam associados à organização seleccionada.</Text>

      <View style={s.panel}>
        <Text style={s.sectionTitle}>Visão integrada da frota</Text>
        <Text style={s.itemMeta}>Estado geral: {fleetHealth.level === "critical" ? "Requer intervenção" : fleetHealth.level === "attention" ? "Atenção necessária" : "Sem alertas identificados"}</Text>
        <View style={s.row}>
          <View style={s.half}><Text style={s.itemTitle}>{fleetHealth.vehicles.active}/{fleetHealth.vehicles.total}</Text><Text style={s.itemMeta}>Viaturas activas</Text></View>
          <View style={s.half}><Text style={s.itemTitle}>{fleetHealth.drivers.active}/{fleetHealth.drivers.total}</Text><Text style={s.itemMeta}>Motoristas activos</Text></View>
        </View>
        <View style={s.row}>
          <View style={s.half}><Text style={s.itemTitle}>{fleetHealth.activities.inProgress}</Text><Text style={s.itemMeta}>Actividades em curso</Text></View>
          <View style={s.half}><Text style={s.itemTitle}>{fleetHealth.maintenance.overdue + fleetHealth.maintenance.dueSoon}</Text><Text style={s.itemMeta}>Manutenções vencidas/a vencer</Text></View>
        </View>
        <View style={s.row}>
          <View style={s.half}><Text style={s.itemTitle}>{fleetHealth.incidents.open}</Text><Text style={s.itemMeta}>Ocorrências abertas</Text></View>
          <View style={s.half}><Text style={s.itemTitle}>{money.format(fleetHealth.finance.netMzn)}</Text><Text style={s.itemMeta}>Resultado financeiro do período</Text>\n          <Text style={s.itemMeta}>Combustível + manutenção concluída: {money.format(fleetHealth.finance.directOperatingCostMzn)}</Text></View>
        </View>
        {fleetHealth.alerts.length ? <>
          <Text style={s.fieldLabel}>Prioridades operacionais ({fleetHealth.alerts.length})</Text>
          {fleetHealth.alerts.slice(0, 5).map((alert) => <View key={alert.code + alert.entityId} style={s.item}>
            <Text style={s.itemTitle}>{alert.level === "critical" ? "Prioridade crítica" : "Atenção"} · {alert.message}</Text>
          </View>)}
          {fleetHealth.alerts.length > 5 ? <Text style={s.itemMeta}>Mais {fleetHealth.alerts.length - 5} alertas disponíveis nos respectivos módulos.</Text> : null}
        </> : <Text style={s.empty}>Não foram identificados alertas nos dados carregados.</Text>}
      </View>

      <View style={s.tabs}>
        {([
          ["vehicles", "Viaturas"], ["drivers", "Motoristas"],
          ["activities", "Actividades"], ["maintenance", "Manutenção e combustível"], ["incidents", "Ocorrências"], ["finance", "Resultados"], ["daily", "Fecho diário"], ["documents", "Documentos"],
        ] as [Tab, string][]).map(([value, label]) => (
          <Pressable key={value} onPress={() => setTab(value)} style={[s.tab, tab === value && s.activeTab]}>
            <Text style={[s.tabText, tab === value && s.activeTabText]}>{label}</Text>
          </Pressable>
        ))}
      </View>

      {message ? <Text accessibilityRole="alert" style={s.message}>{message}</Text> : null}
      {queueCounts.unassigned > 0 ? (
        <Text accessibilityRole="alert" style={s.message}>
          {queueCounts.unassigned} operação(ões) antiga(s) não têm utilizador de origem. Foram isoladas e não serão sincronizadas automaticamente; exigem revisão manual.
        </Text>
      ) : null}
      {queueCounts.rejected > 0 ? (
        <Text accessibilityRole="alert" style={s.message}>
          {queueCounts.rejected} operação(ões) foram rejeitadas pelo servidor e não serão reenviadas automaticamente. Verifique os dados e as permissões antes de as voltar a registar.
        </Text>
      ) : null}
      {(queueCounts.pending + queueCounts.failed + queueCounts.processing + queueCounts.rejected) > 0 ? (
        <View style={s.item}>
          <Text style={s.itemTitle}>Sincronização pendente</Text>
          <Text style={s.itemMeta}>{queueCounts.pending} por enviar · {queueCounts.failed} com falha temporária · {queueCounts.rejected} rejeitadas para revisão · {queueCounts.processing} em processamento</Text>
          <Pressable style={s.primary} onPress={synchronizePendingOperations} disabled={saving}>
            <Text style={s.primaryText}>Sincronizar agora</Text>
          </Pressable>
        </View>
      ) : null}


      <View style={s.panel}>
        {tab === "documents" ? <>
          <Text style={s.sectionTitle}>Documentos e comprovativos</Text>
          <Text style={s.itemMeta}>Carregue documentos de viaturas e motoristas. Os ficheiros são privados e os links de consulta expiram após dois minutos.</Text>
          <Text style={s.fieldLabel}>Associar a</Text>
          <View style={s.chips}>
            {(["vehicle","driver"] as FleetDocumentEntityType[]).map((value) => (
              <Pressable key={value} onPress={() => { setDocumentEntityType(value); setDocumentEntityId(""); setDocumentType(value === "vehicle" ? "registration" : "driving_licence"); }} style={[s.chip, documentEntityType === value && s.selectedChip]}>
                <Text style={[s.chipText, documentEntityType === value && s.selectedChipText]}>{value === "vehicle" ? "Viatura" : "Motorista"}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={s.fieldLabel}>{documentEntityType === "vehicle" ? "Seleccione a viatura" : "Seleccione o motorista"}</Text>
          <View style={s.chips}>
            {(documentEntityType === "vehicle" ? vehicles : drivers).map((entity) => (
              <Pressable key={entity.id} onPress={() => setDocumentEntityId(entity.id)} style={[s.chip, documentEntityId === entity.id && s.selectedChip]}>
                <Text style={[s.chipText, documentEntityId === entity.id && s.selectedChipText]}>{documentEntityType === "vehicle" ? (entity as FleetVehicle).registration_number : (entity as FleetDriver).full_name}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={s.fieldLabel}>Tipo de documento</Text>
          <View style={s.chips}>
            {(documentEntityType === "vehicle" ? vehicleDocumentTypes : driverDocumentTypes).map((value) => (
              <Pressable key={value} onPress={() => setDocumentType(value)} style={[s.chip, documentType === value && s.selectedChip]}>
                <Text style={[s.chipText, documentType === value && s.selectedChipText]}>{documentTypeLabels[value]}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput accessibilityLabel="Número do documento" placeholder="Número / referência (opcional)" value={documentNumber} onChangeText={setDocumentNumber} style={s.input} />
          <View style={s.row}>
            <TextInput accessibilityLabel="Data de emissão" placeholder="Emissão AAAA-MM-DD" value={documentIssuedOn} onChangeText={setDocumentIssuedOn} style={[s.input,s.half]} />
            <TextInput accessibilityLabel="Data de validade" placeholder="Validade AAAA-MM-DD" value={documentExpiresOn} onChangeText={setDocumentExpiresOn} style={[s.input,s.half]} />
          </View>
          <TextInput accessibilityLabel="Notas do documento" placeholder="Notas (opcional)" value={documentNotes} onChangeText={setDocumentNotes} style={s.input} multiline />
          <Pressable style={s.primary} onPress={uploadFleetDocument} disabled={saving || !documentEntityId}>
            {saving ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Seleccionar e carregar ficheiro</Text>}
          </Pressable>
          {documentLoadError ? <Text accessibilityRole="alert" style={s.message}>{documentLoadError}</Text> : null}
          <Pressable style={s.secondary} onPress={() => runSave(async () => { if (!supabase || !organizationId || !userId) throw new Error("A sessão não está disponível."); const result = await synchronizeQueuedFleetDocumentUploads(supabase, organizationId, userId, 100); setFleetDocuments(await listFleetDocuments(supabase, organizationId, {}, userId)); return `Sincronização: ${result.uploaded} concluído(s), ${result.failed} pendente(s).`; }, "Sincronização concluída.")} disabled={saving}><Text style={s.secondaryText}>Sincronizar documentos pendentes</Text></Pressable>
          <Text style={s.sectionTitle}>Documentos registados ({fleetDocuments.length})</Text>
          {fleetDocuments.filter((item) => item.entity_type === documentEntityType && (documentEntityType === "vehicle" ? item.vehicle_id === documentEntityId : item.driver_id === documentEntityId)).map((document) => {
            const expiry = classifyFleetDocumentExpiry(document.expires_on, localDateKey(new Date().toISOString()));
            const expiryLabel = expiry === "expired" ? "Vencido" : expiry === "due_7_days" ? "Vence em até 7 dias" : expiry === "due_30_days" ? "Vence em até 30 dias" : expiry === "due_60_days" ? "Vence em até 60 dias" : expiry === "no_date" ? "Sem data de validade" : "Dentro da validade";
            return <View key={document.id} style={s.item}>
              <Text style={s.itemTitle}>{documentTypeLabels[document.document_type]} · {document.file_name}</Text>
              <Text style={s.itemMeta}>{document.document_number || "Sem número"} · {document.upload_status === "available" ? "Disponível" : "Pendente de carregamento"}</Text>
              <Text style={s.itemMeta}>{expiryLabel}{document.expires_on ? " · " + document.expires_on : ""}</Text>
              {document.upload_status === "available" ? <Pressable style={s.smallAction} onPress={() => void openFleetDocument(document)}><Text style={s.smallActionText}>Abrir documento</Text></Pressable> : <Pressable style={s.smallAction} onPress={() => retryFleetDocument(document)} disabled={saving}><Text style={s.smallActionText}>Repetir carregamento</Text></Pressable>}
              {document.replaces_document_id ? <Text style={s.itemMeta}>Substitui o documento {document.replaces_document_id.slice(0,8)}.</Text> : null}
            </View>;
          })}
          {documentEntityId && !fleetDocuments.some((item) => item.entity_type === documentEntityType && (documentEntityType === "vehicle" ? item.vehicle_id === documentEntityId : item.driver_id === documentEntityId)) ? <Text style={s.empty}>Ainda não existem documentos para esta entidade.</Text> : null}
          {!documentEntityId ? <Text style={s.empty}>Seleccione uma entidade para consultar os documentos associados.</Text> : null}
        </> : null}
        {tab === "vehicles" ? <>
          <Text style={s.sectionTitle}>Registar viatura</Text>
          <TextInput accessibilityLabel="Matrícula" placeholder="Matrícula (ex.: AAA-123-MZ)" value={registration} onChangeText={setRegistration} style={s.input} autoCapitalize="characters" />
          <View style={s.row}>
            <TextInput accessibilityLabel="Marca" placeholder="Marca" value={make} onChangeText={setMake} style={[s.input, s.half]} />
            <TextInput accessibilityLabel="Modelo" placeholder="Modelo" value={model} onChangeText={setModel} style={[s.input, s.half]} />
          </View>
          <TextInput accessibilityLabel="Ano de fabrico" placeholder="Ano de fabrico (opcional)" value={year} onChangeText={setYear} keyboardType="number-pad" style={s.input} />
          <Text style={s.fieldLabel}>Tipo de viatura</Text>
          <View style={s.chips}>{(Object.keys(vehicleTypeLabels) as FleetVehicleType[]).map((value) => (
            <Pressable key={value} onPress={() => setVehicleType(value)} style={[s.chip, vehicleType === value && s.selectedChip]}>
              <Text style={[s.chipText, vehicleType === value && s.selectedChipText]}>{vehicleTypeLabels[value]}</Text>
            </Pressable>
          ))}</View>
          <Text style={s.fieldLabel}>Titularidade</Text>
          <View style={s.chips}>{(["owned", "rented", "leased"] as const).map((value) => (
            <Pressable key={value} onPress={() => setOwnership(value)} style={[s.chip, ownership === value && s.selectedChip]}>
              <Text style={[s.chipText, ownership === value && s.selectedChipText]}>{value === "owned" ? "Própria" : value === "rented" ? "Alugada" : "Leasing"}</Text>
            </Pressable>
          ))}</View>
          <Pressable style={s.primary} onPress={saveVehicle} disabled={saving || !registration.trim()}>
            {saving ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Guardar viatura</Text>}
          </Pressable>
          <Text style={s.sectionTitle}>Viaturas registadas ({vehicles.length})</Text>
          {vehicles.map((vehicle) => (
            <Pressable key={vehicle.id} onPress={() => setSelectedVehicleId(vehicle.id)} style={[s.item, selectedVehicleId === vehicle.id && s.selectedItem]}>
              <Text style={s.itemTitle}>{vehicle.registration_number} · {vehicle.make || "Marca não indicada"} {vehicle.model || ""}</Text>
              <Text style={s.itemMeta}>{vehicleTypeLabels[vehicle.vehicle_type]} · {vehicle.status === "active" ? "Activa" : vehicle.status === "maintenance" ? "Em manutenção" : "Inactiva"}</Text>
            </Pressable>
          ))}
          {selectedVehicleId && vehicles.some((item) => item.id === selectedVehicleId) ? <>
            <Text style={s.sectionTitle}>Editar viatura seleccionada</Text>
            <TextInput accessibilityLabel="Matrícula actualizada" placeholder="Matrícula" value={editVehicleRegistration} onChangeText={setEditVehicleRegistration} style={s.input} autoCapitalize="characters" />
            <View style={s.row}>
              <TextInput accessibilityLabel="Marca actualizada" placeholder="Marca" value={editVehicleMake} onChangeText={setEditVehicleMake} style={[s.input,s.half]} />
              <TextInput accessibilityLabel="Modelo actualizado" placeholder="Modelo" value={editVehicleModel} onChangeText={setEditVehicleModel} style={[s.input,s.half]} />
            </View>
            <TextInput accessibilityLabel="Ano actualizado" placeholder="Ano de fabrico" value={editVehicleYear} onChangeText={setEditVehicleYear} style={s.input} keyboardType="number-pad" />
            <TextInput accessibilityLabel="Notas da viatura" placeholder="Notas" value={editVehicleNotes} onChangeText={setEditVehicleNotes} style={s.input} multiline />
            <Text style={s.fieldLabel}>Estado operacional</Text>
            <View style={s.chips}>{(["active","maintenance","inactive"] as FleetVehicleStatus[]).map((value) => <Pressable key={value} onPress={() => setEditVehicleStatus(value)} style={[s.chip,editVehicleStatus===value&&s.selectedChip]}><Text style={[s.chipText,editVehicleStatus===value&&s.selectedChipText]}>{value==="active"?"Activa":value==="maintenance"?"Em manutenção":"Inactiva"}</Text></Pressable>)}</View>
            <Pressable style={s.primary} onPress={saveVehicleChanges} disabled={saving || !editVehicleRegistration.trim()}><Text style={s.primaryText}>Guardar alterações da viatura</Text></Pressable>
            <Text style={s.sectionTitle}>Histórico da viatura</Text>
            {entityHistory.filter((item)=>item.entity_type==="vehicle"&&item.entity_id===selectedVehicleId).map((item)=><View key={item.id} style={s.item}><Text style={s.itemTitle}>{item.action==="created"?"Registada":item.action==="status_changed"?"Estado alterado":"Dados actualizados"}</Text><Text style={s.itemMeta}>{new Date(item.changed_at).toLocaleString("pt-MZ")}</Text><Text style={s.itemMeta}>{JSON.stringify(item.new_values || {})}</Text></View>)}
          </> : null}
          {vehicles.length === 0 ? <Text style={s.empty}>Ainda não existem viaturas registadas.</Text> : null}
        </> : null}

        {tab === "drivers" ? <>
          <Text style={s.sectionTitle}>Registar motorista</Text>
          <TextInput accessibilityLabel="Nome do motorista" placeholder="Nome completo" value={driverName} onChangeText={setDriverName} style={s.input} />
          <TextInput accessibilityLabel="Telefone do motorista" placeholder="Telefone (+258...)" value={driverPhone} onChangeText={setDriverPhone} keyboardType="phone-pad" style={s.input} />
          <TextInput accessibilityLabel="Número da carta de condução" placeholder="Número da carta (opcional)" value={licenceNumber} onChangeText={setLicenceNumber} style={s.input} />
          <Pressable style={s.primary} onPress={saveDriver} disabled={saving || driverName.trim().length < 2}>
            {saving ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Guardar motorista</Text>}
          </Pressable>
          <Text style={s.sectionTitle}>Motoristas registados ({drivers.length})</Text>
          {drivers.map((driver) => (
            <Pressable key={driver.id} onPress={() => setSelectedDriverId(driver.id)} style={[s.item, selectedDriverId === driver.id && s.selectedItem]}>
              <Text style={s.itemTitle}>{driver.full_name}</Text>
              <Text style={s.itemMeta}>{driver.phone || "Sem telefone"} · {driver.status === "active" ? "Activo" : driver.status === "suspended" ? "Suspenso" : "Inactivo"}</Text>
            </Pressable>
          ))}
          {selectedDriverId && drivers.some((item) => item.id === selectedDriverId) ? <>
            <Text style={s.sectionTitle}>Editar motorista seleccionado</Text>
            <TextInput accessibilityLabel="Nome actualizado" placeholder="Nome completo" value={editDriverName} onChangeText={setEditDriverName} style={s.input} />
            <TextInput accessibilityLabel="Telefone actualizado" placeholder="Telefone (+258...)" value={editDriverPhone} onChangeText={setEditDriverPhone} style={s.input} keyboardType="phone-pad" />
            <TextInput accessibilityLabel="Carta actualizada" placeholder="Número da carta" value={editDriverLicence} onChangeText={setEditDriverLicence} style={s.input} />
            <TextInput accessibilityLabel="Validade da carta" placeholder="Validade da carta (AAAA-MM-DD)" value={editDriverExpiry} onChangeText={setEditDriverExpiry} style={s.input} />
            <TextInput accessibilityLabel="Notas do motorista" placeholder="Notas" value={editDriverNotes} onChangeText={setEditDriverNotes} style={s.input} multiline />
            <Text style={s.fieldLabel}>Estado do motorista</Text>
            <View style={s.chips}>{(["active","inactive","suspended"] as FleetDriverStatus[]).map((value)=><Pressable key={value} onPress={()=>setEditDriverStatus(value)} style={[s.chip,editDriverStatus===value&&s.selectedChip]}><Text style={[s.chipText,editDriverStatus===value&&s.selectedChipText]}>{value==="active"?"Activo":value==="inactive"?"Inactivo":"Suspenso"}</Text></Pressable>)}</View>
            <Pressable style={s.primary} onPress={saveDriverChanges} disabled={saving||editDriverName.trim().length<2}><Text style={s.primaryText}>Guardar alterações do motorista</Text></Pressable>
            <Text style={s.sectionTitle}>Histórico do motorista</Text>
            {entityHistory.filter((item)=>item.entity_type==="driver"&&item.entity_id===selectedDriverId).map((item)=><View key={item.id} style={s.item}><Text style={s.itemTitle}>{item.action==="created"?"Registado":item.action==="status_changed"?"Estado alterado":"Dados actualizados"}</Text><Text style={s.itemMeta}>{new Date(item.changed_at).toLocaleString("pt-MZ")}</Text><Text style={s.itemMeta}>{JSON.stringify(item.new_values || {})}</Text></View>)}
          </> : null}
          {drivers.length === 0 ? <Text style={s.empty}>Ainda não existem motoristas registados.</Text> : null}
        </> : null}

        {tab === "activities" ? <>
          <Text style={s.sectionTitle}>Nova actividade</Text>
          <Text style={s.fieldLabel}>Seleccione a viatura</Text>
          {vehicles.map((vehicle) => <Pressable key={vehicle.id} onPress={() => setSelectedVehicleId(vehicle.id)} style={[s.item, selectedVehicleId === vehicle.id && s.selectedItem]}><Text style={s.itemTitle}>{vehicle.registration_number}</Text></Pressable>)}
          <Text style={s.fieldLabel}>Motorista (opcional)</Text>
          {drivers.map((driver) => <Pressable key={driver.id} onPress={() => setSelectedDriverId(selectedDriverId === driver.id ? "" : driver.id)} style={[s.item, selectedDriverId === driver.id && s.selectedItem]}><Text style={s.itemTitle}>{driver.full_name}</Text></Pressable>)}
          <Text style={s.fieldLabel}>Estado inicial</Text>
          <View style={s.chips}>
            {(["in_progress", "planned"] as const).map((value) => (
              <Pressable key={value} onPress={() => setActivityStatus(value)} style={[s.chip, activityStatus === value && s.selectedChip]}>
                <Text style={[s.chipText, activityStatus === value && s.selectedChipText]}>{value === "planned" ? "Planear para depois" : "Iniciar agora"}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput accessibilityLabel="Origem" placeholder="Origem (opcional)" value={activityOrigin} onChangeText={setActivityOrigin} style={s.input} />
          <TextInput accessibilityLabel="Destino" placeholder="Destino (opcional)" value={activityDestination} onChangeText={setActivityDestination} style={s.input} />
          <TextInput accessibilityLabel="Referência externa" placeholder="Referência do cliente/serviço (opcional)" value={activityReference} onChangeText={setActivityReference} style={s.input} />
          <TextInput accessibilityLabel="Notas da actividade" placeholder="Observações (opcional)" value={activityNotes} onChangeText={setActivityNotes} style={s.input} multiline />
          <TextInput accessibilityLabel="Odómetro inicial" placeholder="Odómetro inicial (opcional)" value={odometerStart} onChangeText={setOdometerStart} keyboardType="decimal-pad" style={s.input} />
          <Text style={s.fieldLabel}>Tipo de actividade</Text>
          <View style={s.chips}>{(Object.keys(activityLabels) as FleetActivityType[]).map((value) => (
            <Pressable key={value} onPress={() => setActivityType(value)} style={[s.chip, activityType === value && s.selectedChip]}>
              <Text style={[s.chipText, activityType === value && s.selectedChipText]}>{activityLabels[value]}</Text>
            </Pressable>
          ))}</View>
          <Text style={s.selection}>Viatura: {selectedVehicle?.registration_number || "Por seleccionar"}</Text>
          <Text style={s.selection}>Motorista: {selectedDriver?.full_name || "Não seleccionado"}</Text>
          <Pressable style={s.primary} onPress={saveActivity} disabled={saving || !selectedVehicleId}>
            {saving ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>{activityStatus === "planned" ? "Guardar actividade planeada" : "Iniciar actividade"}</Text>}
          </Pressable>
          <Text style={s.sectionTitle}>Actividades recentes</Text>
          {activities.map((activity) => {
            const vehicle = vehicles.find((item) => item.id === activity.vehicle_id);
            const driver = drivers.find((item) => item.id === activity.driver_id);
            return <View key={activity.id} style={s.item}>
              <Text style={s.itemTitle}>{activityLabels[activity.activity_type]} · {vehicle?.registration_number || "Viatura"}</Text>
              <Text style={s.itemMeta}>{driver?.full_name || "Sem motorista"} · {activity.status === "completed" ? "Concluída" : activity.status === "in_progress" ? "Em curso" : activity.status === "cancelled" ? "Cancelada" : "Planeada"}</Text>
              {activity.origin_label || activity.destination_label ? <Text style={s.itemMeta}>{activity.origin_label || "Origem não indicada"} → {activity.destination_label || "Destino não indicado"}</Text> : null}
              {activity.external_reference ? <Text style={s.itemMeta}>Referência: {activity.external_reference}</Text> : null}
              {activity.notes ? <Text style={s.itemMeta}>Notas: {activity.notes}</Text> : null}
              {activity.status === "planned" ? (
                <Pressable onPress={() => startPlannedActivity(activity.id)} disabled={saving} style={s.smallAction}>
                  <Text style={s.smallActionText}>Iniciar actividade planeada</Text>
                </Pressable>
              ) : null}
              {activity.status === "in_progress" ? <>
                <TextInput accessibilityLabel="Odómetro final" placeholder="Odómetro final (opcional)" value={odometerEndByActivity[activity.id] || ""} onChangeText={(value) => setOdometerEndByActivity((current) => ({ ...current, [activity.id]: value }))} keyboardType="decimal-pad" style={s.input} />
                <Pressable onPress={() => finishActivity(activity.id)} disabled={saving} style={s.smallAction}>
                  <Text style={s.smallActionText}>Concluir actividade</Text>
                </Pressable>
              </> : null}
              {activity.status === "planned" || activity.status === "in_progress" ? <>
                <TextInput accessibilityLabel="Motivo do cancelamento" placeholder="Motivo do cancelamento (obrigatório)" value={cancellationReasonByActivity[activity.id] || ""} onChangeText={(value) => setCancellationReasonByActivity((current) => ({ ...current, [activity.id]: value }))} style={s.input} />
                <Pressable onPress={() => cancelActivity(activity.id)} disabled={saving || (cancellationReasonByActivity[activity.id] || "").trim().length < 3} style={s.smallAction}>
                  <Text style={s.smallActionText}>Cancelar actividade</Text>
                </Pressable>
              </> : null}
            </View>;
          })}
          {activities.length === 0 ? <Text style={s.empty}>Ainda não existem actividades registadas.</Text> : null}
        </> : null}

        {tab === "maintenance" ? <>
          <Text style={s.sectionTitle}>Registar ordem de manutenção</Text>
          <Text style={s.body}>Registe intervenções preventivas e correctivas, custos e próxima revisão. Estes custos operacionais ficam separados dos movimentos contabilísticos.</Text>
          <Text style={s.fieldLabel}>Viatura</Text>
          {vehicles.map((vehicle) => <Pressable key={vehicle.id} onPress={() => setMaintenanceVehicleId(vehicle.id)} style={[s.item, maintenanceVehicleId === vehicle.id && s.selectedItem]}><Text style={s.itemTitle}>{vehicle.registration_number}</Text></Pressable>)}
          <Text style={s.fieldLabel}>Tipo de manutenção</Text>
          <View style={s.chips}>{(["preventive", "corrective"] as const).map((value) => <Pressable key={value} onPress={() => setMaintenanceType(value)} style={[s.chip, maintenanceType === value && s.selectedChip]}><Text style={[s.chipText, maintenanceType === value && s.selectedChipText]}>{value === "preventive" ? "Preventiva" : "Correctiva"}</Text></Pressable>)}</View>
          <TextInput accessibilityLabel="Intervenção" placeholder="Intervenção (ex.: mudança de óleo)" value={maintenanceTitle} onChangeText={setMaintenanceTitle} style={s.input} />
          <TextInput accessibilityLabel="Descrição da manutenção" placeholder="Descrição e peças utilizadas (opcional)" value={maintenanceDescription} onChangeText={setMaintenanceDescription} style={s.input} multiline />
          <TextInput accessibilityLabel="Fornecedor da manutenção" placeholder="Oficina / fornecedor (opcional)" value={maintenanceSupplier} onChangeText={setMaintenanceSupplier} style={s.input} />
          <View style={s.row}>
            <TextInput accessibilityLabel="Odómetro da manutenção" placeholder="Odómetro (km)" value={maintenanceOdometer} onChangeText={setMaintenanceOdometer} keyboardType="decimal-pad" style={[s.input, s.half]} />
            <TextInput accessibilityLabel="Custo da manutenção" placeholder="Custo (MZN)" value={maintenanceCost} onChangeText={setMaintenanceCost} keyboardType="decimal-pad" style={[s.input, s.half]} />
          </View>
          <Text style={s.fieldLabel}>Próxima revisão (opcional)</Text>
          <View style={s.row}>
            <TextInput accessibilityLabel="Próxima revisão em quilómetros" placeholder="Quilometragem (km)" value={maintenanceNextOdometer} onChangeText={setMaintenanceNextOdometer} keyboardType="decimal-pad" style={[s.input, s.half]} />
            <TextInput accessibilityLabel="Data da próxima revisão" placeholder="AAAA-MM-DD" value={maintenanceNextDate} onChangeText={setMaintenanceNextDate} style={[s.input, s.half]} />
          </View>
          <Pressable style={s.primary} onPress={saveMaintenanceOrder} disabled={saving || !maintenanceVehicleId || maintenanceTitle.trim().length < 3}>
            {saving ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Guardar ordem de manutenção</Text>}
          </Pressable>
          <Text style={s.sectionTitle}>Histórico de manutenção ({maintenanceOrders.length})</Text>
          {maintenanceOrders.map((order) => {
            const vehicle = vehicles.find((item) => item.id === order.vehicle_id);
            return <View key={order.id} style={s.item}>
              <Text style={s.itemTitle}>{order.title} · {vehicle?.registration_number || "Viatura"}</Text>
              <Text style={s.itemMeta}>{order.order_type === "preventive" ? "Preventiva" : "Correctiva"} · {order.status === "planned" ? "Planeada" : order.status === "in_progress" ? "Em curso" : order.status === "completed" ? "Concluída" : "Cancelada"}</Text>
              {order.supplier_name ? <Text style={s.itemMeta}>Fornecedor: {order.supplier_name}</Text> : null}
              <Text style={s.itemMeta}>Custo: {money.format(order.cost_amount)}</Text>
              {order.next_service_odometer != null || order.next_service_date ? <Text style={s.itemMeta}>Próxima revisão: {order.next_service_odometer != null ? order.next_service_odometer.toLocaleString("pt-MZ") + " km" : ""}{order.next_service_date ? " · " + new Date(order.next_service_date + "T00:00:00").toLocaleDateString("pt-MZ") : ""}</Text> : null}
              {order.status === "planned" ? <Pressable onPress={() => changeMaintenanceStatus(order.id, "in_progress")} disabled={saving} style={s.smallAction}><Text style={s.smallActionText}>Iniciar intervenção</Text></Pressable> : null}
              {order.status === "in_progress" ? <Pressable onPress={() => changeMaintenanceStatus(order.id, "completed")} disabled={saving} style={s.smallAction}><Text style={s.smallActionText}>Concluir intervenção</Text></Pressable> : null}
            </View>;
          })}
          {maintenanceOrders.length === 0 ? <Text style={s.empty}>Ainda não existem ordens de manutenção.</Text> : null}

          <Text style={s.sectionTitle}>Registar abastecimento</Text>
          <Text style={s.body}>O total é calculado automaticamente a partir da quantidade e do preço unitário. O sistema não permite regredir a leitura do odómetro.</Text>
          <Text style={s.fieldLabel}>Viatura abastecida</Text>
          {vehicles.map((vehicle) => <Pressable key={vehicle.id} onPress={() => setFuelVehicleId(vehicle.id)} style={[s.item, fuelVehicleId === vehicle.id && s.selectedItem]}><Text style={s.itemTitle}>{vehicle.registration_number}</Text></Pressable>)}
          <Text style={s.fieldLabel}>Motorista (opcional)</Text>
          {drivers.map((driver) => <Pressable key={driver.id} onPress={() => setFuelDriverId(driver.id)} style={[s.item, fuelDriverId === driver.id && s.selectedItem]}><Text style={s.itemTitle}>{driver.full_name}</Text></Pressable>)}
          <Text style={s.fieldLabel}>Combustível</Text>
          <View style={s.chips}>{(["diesel", "petrol", "electric", "lpg", "other"] as const).map((value) => <Pressable key={value} onPress={() => setFuelType(value)} style={[s.chip, fuelType === value && s.selectedChip]}><Text style={[s.chipText, fuelType === value && s.selectedChipText]}>{value === "diesel" ? "Gasóleo" : value === "petrol" ? "Gasolina" : value === "electric" ? "Electricidade" : value === "lpg" ? "GPL" : "Outro"}</Text></Pressable>)}</View>
          <View style={s.row}>
            <TextInput accessibilityLabel="Odómetro no abastecimento" placeholder="Odómetro (km)" value={fuelOdometer} onChangeText={setFuelOdometer} keyboardType="decimal-pad" style={[s.input, s.half]} />
            <TextInput accessibilityLabel="Quantidade abastecida" placeholder="Quantidade (L/kWh)" value={fuelLitres} onChangeText={setFuelLitres} keyboardType="decimal-pad" style={[s.input, s.half]} />
          </View>
          <TextInput accessibilityLabel="Preço unitário do combustível" placeholder="Preço por litro/unidade (MZN)" value={fuelUnitPrice} onChangeText={setFuelUnitPrice} keyboardType="decimal-pad" style={s.input} />
          <TextInput accessibilityLabel="Posto de abastecimento" placeholder="Posto de abastecimento (opcional)" value={fuelStation} onChangeText={setFuelStation} style={s.input} />
          <TextInput accessibilityLabel="Referência do recibo" placeholder="Referência do recibo (opcional)" value={fuelReceipt} onChangeText={setFuelReceipt} style={s.input} />
          <Pressable onPress={() => setFuelFullTank((current) => !current)} style={s.chip}>
            <Text style={s.chipText}>{fuelFullTank ? "✓ Depósito cheio" : "Marcar como depósito cheio"}</Text>
          </Pressable>
          <Text style={s.itemMeta}>A estimativa de consumo (km/L) só será apresentada entre dois abastecimentos consecutivos de depósito cheio.</Text>
          <Text style={s.body}>Total estimado: {money.format((Number(fuelLitres.replace(",", ".")) || 0) * (Number(fuelUnitPrice.replace(",", ".")) || 0))}</Text>
          <Pressable style={s.primary} onPress={saveFuelRecord} disabled={saving || !fuelVehicleId || !fuelOdometer.trim() || !fuelLitres.trim() || !fuelUnitPrice.trim()}>
            {saving ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Guardar abastecimento</Text>}
          </Pressable>
          <Text style={s.sectionTitle}>Histórico de abastecimentos ({fuelRecords.length})</Text>
          {fuelRecords.slice(0, 30).map((record) => {
            const vehicle = vehicles.find((item) => item.id === record.vehicle_id);
            const previousFull = fuelRecords.filter((item) => item.vehicle_id === record.vehicle_id && !item.is_voided && item.fuel_type === record.fuel_type && item.is_full_tank && item.odometer_reading < record.odometer_reading).sort((a,b) => b.odometer_reading-a.odometer_reading)[0];
            const efficiency = previousFull && record.is_full_tank && !record.is_voided ? calculateFuelEfficiency(previousFull, record) : null;
            return <View key={record.id} style={s.item}>
              <Text style={s.itemTitle}>{vehicle?.registration_number || "Viatura"} · {record.fuel_type === "diesel" ? "Gasóleo" : record.fuel_type === "petrol" ? "Gasolina" : record.fuel_type === "electric" ? "Electricidade" : record.fuel_type === "lpg" ? "GPL" : "Outro"}</Text>
              <Text style={s.itemMeta}>{new Date(record.filled_at).toLocaleDateString("pt-MZ")} · {record.odometer_reading.toLocaleString("pt-MZ")} km</Text>
              <Text style={s.itemMeta}>{record.is_voided ? "Anulado · " : ""}{record.litres} {record.fuel_type === "electric" ? "kWh" : record.fuel_type === "petrol" || record.fuel_type === "diesel" ? "L" : "unid."} · {money.format(record.total_amount)} · {record.station_name || "Posto não indicado"}</Text>
              {efficiency != null ? <Text style={s.net}>Consumo médio: {efficiency} km/{record.fuel_type === "electric" ? "kWh" : record.fuel_type === "petrol" || record.fuel_type === "diesel" ? "L" : "unid."}</Text> : null}
              {record.is_full_tank ? <Text style={s.itemMeta}>Depósito cheio</Text> : null}
              {record.is_voided ? <Text style={s.message}>Registo anulado — excluído dos totais. Motivo: {record.correction_reason || "Não indicado"}</Text> : null}
              {record.corrected_at ? <Text style={s.itemMeta}>Última correcção: {new Date(record.corrected_at).toLocaleString("pt-MZ")} · {record.correction_reason}</Text> : null}
              <Text style={s.fieldLabel}>Correcção auditável</Text>
              <View style={s.row}>
                <TextInput accessibilityLabel="Odómetro corrigido" placeholder="Odómetro (km)" value={fuelCorrectionInputs[record.id]?.odometer ?? String(record.odometer_reading)} onChangeText={(value) => setFuelCorrectionInputs((current) => ({ ...current, [record.id]: { odometer: value, litres: current[record.id]?.litres ?? String(record.litres), unitPrice: current[record.id]?.unitPrice ?? String(record.unit_price), reason: current[record.id]?.reason ?? "" } }))} keyboardType="decimal-pad" style={[s.input, s.half]} />
                <TextInput accessibilityLabel="Quantidade corrigida" placeholder="Quantidade" value={fuelCorrectionInputs[record.id]?.litres ?? String(record.litres)} onChangeText={(value) => setFuelCorrectionInputs((current) => ({ ...current, [record.id]: { odometer: current[record.id]?.odometer ?? String(record.odometer_reading), litres: value, unitPrice: current[record.id]?.unitPrice ?? String(record.unit_price), reason: current[record.id]?.reason ?? "" } }))} keyboardType="decimal-pad" style={[s.input, s.half]} />
              </View>
              <TextInput accessibilityLabel="Preço unitário corrigido" placeholder="Preço unitário (MZN)" value={fuelCorrectionInputs[record.id]?.unitPrice ?? String(record.unit_price)} onChangeText={(value) => setFuelCorrectionInputs((current) => ({ ...current, [record.id]: { odometer: current[record.id]?.odometer ?? String(record.odometer_reading), litres: current[record.id]?.litres ?? String(record.litres), unitPrice: value, reason: current[record.id]?.reason ?? "" } }))} keyboardType="decimal-pad" style={s.input} />
              <TextInput accessibilityLabel="Motivo obrigatório da correcção" placeholder="Motivo da correcção (mínimo 5 caracteres)" value={fuelCorrectionInputs[record.id]?.reason ?? ""} onChangeText={(value) => setFuelCorrectionInputs((current) => ({ ...current, [record.id]: { odometer: current[record.id]?.odometer ?? String(record.odometer_reading), litres: current[record.id]?.litres ?? String(record.litres), unitPrice: current[record.id]?.unitPrice ?? String(record.unit_price), reason: value } }))} style={s.input} />
              <Pressable onPress={() => correctFuelRecord(record, false)} disabled={saving || (fuelCorrectionInputs[record.id]?.reason || "").trim().length < 5} style={s.smallAction}>
                <Text style={s.smallActionText}>{record.is_voided ? "Repor com novos valores" : "Guardar correcção"}</Text>
              </Pressable>
              {!record.is_voided ? <Pressable onPress={() => correctFuelRecord(record, true)} disabled={saving || (fuelCorrectionInputs[record.id]?.reason || "").trim().length < 5} style={s.smallAction}>
                <Text style={s.smallActionText}>Anular este abastecimento</Text>
              </Pressable> : null}
            </View>;
          })}
          {fuelRecords.length === 0 ? <Text style={s.empty}>Ainda não existem abastecimentos.</Text> : null}
        </> : null}

        {tab === "incidents" ? <>
          <Text style={s.sectionTitle}>Registar ocorrência</Text>
          <Text style={s.body}>Registe acidentes, avarias, danos, furtos, multas ou situações de segurança. A ocorrência fica ligada à viatura e mantém o histórico de resolução.</Text>
          <Text style={s.fieldLabel}>Viatura</Text>
          {vehicles.map((vehicle) => <Pressable key={vehicle.id} onPress={() => setIncidentVehicleId(vehicle.id)} style={[s.item, incidentVehicleId === vehicle.id && s.selectedItem]}><Text style={s.itemTitle}>{vehicle.registration_number}</Text></Pressable>)}
          <Text style={s.fieldLabel}>Motorista envolvido (opcional)</Text>
          {drivers.map((driver) => <Pressable key={driver.id} onPress={() => setIncidentDriverId(incidentDriverId === driver.id ? "" : driver.id)} style={[s.item, incidentDriverId === driver.id && s.selectedItem]}><Text style={s.itemTitle}>{driver.full_name}</Text></Pressable>)}
          <Text style={s.fieldLabel}>Tipo de ocorrência</Text>
          <View style={s.chips}>{([
            ["accident","Acidente"],["damage","Dano"],["breakdown","Avaria"],["theft","Furto"],
            ["traffic_fine","Multa de trânsito"],["safety","Segurança"],["other","Outra"],
          ] as [FleetIncidentType,string][]).map(([value,label]) => <Pressable key={value} onPress={() => setIncidentType(value)} style={[s.chip, incidentType === value && s.selectedChip]}><Text style={[s.chipText, incidentType === value && s.selectedChipText]}>{label}</Text></Pressable>)}</View>
          <Text style={s.fieldLabel}>Gravidade</Text>
          <View style={s.chips}>{([
            ["low","Baixa"],["medium","Média"],["high","Alta"],["critical","Crítica"],
          ] as [FleetIncidentSeverity,string][]).map(([value,label]) => <Pressable key={value} onPress={() => setIncidentSeverity(value)} style={[s.chip, incidentSeverity === value && s.selectedChip]}><Text style={[s.chipText, incidentSeverity === value && s.selectedChipText]}>{label}</Text></Pressable>)}</View>
          <TextInput accessibilityLabel="Data e hora da ocorrência" placeholder="AAAA-MM-DDTHH:mm" value={incidentOccurredAt} onChangeText={setIncidentOccurredAt} style={s.input} />
          <TextInput accessibilityLabel="Local da ocorrência" placeholder="Local (ex.: EN4, Matola)" value={incidentLocation} onChangeText={setIncidentLocation} style={s.input} />
          <TextInput accessibilityLabel="Descrição da ocorrência" placeholder="Descreva o que aconteceu (mínimo 5 caracteres)" value={incidentDescription} onChangeText={setIncidentDescription} style={s.input} multiline />
          <TextInput accessibilityLabel="Pessoas envolvidas" placeholder="Pessoas envolvidas (opcional)" value={incidentPeople} onChangeText={setIncidentPeople} style={s.input} />
          <TextInput accessibilityLabel="Referência de evidência" placeholder="Referência de foto/documento (opcional)" value={incidentEvidence} onChangeText={setIncidentEvidence} style={s.input} />
          <Pressable style={s.primary} onPress={saveIncident} disabled={saving || !incidentVehicleId || incidentDescription.trim().length < 5}>
            {saving ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Registar ocorrência</Text>}
          </Pressable>
          <Text style={s.sectionTitle}>Histórico de ocorrências ({incidents.length})</Text>
          {incidents.map((incident) => {
            const vehicle = vehicles.find((item) => item.id === incident.vehicle_id);
            const driver = drivers.find((item) => item.id === incident.driver_id);
            const typeLabel: Record<FleetIncidentType,string> = { accident:"Acidente", damage:"Dano", breakdown:"Avaria", theft:"Furto", traffic_fine:"Multa de trânsito", safety:"Segurança", other:"Outra" };
            const severityLabel: Record<FleetIncidentSeverity,string> = { low:"Baixa", medium:"Média", high:"Alta", critical:"Crítica" };
            const statusLabel = incident.status === "reported" ? "Reportada" : incident.status === "investigating" ? "Em investigação" : incident.status === "resolved" ? "Resolvida" : "Encerrada";
            return <View key={incident.id} style={s.item}>
              <Text style={s.itemTitle}>{typeLabel[incident.incident_type]} · {vehicle?.registration_number || "Viatura"}</Text>
              <Text style={s.itemMeta}>{severityLabel[incident.severity]} · {statusLabel} · {new Date(incident.occurred_at).toLocaleString("pt-MZ")}</Text>
              {incident.location_label ? <Text style={s.itemMeta}>Local: {incident.location_label}</Text> : null}
              <Text style={s.itemMeta}>{incident.description}</Text>
              {driver ? <Text style={s.itemMeta}>Motorista: {driver.full_name}</Text> : null}
              {incident.people_involved ? <Text style={s.itemMeta}>Envolvidos: {incident.people_involved}</Text> : null}
              {incident.evidence_reference ? <Text style={s.itemMeta}>Evidência: {incident.evidence_reference}</Text> : null}
              {incident.resolution_notes ? <Text style={s.itemMeta}>Resolução: {incident.resolution_notes}</Text> : null}
              {incident.status === "reported" ? <Pressable onPress={() => changeIncidentStatus(incident.id,"investigating")} disabled={saving} style={s.smallAction}><Text style={s.smallActionText}>Iniciar investigação</Text></Pressable> : null}
              {incident.status === "reported" || incident.status === "investigating" ? <>
                <TextInput accessibilityLabel="Notas de resolução da ocorrência" placeholder="Notas de resolução (obrigatórias para resolver)" value={incidentResolutionById[incident.id] || ""} onChangeText={(value) => setIncidentResolutionById((current) => ({ ...current, [incident.id]: value }))} style={s.input} multiline />
                <Pressable onPress={() => changeIncidentStatus(incident.id,"resolved")} disabled={saving || (incidentResolutionById[incident.id] || "").trim().length < 3} style={s.smallAction}><Text style={s.smallActionText}>Marcar como resolvida</Text></Pressable>
              </> : null}
              {incident.status === "resolved" ? <Pressable onPress={() => changeIncidentStatus(incident.id,"closed")} disabled={saving || (incidentResolutionById[incident.id] || incident.resolution_notes || "").trim().length < 3} style={s.smallAction}><Text style={s.smallActionText}>Encerrar ocorrência</Text></Pressable> : null}
            </View>;
          })}
          {incidents.length === 0 ? <Text style={s.empty}>Ainda não existem ocorrências registadas.</Text> : null}
        </> : null}

        {tab === "daily" ? <>
          <Text style={s.sectionTitle}>Fecho operacional diário</Text>
          <Text style={s.body}>Resumo da actividade e dos movimentos do dia. O resultado financeiro considera apenas movimentos confirmados e não estornados; combustível e manutenção são apresentados separadamente para evitar dupla contagem.</Text>
          <Text style={s.fieldLabel}>Data do fecho</Text>
          <TextInput accessibilityLabel="Data do fecho diário" placeholder="AAAA-MM-DD" value={dailyReportDate} onChangeText={(value) => { setDailyReportDate(value); if (isValidFleetDateKey(value)) setReportMonth(value.slice(0, 7)); }} style={s.input} />
          {!isValidFleetDateKey(dailyReportDate) ? <Text style={s.message}>Data inválida. Use uma data real no formato AAAA-MM-DD; o relatório mantém o último mês válido até corrigir.</Text> : null}
          <View style={s.row}>
            <View style={[s.item, { flex: 1 }]}><Text style={s.itemMeta}>Viaturas utilizadas</Text><Text style={s.itemTitle}>{dailyReport.activeVehicleCount}</Text></View>
            <View style={[s.item, { flex: 1 }]}><Text style={s.itemMeta}>Actividades iniciadas</Text><Text style={s.itemTitle}>{dailyReport.activitiesStarted.length}</Text></View>
          </View>
          <View style={s.row}>
            <View style={[s.item, { flex: 1 }]}><Text style={s.itemMeta}>Concluídas</Text><Text style={s.itemTitle}>{dailyReport.activitiesCompleted.length}</Text></View>
            <View style={[s.item, { flex: 1 }]}><Text style={s.itemMeta}>Pendentes no fecho</Text><Text style={s.itemTitle}>{dailyReport.pendingActivities.length}</Text></View>
          </View>
          <Text style={s.sectionTitle}>Resultado financeiro do dia</Text>
          <View style={s.item}>
            <Text style={s.itemMeta}>Receitas confirmadas</Text><Text style={s.net}>{money.format(dailyReport.incomeMzn)}</Text>
            <Text style={s.itemMeta}>Despesas confirmadas</Text><Text style={s.itemTitle}>{money.format(dailyReport.expenseMzn)}</Text>
            <Text style={s.itemMeta}>Resultado operacional registado</Text><Text style={dailyReport.netMzn >= 0 ? s.net : s.itemTitle}>{money.format(dailyReport.netMzn)}</Text>
            <Text style={s.itemMeta}>{dailyReport.dailyMovements.length} movimentos elegíveis</Text>
          </View>
          <Text style={s.sectionTitle}>Quilometragem e utilização</Text>
          <View style={s.item}>
            <Text style={s.itemTitle}>{dailyReport.knownMileage.toLocaleString("pt-MZ")} km</Text>
            <Text style={s.itemMeta}>Distância calculada nas actividades concluídas com odómetro inicial e final válidos.</Text>
            <Text style={s.itemMeta}>Actividades concluídas sem leitura completa: {dailyReport.mileageMissing.length}</Text>
          </View>
          <Text style={s.sectionTitle}>Combustível e manutenção</Text>
          <View style={s.item}>
            <Text style={s.itemMeta}>Abastecimentos registados: {dailyReport.dailyFuel.length}</Text><Text style={s.itemTitle}>{money.format(dailyReport.dailyFuel.reduce((sum, item) => sum + Number(item.total_amount), 0))}</Text>
            <Text style={s.itemMeta}>Ordens de manutenção abertas no dia: {dailyReport.dailyMaintenance.length}</Text><Text style={s.itemTitle}>{money.format(dailyReport.dailyMaintenance.reduce((sum, item) => sum + Number(item.cost_amount), 0))}</Text>
            <Text style={s.itemMeta}>Estes custos não são adicionados automaticamente às despesas financeiras acima.</Text>
          </View>
          <Text style={s.sectionTitle}>Confirmação do fecho</Text>
          {dailyClosureLoadError ? <Text style={s.itemMeta}>O histórico de fechos não está disponível nesta base de dados ou para o seu perfil. As restantes operações da frota continuam disponíveis. Detalhe: {dailyClosureLoadError}</Text> : null}
          {selectedDailyClosure?.status === "closed" ? <>
            <View style={s.item}>
              <Text style={s.itemTitle}>Dia fechado</Text>
              <Text style={s.itemMeta}>Confirmado em {new Date(selectedDailyClosure.closed_at).toLocaleString("pt-MZ")}</Text>
              <Text style={s.itemMeta}>O snapshot guardado não pode ser substituído sem reabertura autorizada.</Text>
              {selectedDailyClosure.notes ? <Text style={s.itemMeta}>Observações: {selectedDailyClosure.notes}</Text> : null}
            </View>
            <TextInput accessibilityLabel="Motivo para reabrir o fecho" placeholder="Motivo obrigatório para reabrir" value={dailyReopenReason} onChangeText={setDailyReopenReason} style={s.input} />
            <Pressable disabled={saving || dailyReopenReason.trim().length < 3} onPress={() => reopenDailyClose(selectedDailyClosure.id)} style={s.smallAction}><Text style={s.smallActionText}>Reabrir dia com motivo</Text></Pressable>
          </> : <>
            {selectedDailyClosure?.status === "reopened" ? <View style={s.item}>
              <Text style={s.itemTitle}>Fecho reaberto</Text>
              <Text style={s.itemMeta}>Motivo: {selectedDailyClosure.reopen_reason}</Text>
            </View> : <Text style={s.body}>Este dia ainda não tem um fecho confirmado.</Text>}
            <TextInput accessibilityLabel="Observações do fecho diário" placeholder="Observações do responsável (opcional)" value={dailyCloseNotes} onChangeText={setDailyCloseNotes} style={s.input} multiline />
            <Pressable disabled={saving || !isValidFleetDateKey(dailyReportDate)} onPress={confirmDailyClose} style={s.smallAction}><Text style={s.smallActionText}>{selectedDailyClosure?.status === "reopened" ? "Confirmar novo fecho" : "Confirmar e guardar fecho"}</Text></Pressable>
          </>}
          <Text style={s.sectionTitle}>Histórico de fechos</Text>
          {dailyClosures.slice(0, 30).map((closure) => <View key={closure.id} style={s.item}>
            <Text style={s.itemTitle}>{closure.close_date} · {closure.status === "closed" ? "Fechado" : "Reaberto"}</Text>
            <Text style={s.itemMeta}>Receitas {money.format(Number(closure.summary.confirmed_income_mzn || 0))} · Despesas {money.format(Number(closure.summary.confirmed_expense_mzn || 0))}</Text>
            <Text style={s.itemMeta}>Confirmado em {new Date(closure.closed_at).toLocaleString("pt-MZ")}</Text>
          </View>)}
          {dailyClosures.length === 0 ? <Text style={s.empty}>Ainda não existem fechos diários guardados.</Text> : null}
          <Text style={s.sectionTitle}>Auditoria dos fechos</Text>
          {dailyClosureEvents.slice(0, 50).map((event) => <View key={event.id} style={s.item}>
            <Text style={s.itemTitle}>{event.event_type === "closed" ? "Fecho confirmado" : "Fecho reaberto"} · {new Date(event.occurred_at).toLocaleString("pt-MZ")}</Text>
            <Text style={s.itemMeta}>{event.reason || "Sem observações adicionais"}</Text>
          </View>)}
          {dailyClosureEvents.length === 0 ? <Text style={s.empty}>Ainda não existem eventos de auditoria.</Text> : null}
          <Text style={s.sectionTitle}>Divergências da frota</Text>
          <Text style={s.body}>Verificações sobre os registos actualmente carregados; não se limitam à data seleccionada.</Text>
          <View style={s.item}>
            <Text style={s.itemTitle}>{operationalDiscrepancies.length} alertas identificados</Text>
            <Text style={s.itemMeta}>{operationalDiscrepancies.filter((item) => item.severity === "error").length} inconsistências críticas de dados · {operationalDiscrepancies.filter((item) => item.severity === "warning").length} avisos de informação incompleta.</Text>
          </View>
          {operationalDiscrepancies.slice(0, 30).map((issue, index) => {
            const vehicle = vehicles.find((item) => item.id === issue.vehicleId);
            return <View key={`${issue.code}-${issue.vehicleId || "general"}-${index}`} style={s.item}>
              <Text style={s.itemTitle}>{issue.severity === "error" ? "Inconsistência" : "Verificação recomendada"} · {vehicle?.registration_number || "Sem viatura identificada"}</Text>
              <Text style={s.itemMeta}>{issue.message}</Text>
            </View>;
          })}
          {operationalDiscrepancies.length === 0 ? <Text style={s.empty}>Não foram detectadas divergências nos registos actualmente carregados.</Text> : null}
          <Text style={s.sectionTitle}>Pendências em aberto</Text>
          <Text style={s.body}>Backlog actual da frota, independentemente do dia escolhido no relatório.</Text>
          <View style={s.item}>
            <Text style={s.itemTitle}>{dailyReport.openIncidents.length} ocorrências por encerrar</Text>
            <Text style={s.itemMeta}>{dailyReport.openIncidents.filter((item) => item.severity === "critical" || item.severity === "high").length} de gravidade alta ou crítica.</Text>
            <Text style={s.itemMeta}>{dailyReport.pendingActivities.length} actividades planeadas ou em curso.</Text>
            <Text style={s.itemMeta}>{dailyReport.mileageMissing.length} actividades concluídas carecem de leituras completas do odómetro.</Text>
          </View>
          {dailyReport.pendingActivities.map((activity) => {
            const vehicle = vehicles.find((item) => item.id === activity.vehicle_id);
            const driver = drivers.find((item) => item.id === activity.driver_id);
            return <View key={activity.id} style={s.item}><Text style={s.itemTitle}>{activityLabels[activity.activity_type]} · {vehicle?.registration_number || "Viatura"}</Text><Text style={s.itemMeta}>{driver?.full_name || "Sem motorista"} · {activity.status === "planned" ? "Planeada" : "Em curso"}</Text></View>;
          })}
          {dailyReport.openIncidents.slice(0, 10).map((incident) => <View key={incident.id} style={s.item}><Text style={s.itemTitle}>{incident.description}</Text><Text style={s.itemMeta}>{incident.severity === "critical" ? "Crítica" : incident.severity === "high" ? "Alta" : incident.severity === "medium" ? "Média" : "Baixa"} · {new Date(incident.occurred_at).toLocaleDateString("pt-MZ")} · {incident.status === "reported" ? "Reportada" : incident.status === "investigating" ? "Em investigação" : "Resolvida"}</Text></View>)}
          {dailyReport.pendingActivities.length === 0 && dailyReport.openIncidents.length === 0 && dailyReport.mileageMissing.length === 0 ? <Text style={s.empty}>Não foram identificadas pendências operacionais nos dados disponíveis.</Text> : null}
        </> : null}

        {tab === "finance" ? <>
          <Text style={s.sectionTitle}>Registar receita ou despesa</Text>
          <Text style={s.body}>Registe movimentos em dinheiro, transferência bancária ou outros meios manuais. Os pagamentos M-Pesa serão associados através do fluxo de confirmação do servidor.</Text>
          <Text style={s.fieldLabel}>Tipo de movimento</Text>
          <View style={s.chips}>
            {(["income", "expense"] as const).map((value) => (
              <Pressable key={value} onPress={() => {
                setFinancialRecordType(value);
                setFinancialPurpose(value === "income" ? "trip_income" : "fuel_expense");
              }} style={[s.chip, financialRecordType === value && s.selectedChip]}>
                <Text style={[s.chipText, financialRecordType === value && s.selectedChipText]}>{value === "income" ? "Receita" : "Despesa"}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={s.fieldLabel}>Finalidade</Text>
          <View style={s.chips}>{(financialRecordType === "income" ? incomePurposes : expensePurposes).map((value) => (
            <Pressable key={value} onPress={() => setFinancialPurpose(value)} style={[s.chip, financialPurpose === value && s.selectedChip]}>
              <Text style={[s.chipText, financialPurpose === value && s.selectedChipText]}>{purposeLabels[value]}</Text>
            </Pressable>
          ))}</View>
          <Text style={s.fieldLabel}>Origem do movimento</Text>
          <View style={s.chips}>{([
            ["cash", "Dinheiro"], ["bank_transfer", "Transferência bancária"], ["manual", "Outro registo manual"],
          ] as const).map(([value, label]) => (
            <Pressable key={value} onPress={() => setFinancialSource(value)} style={[s.chip, financialSource === value && s.selectedChip]}>
              <Text style={[s.chipText, financialSource === value && s.selectedChipText]}>{label}</Text>
            </Pressable>
          ))}</View>
          <Text style={s.fieldLabel}>Viatura associada</Text>
          {vehicles.map((vehicle) => (
            <Pressable key={vehicle.id} onPress={() => { setSelectedVehicleId(vehicle.id); setFinancialActivityId(""); }} style={[s.item, selectedVehicleId === vehicle.id && s.selectedItem]}>
              <Text style={s.itemTitle}>{vehicle.registration_number}</Text>
            </Pressable>
          ))}
          <Text style={s.fieldLabel}>Motorista (opcional)</Text>
          {drivers.map((driver) => (
            <Pressable key={driver.id} onPress={() => setSelectedDriverId(selectedDriverId === driver.id ? "" : driver.id)} style={[s.item, selectedDriverId === driver.id && s.selectedItem]}>
              <Text style={s.itemTitle}>{driver.full_name}</Text>
            </Pressable>
          ))}
          <Text style={s.fieldLabel}>Actividade (opcional)</Text>
          {activities.filter((activity) => activity.vehicle_id === selectedVehicleId).map((activity) => (
            <Pressable key={activity.id} onPress={() => setFinancialActivityId(financialActivityId === activity.id ? "" : activity.id)} style={[s.item, financialActivityId === activity.id && s.selectedItem]}>
              <Text style={s.itemTitle}>{activityLabels[activity.activity_type]} · {new Date(activity.started_at || activity.completed_at || Date.now()).toLocaleDateString("pt-MZ")}</Text>
            </Pressable>
          ))}
          <TextInput accessibilityLabel="Montante em meticais" placeholder="Montante (MZN)" value={financialAmount} onChangeText={setFinancialAmount} keyboardType="decimal-pad" style={s.input} />
          <TextInput accessibilityLabel="Descrição do movimento" placeholder="Descrição do movimento" value={financialDescription} onChangeText={setFinancialDescription} style={s.input} />
          <Pressable style={s.primary} onPress={saveFinancialRecord} disabled={saving || !selectedVehicleId || !financialAmount.trim() || !financialDescription.trim()}>
            {saving ? <ActivityIndicator color="#FFF" /> : <Text style={s.primaryText}>Guardar movimento</Text>}
          </Pressable>

          <Text style={s.sectionTitle}>Resultados por período</Text>
          <View style={s.row}>
            <Pressable onPress={() => setReportMonth((current) => shiftMonth(current, -1))} style={s.chip}>
              <Text style={s.chipText}>← Mês anterior</Text>
            </Pressable>
            <View style={[s.chip, s.selectedChip]}>
              <Text style={[s.chipText, s.selectedChipText]}>{new Date(Number(reportMonth.slice(0, 4)), Number(reportMonth.slice(5, 7)) - 1, 1).toLocaleDateString("pt-MZ", { month: "long", year: "numeric" })}</Text>
            </View>
            <Pressable onPress={() => setReportMonth((current) => shiftMonth(current, 1))} style={s.chip}>
              <Text style={s.chipText}>Mês seguinte →</Text>
            </Pressable>
          </View>
          <Text style={s.body}>Movimentos confirmados no período seleccionado. Registos anulados não entram nos totais.</Text>
          <Text style={s.sectionTitle}>Resultado por viatura</Text>
          {summaries.map((summary) => {
            const vehicle = vehicles.find((item) => item.id === summary.vehicleId);
            return <View key={summary.vehicleId} style={s.item}>
              <Text style={s.itemTitle}>{vehicle?.registration_number || summary.vehicleId}</Text>
              <Text style={s.itemMeta}>Receitas: {money.format(summary.incomeMzn)}</Text>
              <Text style={s.itemMeta}>Despesas: {money.format(summary.expenseMzn)}</Text>
              <Text style={s.net}>Resultado: {money.format(summary.netMzn)}</Text>
            </View>;
          })}
          {summaries.length === 0 ? <Text style={s.empty}>Ainda não existem movimentos financeiros associados a viaturas neste mês.</Text> : null}
          <Text style={s.sectionTitle}>Resultado por motorista</Text>
          {driverSummaries.map((summary) => {
            const driver = drivers.find((item) => item.id === summary.driverId);
            return <View key={summary.driverId} style={s.item}>
              <Text style={s.itemTitle}>{driver?.full_name || summary.driverId}</Text>
              <Text style={s.itemMeta}>Receitas: {money.format(summary.incomeMzn)}</Text>
              <Text style={s.itemMeta}>Despesas: {money.format(summary.expenseMzn)}</Text>
              <Text style={s.net}>Resultado: {money.format(summary.netMzn)}</Text>
            </View>;
          })}
          {driverSummaries.length === 0 ? <Text style={s.empty}>Ainda não existem movimentos associados a motoristas neste mês.</Text> : null}
          <Text style={s.sectionTitle}>Movimentos recentes ({financial.length})</Text>
          {financial.slice(0, 20).map((record) => {
            const vehicle = vehicles.find((item) => item.id === record.vehicle_id);
            return <View key={record.id} style={s.item}>
              <Text style={s.itemTitle}>{purposeLabels[record.purpose_code]}</Text>
              <Text style={s.itemMeta}>{vehicle?.registration_number || "Sem viatura"} · {new Date(record.occurred_at).toLocaleDateString("pt-MZ")}</Text>
              <Text style={record.record_type === "income" ? s.net : s.itemMeta}>{record.record_type === "income" ? "+" : "−"} {money.format(record.amount)}</Text>
              <Text style={s.itemMeta}>{record.description}{record.status === "voided" ? " · Anulado" : record.source_type === "payment" && record.payment_status === "reversed" ? " · Estornado pelo provedor" : ""}</Text>
            </View>;
          })}
          {financial.length === 0 ? <Text style={s.empty}>Ainda não existem movimentos registados.</Text> : null}
        </> : null}

        {tab === "vehicles" ? <View style={s.assignment}>
          <Text style={s.sectionTitle}>Afectar motorista à viatura</Text>
          <Text style={s.body}>Seleccione uma viatura e um motorista nas listas acima ou nos separadores correspondentes.</Text>
          <Text style={s.selection}>Viatura: {selectedVehicle?.registration_number || "Por seleccionar"}</Text>
          <Text style={s.selection}>Motorista: {selectedDriver?.full_name || "Por seleccionar"}</Text>
          <Pressable style={s.secondary} onPress={assignDriver} disabled={saving || !selectedVehicleId || !selectedDriverId}>
            <Text style={s.secondaryText}>Confirmar afectação</Text>
          </Pressable>
          <View style={s.row}>
            <Text style={[s.sectionTitle, { flex: 1 }]}>
              {showAssignmentHistory ? "Histórico de afectações" : "Afectações activas"} ({assignments.length})
            </Text>
            <Pressable onPress={() => setShowAssignmentHistory((current) => !current)} style={s.chip}>
              <Text style={s.chipText}>{showAssignmentHistory ? "Ver activas" : "Ver histórico"}</Text>
            </Pressable>
          </View>
          {assignments.map((assignment) => {
            const vehicle = vehicles.find((item) => item.id === assignment.vehicle_id);
            const driver = drivers.find((item) => item.id === assignment.driver_id);
            return <View key={assignment.id} style={s.item}>
              <Text style={s.itemTitle}>{vehicle?.registration_number || "Viatura"} · {driver?.full_name || "Motorista"}</Text>
              <Text style={s.itemMeta}>Desde {new Date(assignment.started_at).toLocaleDateString("pt-MZ")}{assignment.ended_at ? ` · Até ${new Date(assignment.ended_at).toLocaleDateString("pt-MZ")}` : ""}</Text>
              <Text style={s.itemMeta}>{assignment.status === "active" ? "Activa" : "Encerrada"}</Text>
              {assignment.status === "active" ? (
                <Pressable onPress={() => closeAssignment(assignment.id)} disabled={saving} style={s.smallAction}>
                  <Text style={s.smallActionText}>Encerrar afectação</Text>
                </Pressable>
              ) : null}
            </View>;
          })}
        </View> : null}
      </View>
      <Text style={s.footer}>Os registos financeiros ligados a pagamentos exigem confirmação e lançamento contabilístico no servidor.</Text>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: "#F5F7F6" },
  content: { padding: 20, paddingBottom: 40, width: "100%", maxWidth: 760, alignSelf: "center" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28, backgroundColor: "#F5F7F6" },
  back: { paddingVertical: 8, marginBottom: 12 },
  link: { color: "#176B55", fontSize: 15, fontWeight: "700" },
  brand: { color: "#176B55", fontSize: 13, fontWeight: "800", letterSpacing: 2, marginBottom: 10 },
  title: { color: "#17211D", fontSize: 28, fontWeight: "800", marginBottom: 8 },
  body: { color: "#59645F", fontSize: 15, lineHeight: 22, marginBottom: 14 },
  tabs: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginVertical: 14 },
  tab: { paddingHorizontal: 14, paddingVertical: 12, borderRadius: 10, borderWidth: 1, borderColor: "#CBD5D0", backgroundColor: "#FFF" },
  activeTab: { backgroundColor: "#176B55", borderColor: "#176B55" },
  tabText: { color: "#315047", fontSize: 14, fontWeight: "700" },
  activeTabText: { color: "#FFF" },
  panel: { backgroundColor: "#FFF", borderWidth: 1, borderColor: "#DCE4E0", borderRadius: 16, padding: 16 },
  sectionTitle: { color: "#17211D", fontSize: 19, fontWeight: "800", marginTop: 12, marginBottom: 12 },
  input: { minHeight: 54, borderWidth: 1, borderColor: "#CBD5D0", borderRadius: 11, paddingHorizontal: 14, fontSize: 16, color: "#17211D", marginBottom: 10, backgroundColor: "#FFF", flex: 1 },
  row: { flexDirection: "row", gap: 10 },
  half: { minWidth: 0 },
  fieldLabel: { color: "#35443D", fontSize: 14, fontWeight: "700", marginVertical: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 10 },
  chip: { borderWidth: 1, borderColor: "#C8D4CE", borderRadius: 20, paddingHorizontal: 13, paddingVertical: 9, backgroundColor: "#FFF" },
  selectedChip: { backgroundColor: "#E4F1EB", borderColor: "#176B55" },
  chipText: { color: "#35443D", fontSize: 13, fontWeight: "600" },
  selectedChipText: { color: "#176B55" },
  primary: { minHeight: 54, borderRadius: 11, backgroundColor: "#176B55", alignItems: "center", justifyContent: "center", padding: 12, marginVertical: 12 },
  primaryText: { color: "#FFF", fontSize: 16, fontWeight: "800" },
  secondary: { minHeight: 52, borderRadius: 11, borderWidth: 1, borderColor: "#176B55", alignItems: "center", justifyContent: "center", padding: 12, marginVertical: 10 },
  secondaryText: { color: "#176B55", fontSize: 15, fontWeight: "800" },
  item: { borderWidth: 1, borderColor: "#E0E7E3", borderRadius: 11, padding: 13, marginBottom: 8, backgroundColor: "#FFF" },
  selectedItem: { borderColor: "#176B55", backgroundColor: "#EEF6F1" },
  itemTitle: { color: "#17211D", fontSize: 15, fontWeight: "800", marginBottom: 4 },
  itemMeta: { color: "#64716A", fontSize: 13, lineHeight: 19 },
  selection: { color: "#35443D", fontSize: 14, marginVertical: 3 },
  net: { color: "#176B55", fontSize: 15, fontWeight: "800", marginTop: 5 },
  assignment: { borderTopWidth: 1, borderTopColor: "#E0E7E3", marginTop: 18, paddingTop: 8 },
  smallAction: { alignSelf: "flex-start", paddingVertical: 9, paddingHorizontal: 12, borderRadius: 8, backgroundColor: "#E4F1EB", marginTop: 8 },
  smallActionText: { color: "#176B55", fontSize: 13, fontWeight: "800" },
  empty: { color: "#718078", fontSize: 14, paddingVertical: 12 },
  message: { color: "#9A3B32", backgroundColor: "#FCEDEA", borderRadius: 10, padding: 12, marginVertical: 10, fontSize: 14 },
  footer: { color: "#78847D", fontSize: 12, lineHeight: 18, textAlign: "center", marginTop: 18 },
});
