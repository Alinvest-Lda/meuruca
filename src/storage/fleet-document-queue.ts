import * as SQLite from "expo-sqlite";
import * as FileSystem from "expo-file-system/legacy";

export interface FleetDocumentUploadJob {
  documentId: string;
  organizationId: string;
  actorId: string;
  localUri: string;
  fileName: string;
  contentType: string;
  fileSizeBytes: number;
  attempts: number;
  updatedAt: string;
  lastError: string | null;
}

type JobRow = {
  document_id: string; organization_id: string; actor_id: string; local_uri: string;
  file_name: string; content_type: string; file_size_bytes: number; attempts: number;
  updated_at: string; last_error: string | null;
};

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export function fleetDocumentRetryDelayMinutes(attempt: number): number {
  if (!Number.isSafeInteger(attempt) || attempt < 1) throw new Error("A tentativa deve ser um inteiro positivo.");
  return Math.min(2 ** (attempt - 1), 60);
}

export function isFleetDocumentRetryDue(
  job: Pick<FleetDocumentUploadJob, "attempts" | "updatedAt">, now = Date.now(),
): boolean {
  if (!Number.isSafeInteger(job.attempts) || job.attempts < 0 || job.attempts >= 8) return false;
  if (job.attempts === 0) return true;
  const updated = Date.parse(job.updatedAt);
  if (!Number.isFinite(updated)) return false;
  return now >= updated + fleetDocumentRetryDelayMinutes(job.attempts) * 60_000;
}

async function database(): Promise<SQLite.SQLiteDatabase> {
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
          attempts INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL,
          last_error TEXT
        );
        CREATE INDEX IF NOT EXISTS fleet_document_uploads_owner_idx
          ON fleet_document_uploads(organization_id, actor_id, updated_at);
      `);
      return db;
    }).catch((error) => { dbPromise = null; throw error; });
  }
  return dbPromise;
}

function mapRow(row: JobRow): FleetDocumentUploadJob {
  return {
    documentId: row.document_id, organizationId: row.organization_id, actorId: row.actor_id,
    localUri: row.local_uri, fileName: row.file_name, contentType: row.content_type,
    fileSizeBytes: row.file_size_bytes, attempts: row.attempts,
    updatedAt: row.updated_at, lastError: row.last_error,
  };
}

export async function persistFleetDocumentFile(input: {
  documentId: string; organizationId: string; actorId: string; sourceUri: string;
  fileName: string; contentType: string; fileSizeBytes: number;
}): Promise<FleetDocumentUploadJob> {
  if (!input.documentId.trim() || !input.organizationId.trim() || !input.actorId.trim()) {
    throw new Error("Documento, organização e utilizador são obrigatórios para a fila offline.");
  }
  if (!input.sourceUri.trim() || !Number.isSafeInteger(input.fileSizeBytes)
      || input.fileSizeBytes < 1 || input.fileSizeBytes > 15 * 1024 * 1024) {
    throw new Error("O ficheiro não é válido para armazenamento offline.");
  }
  const root = FileSystem.documentDirectory;
  if (!root) throw new Error("O armazenamento permanente não está disponível neste dispositivo.");
  const folder = root + "fleet-document-uploads/";
  await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
  const destination = folder + input.documentId + ".upload";
  const existing = await FileSystem.getInfoAsync(destination);
  if (existing.exists) await FileSystem.deleteAsync(destination, { idempotent: true });
  await FileSystem.copyAsync({ from: input.sourceUri, to: destination });
  const copied = await FileSystem.getInfoAsync(destination, { size: true });
  if (!copied.exists || copied.size !== input.fileSizeBytes) {
    await FileSystem.deleteAsync(destination, { idempotent: true });
    throw new Error("Não foi possível confirmar a cópia permanente do documento.");
  }
  const now = new Date().toISOString();
  const db = await database();
  await db.runAsync(
    `INSERT INTO fleet_document_uploads
      (document_id,organization_id,actor_id,local_uri,file_name,content_type,file_size_bytes,attempts,updated_at,last_error)
     VALUES (?,?,?,?,?,?,?,0,?,NULL)
     ON CONFLICT(document_id) DO UPDATE SET
       organization_id=excluded.organization_id, actor_id=excluded.actor_id,
       local_uri=excluded.local_uri, file_name=excluded.file_name,
       content_type=excluded.content_type, file_size_bytes=excluded.file_size_bytes,
       updated_at=excluded.updated_at,last_error=NULL`,
    input.documentId,input.organizationId,input.actorId,destination,input.fileName,
    input.contentType,input.fileSizeBytes,now,
  );
  return {
    documentId: input.documentId, organizationId: input.organizationId, actorId: input.actorId,
    localUri: destination, fileName: input.fileName, contentType: input.contentType,
    fileSizeBytes: input.fileSizeBytes, attempts: 0, updatedAt: now, lastError: null,
  };
}

export async function listFleetDocumentUploadJobs(
  organizationId: string, actorId: string, limit = 25,
): Promise<FleetDocumentUploadJob[]> {
  if (!organizationId.trim() || !actorId.trim()) throw new Error("Organização e utilizador são obrigatórios.");
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("O limite deve ser um inteiro positivo.");
  const db = await database();
  const rows = await db.getAllAsync<JobRow>(
    "SELECT * FROM fleet_document_uploads WHERE organization_id=? AND actor_id=? ORDER BY updated_at LIMIT ?",
    organizationId, actorId, Math.min(limit, 100),
  );
  return rows.map(mapRow).filter((job) => isFleetDocumentRetryDue(job));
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
