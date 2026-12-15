import type { SupabaseClient } from "@supabase/supabase-js";
import { completeFleetDocumentUpload, listFleetDocumentUploadJobs, markFleetDocumentUploadAttempt, persistFleetDocumentFile } from "./fleet-document-queue";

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
): Promise<FleetDocument[]> {
  if (!client) throw new Error("A ligação ao servidor não está disponível.");
  if (!organizationId.trim()) throw new Error("A organização é obrigatória.");
  if (filter.vehicleId && filter.driverId) throw new Error("Seleccione apenas uma entidade.");
  let query = client.from("fleet_documents").select("*")
    .eq("organization_id", organizationId)
    .order("uploaded_at", { ascending: false });
  if (filter.vehicleId) query = query.eq("vehicle_id", filter.vehicleId);
  if (filter.driverId) query = query.eq("driver_id", filter.driverId);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as FleetDocument[];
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
  const { data: auth, error: authError } = await client.auth.getUser();
  if (authError) throw authError;
  if (!auth.user) throw new Error("A sessão expirou. Inicie sessão novamente.");

  const id = createId();
  const storagePath = `${input.organizationId}/${input.entityType}/${input.entityId}/${id}/${fileName}`;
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
    file_size_bytes: input.file.size,
    notes: input.notes?.trim() || null,
    replaces_document_id: input.replacesDocumentId || null,
    uploaded_by: auth.user.id,
  };
  const { data, error } = await client.from("fleet_documents").insert(row).select("*").single();
  if (error) throw error;
  if (!data) throw new Error("Não foi possível registar os metadados do documento.");
  const document = data as FleetDocument;
  const durable = await persistFleetDocumentFile({
    documentId: document.id, organizationId: document.organization_id, actorId: auth.user.id,
    sourceUri: preparedFile.uri, fileName: document.file_name, contentType: document.content_type,
    fileSizeBytes: document.file_size_bytes,
  });
  try {
    await uploadPendingFleetDocument(client, document, {
      uri: durable.localUri, name: durable.fileName, mimeType: durable.contentType, size: durable.fileSizeBytes,
    });
    await completeFleetDocumentUpload(document.id, document.organization_id, auth.user.id);
  } catch (error) {
    await markFleetDocumentUploadAttempt(document.id, document.organization_id, auth.user.id,
      error instanceof Error ? error.message : "Falha no carregamento do documento.");
    throw error;
  }
  return { ...document, upload_status: "available" };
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
  client: SupabaseClient | null, organizationId: string, actorId: string, limit = 10,
): Promise<{ scanned: number; uploaded: number; failed: number }> {
  if (!client) throw new Error("A ligação ao servidor não está disponível.");
  const jobs = await listFleetDocumentUploadJobs(organizationId, actorId, limit);
  const result = { scanned: jobs.length, uploaded: 0, failed: 0 };
  for (const job of jobs) {
    try {
      const { data, error } = await client.from("fleet_documents").select("*")
        .eq("id", job.documentId).eq("organization_id", organizationId)
        .eq("uploaded_by", actorId).eq("upload_status", "pending").maybeSingle();
      if (error) throw error;
      if (!data) {
        // The server may already have confirmed the upload before the app closed.
        const { data: completed, error: lookupError } = await client.from("fleet_documents")
          .select("id").eq("id", job.documentId).eq("organization_id", organizationId)
          .eq("uploaded_by", actorId).eq("upload_status", "available").maybeSingle();
        if (lookupError) throw lookupError;
        if (completed) {
          await completeFleetDocumentUpload(job.documentId, organizationId, actorId);
          result.uploaded += 1;
          continue;
        }
        throw new Error("O registo pendente não está disponível para este utilizador.");
      }
      const document = data as FleetDocument;
      await uploadPendingFleetDocument(client, document, {
        uri: job.localUri, name: job.fileName, mimeType: job.contentType, size: job.fileSizeBytes,
      });
      await completeFleetDocumentUpload(job.documentId, organizationId, actorId);
      result.uploaded += 1;
    } catch (error) {
      await markFleetDocumentUploadAttempt(job.documentId, organizationId, actorId,
        error instanceof Error ? error.message : "Falha desconhecida no envio.");
      result.failed += 1;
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
