import type { SupabaseClient } from "@supabase/supabase-js";
import { completeFleetDocumentUpload, getFleetDocumentUploadJob, listAllFleetDocumentUploadJobs, listFleetDocumentUploadJobs, markFleetDocumentUploadAttempt, persistFleetDocumentFile } from "./fleet-document-queue";
import { cacheFleetDocuments, listCachedFleetDocuments } from "./fleet-document-cache";

export const FLEET_DOCUMENT_BUCKET = "fleet-documents";
export const FLEET_DOCUMENT_MAX_BYTES = 15 * 1024 * 1024;
export const FLEET_DOCUMENT_MIME_TYPES = [
  "application/pdf", "image/jpeg", "image/png", "image/webp",
] as const;

export type FleetDocumentMimeType = typeof FLEET_DOCUMENT_MIME_TYPES[number];
export type FleetDocumentEntityType = "vehicle" | "driver";
export type FleetDocumentType =
  | "registration" | "insurance" | "inspection" | "licence_tax" | "vehicle_photo"
  | "maintenance_invoice" | "fuel_receipt" | "incident_evidence"
  | "driving_licence" | "employment_contract" | "training_certificate" | "other";

export interface FleetDocument {
  id: string;
  organization_id: string;
  entity_type: FleetDocumentEntityType;
  vehicle_id: string | null;
  driver_id: string | null;
  document_type: FleetDocumentType;
  document_number: string | null;
  issued_on: string | null;
  expires_on: string | null;
  storage_path: string;
  file_name: string;
  content_type: FleetDocumentMimeType;
  file_size_bytes: number;
  notes: string | null;
  replaces_document_id: string | null;
  uploaded_by: string;
  uploaded_at: string;
  upload_status: "pending" | "available";
}

export interface FleetDocumentFile {
  uri: string;
  name: string;
  mimeType?: string | null;
  size?: number | null;
}

export interface CreateFleetDocumentInput {
  organizationId: string;
  entityType: FleetDocumentEntityType;
  entityId: string;
  documentType: FleetDocumentType;
  file: FleetDocumentFile;
  documentNumber?: string;
  issuedOn?: string;
  expiresOn?: string;
  notes?: string;
  replacesDocumentId?: string;
}

function createId(): string {
  // UUID v4 generated locally so the object key can be fixed before the first insert.
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    return (character === "x" ? random : (random & 0x3) | 0x8).toString(16);
  });
}

function safeFileName(value: string): string {
  const base = value.split(/[\\/]/).pop()?.trim() || "documento";
  const safe = base.normalize("NFKC").replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^\.+/, "");
  if (!safe || safe.length > 180) throw new Error("O nome do ficheiro é inválido ou demasiado longo.");
  return safe;
}

function validateFile(file: FleetDocumentFile): FleetDocumentMimeType {
  if (!file.uri?.trim()) throw new Error("Seleccione um ficheiro.");
  if (file.size != null && (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > FLEET_DOCUMENT_MAX_BYTES)) {
    throw new Error("O ficheiro deve ter entre 1 byte e 15 MB.");
  }
  const mime = file.mimeType?.toLowerCase();
  if (!mime || !FLEET_DOCUMENT_MIME_TYPES.includes(mime as FleetDocumentMimeType)) {
    throw new Error("Formato não suportado. Use PDF, JPG, PNG ou WebP.");
  }
  return mime as FleetDocumentMimeType;
}

function assertEntityDocumentType(entityType: FleetDocumentEntityType, documentType: FleetDocumentType): void {
  const vehicleTypes: FleetDocumentType[] = [
    "registration", "insurance", "inspection", "licence_tax", "vehicle_photo",
    "maintenance_invoice", "fuel_receipt", "incident_evidence", "other",
  ];
  const driverTypes: FleetDocumentType[] = [
    "driving_licence", "employment_contract", "training_certificate", "other",
  ];
  if (!(entityType === "vehicle" ? vehicleTypes : driverTypes).includes(documentType)) {
    throw new Error("O tipo de documento não corresponde à entidade seleccionada.");
  }
}

export async function listFleetDocuments(
  client: SupabaseClient | null,
  organizationId: string,
  filter: { vehicleId?: string; driverId?: string } = {},
  actorId?: string,
): Promise<FleetDocument[]> {
  if (!organizationId.trim()) throw new Error("A organização é obrigatória.");
  if (filter.vehicleId && filter.driverId) throw new Error("Seleccione apenas uma entidade.");
  let remoteRows: FleetDocument[] = [];
  let remoteError: unknown = null;
  if (client) {
    let query = client.from("fleet_documents").select("*")
      .eq("organization_id", organizationId)
      .order("uploaded_at", { ascending: false });
    if (filter.vehicleId) query = query.eq("vehicle_id", filter.vehicleId);
    if (filter.driverId) query = query.eq("driver_id", filter.driverId);
    const { data, error } = await query;
    if (error) remoteError = error;
    else {
      remoteRows = (data ?? []) as FleetDocument[];
      // Only a complete organization-wide result is a safe cache snapshot.
      // A successful full refresh also removes rows deleted remotely, preventing
      // stale documents from reappearing when the device goes offline later.
      if (actorId && !filter.vehicleId && !filter.driverId) {
        try { await cacheFleetDocuments(organizationId, actorId, remoteRows); }
        catch { /* A cache failure must not hide authoritative online results. */ }
      }
    }
  }
  let cachedRows: FleetDocument[] = [];
  let localJobs: Awaited<ReturnType<typeof listAllFleetDocumentUploadJobs>> = [];
  if (actorId) {
    try { cachedRows = await listCachedFleetDocuments(organizationId, actorId, filter); }
    catch { /* Keep online results usable if local SQLite is temporarily unavailable. */ }
    try { localJobs = await listAllFleetDocumentUploadJobs(organizationId, actorId, 100); }
    catch { /* Queue access is best-effort for the read path. */ }
  }
  const localRows = localJobs
    .filter((job) => job.metadata)
    .map((job) => ({
      ...(job.metadata as unknown as FleetDocument),
      uploaded_at: String(job.metadata?.uploaded_at || job.updatedAt),
      upload_status: "pending" as const,
    }))
    .filter((document) => !filter.vehicleId || document.vehicle_id === filter.vehicleId)
    .filter((document) => !filter.driverId || document.driver_id === filter.driverId);
  // Server rows are authoritative; the cache fills offline gaps; pending local
  // uploads are included last only when no server/cache version exists.
  const byId = new Map<string, FleetDocument>();
  for (const document of cachedRows) byId.set(document.id, document);
  for (const document of localRows) if (!byId.has(document.id)) byId.set(document.id, document);
  for (const document of remoteRows) byId.set(document.id, document);
  const combined = [...byId.values()].sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at));
  if (remoteError && combined.length === 0) throw remoteError;
  if (!client && combined.length === 0 && localJobs.length === 0) {
    return [];
  }
  return combined;
}

export async function createFleetDocument(
  client: SupabaseClient,
  input: CreateFleetDocumentInput,
): Promise<FleetDocument> {
  if (!input.organizationId.trim() || !input.entityId.trim()) {
    throw new Error("A organização e a entidade são obrigatórias.");
  }
  assertEntityDocumentType(input.entityType, input.documentType);
  let preparedFile = input.file;
  if (preparedFile.size == null || !preparedFile.mimeType) {
    const response = await fetch(preparedFile.uri);
    if (!response.ok) throw new Error("Não foi possível ler o ficheiro seleccionado neste dispositivo.");
    const blob = await response.blob();
    preparedFile = { ...preparedFile, size: preparedFile.size ?? blob.size, mimeType: preparedFile.mimeType ?? blob.type };
  }
  const contentType = validateFile(preparedFile);
  const fileName = safeFileName(preparedFile.name);
  if (input.issuedOn && input.expiresOn && input.expiresOn < input.issuedOn) {
    throw new Error("A validade não pode ser anterior à data de emissão.");
  }
  // getSession reads the locally persisted session and does not require a fresh
  // network round-trip, allowing the document to be queued while disconnected.
  const { data: auth, error: authError } = await client.auth.getSession();
  if (authError) throw authError;
  if (!auth.session?.user) throw new Error("A sessão expirou. Inicie sessão novamente.");

  const actorId = auth.session.user.id;
  const id = createId();
  const storagePath = `${input.organizationId}/${input.entityType}/${input.entityId}/${id}/${fileName}`;
  const createdAt = new Date().toISOString();
  const row = {
    id,
    organization_id: input.organizationId,
    entity_type: input.entityType,
    vehicle_id: input.entityType === "vehicle" ? input.entityId : null,
    driver_id: input.entityType === "driver" ? input.entityId : null,
    document_type: input.documentType,
    document_number: input.documentNumber?.trim() || null,
    issued_on: input.issuedOn || null,
    expires_on: input.expiresOn || null,
    storage_path: storagePath,
    file_name: fileName,
    content_type: contentType,
    file_size_bytes: preparedFile.size as number,
    notes: input.notes?.trim() || null,
    replaces_document_id: input.replacesDocumentId || null,
    uploaded_by: actorId,
    uploaded_at: createdAt,
    upload_status: "pending" as const,
  };
  // Persist the binary and its complete, idempotent metadata before attempting
  // any remote operation. The UUID remains stable across app restarts/retries.
  const durable = await persistFleetDocumentFile({
    documentId: id, organizationId: input.organizationId, actorId,
    sourceUri: preparedFile.uri, fileName, contentType,
    fileSizeBytes: row.file_size_bytes, metadata: row,
  });

  try {
    const { data: existing, error: lookupError } = await client.from("fleet_documents")
      .select("*").eq("id", id).eq("organization_id", input.organizationId)
      .eq("uploaded_by", actorId).maybeSingle();
    if (lookupError) throw lookupError;
    let document: FleetDocument;
    if (existing) document = existing as FleetDocument;
    else {
      const { data, error } = await client.from("fleet_documents").insert(row).select("*").single();
      if (error) throw error;
      if (!data) throw new Error("Não foi possível registar os metadados do documento.");
      document = data as FleetDocument;
    }
    if (document.upload_status === "available") {
      await completeFleetDocumentUpload(id, input.organizationId, actorId);
      return document;
    }
    await uploadPendingFleetDocument(client, document, {
      uri: durable.localUri, name: durable.fileName, mimeType: durable.contentType, size: durable.fileSizeBytes,
    });
    await completeFleetDocumentUpload(id, input.organizationId, actorId);
    return { ...document, upload_status: "available" };
  } catch (error) {
    await markFleetDocumentUploadAttempt(id, input.organizationId, actorId,
      error instanceof Error ? error.message : "Falha no envio; o documento ficou guardado neste dispositivo.");
    // A failed remote insert/upload is not data loss: the document remains in
    // SQLite + app-private storage and will be synchronised when connectivity returns.
    return row as FleetDocument;
  }
}

export async function uploadPendingFleetDocument(
  client: SupabaseClient,
  document: FleetDocument,
  file: FleetDocumentFile,
): Promise<void> {
  if (document.upload_status !== "pending") throw new Error("Só é possível carregar documentos pendentes.");
  const contentType = validateFile(file);
  const fileName = safeFileName(file.name);
  if (fileName !== document.file_name || contentType !== document.content_type || file.size !== document.file_size_bytes) {
    throw new Error("O ficheiro seleccionado não corresponde aos metadados pendentes.");
  }
  const response = await fetch(file.uri);
  if (!response.ok) throw new Error("Não foi possível ler o ficheiro seleccionado neste dispositivo.");
  const blob = await response.blob();
  if (blob.size !== document.file_size_bytes || (blob.type && blob.type !== document.content_type)) {
    throw new Error("O ficheiro mudou ou não corresponde ao tamanho e formato registados.");
  }
  const { error: uploadError } = await client.storage.from(FLEET_DOCUMENT_BUCKET).upload(
    document.storage_path, blob, { contentType: document.content_type, upsert: true },
  );
  if (uploadError) throw uploadError;
  const { data: updated, error: updateError } = await client.from("fleet_documents")
    .update({ upload_status: "available" })
    .eq("id", document.id)
    .eq("organization_id", document.organization_id)
    .eq("upload_status", "pending")
    .select("id")
    .maybeSingle();
  if (updateError) throw updateError;
  if (!updated) throw new Error("O ficheiro foi carregado, mas o registo não pôde ser confirmado. Actualize a lista.");
}


export async function synchronizeQueuedFleetDocumentUploads(
  client: SupabaseClient | null, organizationId: string, actorId: string, limit = 10, force = false,
  targetDocumentId?: string,
): Promise<{ scanned: number; uploaded: number; failed: number; uploadedIds: string[]; failedIds: string[] }> {
  if (!client) throw new Error("A ligação ao servidor não está disponível.");
  const jobs = targetDocumentId
    ? [await getFleetDocumentUploadJob(targetDocumentId, organizationId, actorId)].filter((job): job is NonNullable<typeof job> => job !== null)
    : force
      ? await listAllFleetDocumentUploadJobs(organizationId, actorId, limit)
      : await listFleetDocumentUploadJobs(organizationId, actorId, limit);
  const result = { scanned: jobs.length, uploaded: 0, failed: 0, uploadedIds: [] as string[], failedIds: [] as string[] };
  for (const job of jobs) {
    try {
      let { data: document, error } = await client.from("fleet_documents").select("*")
        .eq("id", job.documentId).eq("organization_id", organizationId)
        .eq("uploaded_by", actorId).maybeSingle();
      if (error) throw error;
      if (!document) {
        if (!job.metadata) throw new Error("Os metadados locais não estão disponíveis para recuperar este documento.");
        const inserted = await client.from("fleet_documents").insert(job.metadata).select("*").single();
        if (inserted.error) {
          // A previous interrupted attempt may already have inserted this UUID.
          const recovered = await client.from("fleet_documents").select("*")
            .eq("id", job.documentId).eq("organization_id", organizationId)
            .eq("uploaded_by", actorId).maybeSingle();
          if (recovered.error || !recovered.data) throw inserted.error;
          document = recovered.data;
        } else document = inserted.data;
      }
      const typedDocument = document as FleetDocument;
      if (typedDocument.upload_status === "available") {
        await completeFleetDocumentUpload(job.documentId, organizationId, actorId);
        result.uploaded += 1;
        result.uploadedIds.push(job.documentId);
        continue;
      }
      await uploadPendingFleetDocument(client, typedDocument, {
        uri: job.localUri, name: job.fileName, mimeType: job.contentType, size: job.fileSizeBytes,
      });
      await completeFleetDocumentUpload(job.documentId, organizationId, actorId);
      result.uploaded += 1;
      result.uploadedIds.push(job.documentId);
    } catch (error) {
      await markFleetDocumentUploadAttempt(job.documentId, organizationId, actorId,
        error instanceof Error ? error.message : "Falha desconhecida no envio.");
      result.failed += 1;
      result.failedIds.push(job.documentId);
    }
  }
  return result;
}

export async function createFleetDocumentSignedUrl(
  client: SupabaseClient,
  document: FleetDocument,
  expiresInSeconds = 120,
): Promise<string> {
  if (document.upload_status !== "available") throw new Error("Este documento ainda não está disponível.");
  if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 30 || expiresInSeconds > 600) {
    throw new Error("A duração do link deve estar entre 30 e 600 segundos.");
  }
  const { data, error } = await client.storage.from(FLEET_DOCUMENT_BUCKET)
    .createSignedUrl(document.storage_path, expiresInSeconds);
  if (error) throw error;
  if (!data?.signedUrl) throw new Error("Não foi possível gerar o link seguro do documento.");
  return data.signedUrl;
}

export function classifyFleetDocumentExpiry(
  expiresOn: string | null,
  today: string,
): "no_date" | "expired" | "due_7_days" | "due_30_days" | "due_60_days" | "valid" {
  if (!expiresOn) return "no_date";
  const expiry = Date.parse(`${expiresOn}T00:00:00Z`);
  const current = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(expiry) || !Number.isFinite(current)) return "no_date";
  const days = Math.floor((expiry - current) / 86400000);
  if (days < 0) return "expired";
  if (days <= 7) return "due_7_days";
  if (days <= 30) return "due_30_days";
  if (days <= 60) return "due_60_days";
  return "valid";
}
