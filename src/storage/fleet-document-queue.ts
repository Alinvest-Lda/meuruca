import type * as SQLite from "expo-sqlite";
import { isFleetDocumentRetryDue, matchesFleetDocumentRecovery } from "./fleet-document-retry";

export interface FleetDocumentUploadJob {
  documentId: string;
  organizationId: string;
  actorId: string;
  localUri: string;
  fileName: string;
  contentType: string;
  fileSizeBytes: number;
  metadata: Record<string, unknown> | null;
  attempts: number;
  updatedAt: string;
  lastError: string | null;
}

type JobRow = {
  document_id: string; organization_id: string; actor_id: string; local_uri: string;
  file_name: string; content_type: string; file_size_bytes: number; metadata_json: string | null;
  attempts: number; updated_at: string; last_error: string | null;
};

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function database(): Promise<SQLite.SQLiteDatabase> {
  const SQLite = await import("expo-sqlite");
  if (!dbPromise) {
    dbPromise = SQLite.openDatabaseAsync("meuruca-offline.db").then(async (db) => {
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS fleet_document_uploads (
          document_id TEXT PRIMARY KEY,
          organization_id TEXT NOT NULL,
          actor_id TEXT NOT NULL,
          local_uri TEXT NOT NULL,
          file_name TEXT NOT NULL,
          content_type TEXT NOT NULL,
          file_size_bytes INTEGER NOT NULL CHECK(file_size_bytes BETWEEN 1 AND 15728640),
          metadata_json TEXT,
          attempts INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL,
          last_error TEXT
        );
        CREATE INDEX IF NOT EXISTS fleet_document_uploads_owner_idx
          ON fleet_document_uploads(organization_id, actor_id, updated_at);
      `);
      const columns = await db.getAllAsync<{ name: string }>("PRAGMA table_info(fleet_document_uploads)");
      if (!columns.some((column) => column.name === "metadata_json")) {
        await db.execAsync("ALTER TABLE fleet_document_uploads ADD COLUMN metadata_json TEXT");
      }
      return db;
    }).catch((error) => { dbPromise = null; throw error; });
  }
  return dbPromise;
}

function mapRow(row: JobRow): FleetDocumentUploadJob {
  let metadata: Record<string, unknown> | null = null;
  if (row.metadata_json) {
    try {
      const parsed: unknown = JSON.parse(row.metadata_json);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) metadata = parsed as Record<string, unknown>;
    } catch { metadata = null; }
  }
  return {
    documentId: row.document_id, organizationId: row.organization_id, actorId: row.actor_id,
    localUri: row.local_uri, fileName: row.file_name, contentType: row.content_type,
    fileSizeBytes: row.file_size_bytes, metadata, attempts: row.attempts,
    updatedAt: row.updated_at, lastError: row.last_error,
  };
}

export async function persistFleetDocumentFile(input: {
  documentId: string; organizationId: string; actorId: string; sourceUri: string;
  fileName: string; contentType: string; fileSizeBytes: number; metadata: Record<string, unknown>;
}): Promise<FleetDocumentUploadJob> {
  if (!input.documentId.trim() || !input.organizationId.trim() || !input.actorId.trim()) {
    throw new Error("Documento, organização e utilizador são obrigatórios para a fila offline.");
  }
  if (!input.sourceUri.trim() || !Number.isSafeInteger(input.fileSizeBytes)
      || input.fileSizeBytes < 1 || input.fileSizeBytes > 15 * 1024 * 1024) {
    throw new Error("O ficheiro não é válido para armazenamento offline.");
  }
  if (input.metadata.id !== input.documentId || input.metadata.organization_id !== input.organizationId
      || input.metadata.uploaded_by !== input.actorId) {
    throw new Error("Os metadados locais não correspondem ao documento e utilizador.");
  }
  const FileSystem = await import("expo-file-system/legacy");
  const root = FileSystem.documentDirectory;
  if (!root) throw new Error("O armazenamento permanente não está disponível neste dispositivo.");
  const folder = root + "fleet-document-uploads/";
  await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
  const destination = folder + input.documentId + ".upload";
  const existing = await FileSystem.getInfoAsync(destination);
  if (existing.exists) await FileSystem.deleteAsync(destination, { idempotent: true });
  await FileSystem.copyAsync({ from: input.sourceUri, to: destination });
  const copied = await FileSystem.getInfoAsync(destination);
  if (!copied.exists || copied.size !== input.fileSizeBytes) {
    await FileSystem.deleteAsync(destination, { idempotent: true });
    throw new Error("Não foi possível confirmar a cópia permanente do documento.");
  }
  const now = new Date().toISOString();
  const db = await database();
  await db.runAsync(
    `INSERT INTO fleet_document_uploads
      (document_id,organization_id,actor_id,local_uri,file_name,content_type,file_size_bytes,metadata_json,attempts,updated_at,last_error)
     VALUES (?,?,?,?,?,?,?, ?,0,?,NULL)
     ON CONFLICT(document_id) DO UPDATE SET
       organization_id=excluded.organization_id, actor_id=excluded.actor_id,
       local_uri=excluded.local_uri, file_name=excluded.file_name,
       content_type=excluded.content_type, file_size_bytes=excluded.file_size_bytes,
       metadata_json=excluded.metadata_json, attempts=0,
       updated_at=excluded.updated_at,last_error=NULL`,
    input.documentId,input.organizationId,input.actorId,destination,input.fileName,
    input.contentType,input.fileSizeBytes,JSON.stringify(input.metadata),now,
  );
  return {
    documentId: input.documentId, organizationId: input.organizationId, actorId: input.actorId,
    localUri: destination, fileName: input.fileName, contentType: input.contentType,
    fileSizeBytes: input.fileSizeBytes, metadata: input.metadata, attempts: 0, updatedAt: now, lastError: null,
  };
}

export async function listAllFleetDocumentUploadJobs(
  organizationId: string, actorId: string, limit = 100,
): Promise<FleetDocumentUploadJob[]> {
  if (!organizationId.trim() || !actorId.trim()) throw new Error("Organização e utilizador são obrigatórios.");
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("O limite deve ser um inteiro positivo.");
  const db = await database();
  const rows = await db.getAllAsync<JobRow>(
    "SELECT * FROM fleet_document_uploads WHERE organization_id=? AND actor_id=? ORDER BY updated_at LIMIT ?",
    organizationId, actorId, Math.min(limit, 100),
  );
  return rows.map(mapRow);
}

export async function getFleetDocumentUploadJob(
  documentId: string, organizationId: string, actorId: string,
): Promise<FleetDocumentUploadJob | null> {
  if (!documentId.trim() || !organizationId.trim() || !actorId.trim()) {
    throw new Error("Documento, organização e utilizador são obrigatórios.");
  }
  const db = await database();
  const row = await db.getFirstAsync<JobRow>(
    "SELECT * FROM fleet_document_uploads WHERE document_id=? AND organization_id=? AND actor_id=?",
    documentId, organizationId, actorId,
  );
  return row ? mapRow(row) : null;
}

export async function listFleetDocumentUploadJobs(
  organizationId: string, actorId: string, limit = 25,
): Promise<FleetDocumentUploadJob[]> {
  return (await listAllFleetDocumentUploadJobs(organizationId, actorId, limit))
    .filter((job) => isFleetDocumentRetryDue(job));
}

export async function markFleetDocumentUploadAttempt(
  documentId: string, organizationId: string, actorId: string, error: string,
): Promise<void> {
  const db = await database();
  await db.runAsync(
    "UPDATE fleet_document_uploads SET attempts=attempts+1,updated_at=?,last_error=? WHERE document_id=? AND organization_id=? AND actor_id=?",
    new Date().toISOString(), error.slice(0,500), documentId, organizationId, actorId,
  );
}

export async function completeFleetDocumentUpload(
  documentId: string, organizationId: string, actorId: string,
): Promise<void> {
  const FileSystem = await import("expo-file-system/legacy");
  const db = await database();
  const row = await db.getFirstAsync<{ local_uri: string }>(
    "SELECT local_uri FROM fleet_document_uploads WHERE document_id=? AND organization_id=? AND actor_id=?",
    documentId, organizationId, actorId,
  );
  await db.runAsync(
    "DELETE FROM fleet_document_uploads WHERE document_id=? AND organization_id=? AND actor_id=?",
    documentId, organizationId, actorId,
  );
  if (row?.local_uri) await FileSystem.deleteAsync(row.local_uri, { idempotent: true });
}

/**
 * Check whether a queued binary still exists in app-private storage and
 * matches the size recorded before the first upload attempt.
 */
export async function inspectFleetDocumentUploadFile(
  documentId: string, organizationId: string, actorId: string,
): Promise<{ exists: boolean; sizeMatches: boolean }> {
  const job = await getFleetDocumentUploadJob(documentId, organizationId, actorId);
  if (!job) return { exists: false, sizeMatches: false };
  try {
    const FileSystem = await import("expo-file-system/legacy");
    const info = await FileSystem.getInfoAsync(job.localUri);
    return {
      exists: info.exists,
      sizeMatches: info.exists && info.size === job.fileSizeBytes,
    };
  } catch {
    return { exists: false, sizeMatches: false };
  }
}

/**
 * Restore a missing/corrupt local copy without changing its server metadata or
 * document UUID. The replacement must match the original filename, MIME type
 * and byte length; the normal upload path performs a second content check.
 */
export async function restoreFleetDocumentUploadFile(input: {
  documentId: string; organizationId: string; actorId: string; sourceUri: string;
  fileName: string; contentType: string; fileSizeBytes: number;
}): Promise<FleetDocumentUploadJob> {
  const job = await getFleetDocumentUploadJob(input.documentId, input.organizationId, input.actorId);
  if (!job || !job.metadata) throw new Error("A fila local deste documento não contém metadados suficientes para recuperação.");
  if (!matchesFleetDocumentRecovery({
    expectedName: job.fileName, expectedContentType: job.contentType, expectedSizeBytes: job.fileSizeBytes,
    selectedName: input.fileName, selectedContentType: input.contentType, selectedSizeBytes: input.fileSizeBytes,
  })) {
    throw new Error("O ficheiro seleccionado não corresponde ao original. Confirme o nome, formato e tamanho.");
  }
  return persistFleetDocumentFile({
    documentId: job.documentId, organizationId: job.organizationId, actorId: job.actorId,
    sourceUri: input.sourceUri, fileName: job.fileName, contentType: job.contentType,
    fileSizeBytes: job.fileSizeBytes, metadata: job.metadata,
  });
}

