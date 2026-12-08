import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { supabase } from "@/lib/supabase";
import {
  closeFleetAssignment, completeFleetActivity, createFleetFinancialAttribution,
  createFleetActivity, createFleetAssignment, createFleetDriver, createFleetVehicle,
  listFleetActivities, listFleetAssignments, listFleetDrivers,
  listFleetFinancialAttributions, listFleetVehicles, startFleetActivity, cancelFleetActivity,
} from "@/modules/fleet/repository";
import { summarizeDriverFinancials, summarizeVehicleFinancials } from "@/modules/fleet/domain";
import type {
  FleetActivity, FleetActivityType, FleetDriver, FleetPurposeCode, FleetVehicle, FleetVehicleAssignment, FleetVehicleType,
} from "@/modules/fleet/types";

type Tab = "vehicles" | "drivers" | "activities" | "finance";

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
const expensePurposes: FleetPurposeCode[] = ["driver_payout", "fuel_expense", "maintenance_expense", "insurance_expense", "licence_tax_expense", "toll_parking_expense", "platform_fee", "customer_refund", "other_expense"];

function getMonthRange(value: string) {
  const [year, month] = value.split("-").map(Number);
  const fromDate = new Date(year, month - 1, 1);
  const toDate = new Date(year, month, 1);
  return { from: fromDate.toISOString(), to: toDate.toISOString() };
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
  const [userId, setUserId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [showAssignmentHistory, setShowAssignmentHistory] = useState(false);

  const [registration, setRegistration] = useState("");
  const [make, setMake] = useState("");
  const [model, setModel] = useState("");
  const [year, setYear] = useState("");
  const [vehicleType, setVehicleType] = useState<FleetVehicleType>("car");
  const [ownership, setOwnership] = useState<"owned" | "rented" | "leased">("owned");
  const [driverName, setDriverName] = useState("");
  const [driverPhone, setDriverPhone] = useState("");
  const [licenceNumber, setLicenceNumber] = useState("");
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
  const [reportMonth, setReportMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  });

  const reload = useCallback(async () => {
    if (!supabase || !organizationId) return;
    const { from, to } = getMonthRange(reportMonth);
    const [vehicleRows, driverRows, activityRows, assignmentRows, financialRows] = await Promise.all([
      listFleetVehicles(supabase, organizationId),
      listFleetDrivers(supabase, organizationId),
      listFleetActivities(supabase, organizationId),
      listFleetAssignments(supabase, organizationId, { includeClosed: showAssignmentHistory }),
      listFleetFinancialAttributions(supabase, organizationId, { from, to }),
    ]);
    setVehicles(vehicleRows);
    setDrivers(driverRows);
    setActivities(activityRows);
    setAssignments(assignmentRows);
    setFinancial(financialRows);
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
        if (active) setUserId(data.user.id);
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

  const summaries = useMemo(() => {
    const { from, to } = getMonthRange(reportMonth);
    return summarizeVehicleFinancials(financial, from, to);
  }, [financial, reportMonth]);

  const runSave = async (action: () => Promise<void>, successMessage: string) => {
    setSaving(true);
    setMessage("");
    try {
      await action();
      await reload();
      setMessage(successMessage);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Não foi possível guardar os dados.");
    } finally {
      setSaving(false);
    }
  };

  const saveVehicle = () => runSave(async () => {
    if (!supabase || !organizationId || !userId) throw new Error("A sessão ou organização não está disponível.");
    const created = await createFleetVehicle(supabase, {
      organizationId, registrationNumber: registration, make, model,
      manufactureYear: year.trim() ? Number(year) : null,
      vehicleType, ownershipType: ownership, createdBy: userId,
    });
    setSelectedVehicleId(created.id);
    setRegistration(""); setMake(""); setModel(""); setYear("");
  }, "Viatura registada com sucesso.");

  const saveDriver = () => runSave(async () => {
    if (!supabase || !organizationId || !userId) throw new Error("A sessão ou organização não está disponível.");
    const created = await createFleetDriver(supabase, {
      organizationId, fullName: driverName, phone: driverPhone,
      licenceNumber, createdBy: userId,
    });
    setSelectedDriverId(created.id);
    setDriverName(""); setDriverPhone(""); setLicenceNumber("");
  }, "Motorista registado com sucesso.");

  const assignDriver = () => runSave(async () => {
    if (!supabase || !organizationId || !userId || !selectedVehicleId || !selectedDriverId) {
      throw new Error("Seleccione uma viatura e um motorista.");
    }
    await createFleetAssignment(supabase, {
      organizationId, vehicleId: selectedVehicleId, driverId: selectedDriverId, createdBy: userId,
    });
  }, "Afectação registada. A viatura e o motorista ficam associados.");

  const saveActivity = () => runSave(async () => {
    if (!supabase || !organizationId || !userId || !selectedVehicleId) {
      throw new Error("Seleccione a viatura da actividade.");
    }
    await createFleetActivity(supabase, {
      organizationId, vehicleId: selectedVehicleId,
      driverId: selectedDriverId || null,
      activityType, status: activityStatus,
      startedAt: activityStatus === "in_progress" ? new Date().toISOString() : null,
      originLabel: activityOrigin,
      destinationLabel: activityDestination,
      externalReference: activityReference,
      notes: activityNotes,
      odometerStart: odometerStart.trim() ? Number(odometerStart) : null,
      createdBy: userId,
    });
    setActivityOrigin(""); setActivityDestination(""); setActivityReference("");
    setActivityNotes(""); setOdometerStart("");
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

  const driverSummaries = useMemo(() => {
    const { from, to } = getMonthRange(reportMonth);
    return summarizeDriverFinancials(financial, from, to);
  }, [financial, reportMonth]);

  const selectedVehicle = vehicles.find((item) => item.id === selectedVehicleId);
  const selectedDriver = drivers.find((item) => item.id === selectedDriverId);

  if (loading) return <View style={s.center}><ActivityIndicator size="large" color="#176B55" /><Text style={s.body}>A carregar a frota...</Text></View>;

  return (
    <ScrollView style={s.page} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
      <Pressable onPress={() => router.back()} style={s.back}><Text style={s.link}>← Voltar às organizações</Text></Pressable>
      <Text style={s.brand}>MEURUCA · FROTA</Text>
      <Text style={s.title}>Gestão da operação</Text>
      <Text style={s.body}>Registe viaturas, motoristas e actividades. Os dados ficam associados à organização seleccionada.</Text>

      <View style={s.tabs}>
        {([
          ["vehicles", "Viaturas"], ["drivers", "Motoristas"],
          ["activities", "Actividades"], ["finance", "Resultados"],
        ] as [Tab, string][]).map(([value, label]) => (
          <Pressable key={value} onPress={() => setTab(value)} style={[s.tab, tab === value && s.activeTab]}>
            <Text style={[s.tabText, tab === value && s.activeTabText]}>{label}</Text>
          </Pressable>
        ))}
      </View>

      {message ? <Text accessibilityRole="alert" style={s.message}>{message}</Text> : null}

      <View style={s.panel}>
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
