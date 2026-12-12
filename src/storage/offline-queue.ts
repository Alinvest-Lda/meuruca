import * as SQLite from "expo-sqlite";

export type OfflineOperationStatus = "pending" | "processing" | "synced" | "failed";

export interface OfflineOperation<T = unknown> {
  id: number;
  idempotencyKey: string;
  organizationId: string;
  operation: string;
  payload: T;
  status: OfflineOperationStatus;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  lastError: string | null;
}

type OfflineOperationRow = {
  id: number; idempotency_key: string; organization_id: string; operation: string;
  payload_json: string; status: OfflineOperationStatus; attempts: number;
  created_at: string; updated_at: string; last_error: string | null;
};

let databasePromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function database(): Promise<SQLite.SQLiteDatabase> {
  if (!databasePromise) {
    databasePromise = SQLite.openDatabaseAsync("meuruca-offline.db").then(async (db) => {
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS offline_operations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          idempotency_key TEXT NOT NULL UNIQUE,
          organization_id TEXT NOT NULL,
          operation TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('pending','processing','synced','failed')),
          attempts INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          last_error TEXT
        );
        CREATE INDEX IF NOT EXISTS offline_operations_queue_idx
          ON offline_operations(status, created_at);
        CREATE INDEX IF NOT EXISTS offline_operations_org_idx
          ON offline_operations(organization_id, status, created_at);
      `);
      return db;
    }).catch((error) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}

function requireOrganizationId(organizationId: string, action: string): void {
  if (typeof organizationId !== "string" || !organizationId.trim()) {
    throw new Error(`A organização é obrigatória para ${action}.`);
  }
}

export async function enqueueOfflineOperation<T>(
  input: { idempotencyKey: string; organizationId: string; operation: string; payload: T },
): Promise<OfflineOperation<T>> {
  if (!input.idempotencyKey.trim() || !input.organizationId.trim() || !input.operation.trim()) {
    throw new Error("A operação offline precisa de organização, tipo e chave idempotente.");
  }
  const payloadJson = JSON.stringify(input.payload);
  if (payloadJson === undefined) throw new Error("O conteúdo da operação offline não é serializável.");
  const now = new Date().toISOString();
  const db = await database();
  await db.runAsync(
    `INSERT INTO offline_operations
      (idempotency_key, organization_id, operation, payload_json, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'pending', ?, ?)
     ON CONFLICT(idempotency_key) DO NOTHING`,
    input.idempotencyKey, input.organizationId, input.operation, payloadJson, now, now,
  );
  const row = await db.getFirstAsync<OfflineOperationRow>(
    "SELECT * FROM offline_operations WHERE idempotency_key = ?", input.idempotencyKey,
  );
  if (!row) throw new Error("Não foi possível guardar a operação offline.");
  if (row.organization_id !== input.organizationId || row.operation !== input.operation
      || row.payload_json !== payloadJson) {
    throw new Error("A chave idempotente já está associada a outra operação.");
  }
  return mapRow<T>(row);
}

export async function getPendingOfflineOperations<T = unknown>(
  organizationId: string,
  limit = 50,
): Promise<OfflineOperation<T>[]> {
  requireOrganizationId(organizationId, "consultar a fila");
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new Error("O limite da fila deve ser um número inteiro positivo.");
  }
  const db = await database();
  const rows = await db.getAllAsync<OfflineOperationRow>(
    "SELECT * FROM offline_operations WHERE organization_id = ? AND status IN ('pending','failed') ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at, updated_at LIMIT ?",
    organizationId, Math.min(limit, 200),
  );
  return rows.map((row) => mapRow<T>(row));
}

/** Atomically claims an operation for one synchronizer; false means it is not eligible. */
export async function markOfflineOperationProcessing(id: number, organizationId: string): Promise<boolean> {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error("O identificador da operação deve ser um inteiro positivo.");
  }
  requireOrganizationId(organizationId, "iniciar a sincronização");
  const db = await database();
  const result = await db.runAsync(
    "UPDATE offline_operations SET status = 'processing', attempts = attempts + 1, updated_at = ?, last_error = NULL WHERE id = ? AND organization_id = ? AND status IN ('pending','failed')",
    new Date().toISOString(), id, organizationId,
  );
  return result.changes === 1;
}

export async function markOfflineOperationSynced(id: number, organizationId: string): Promise<boolean> {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error("O identificador da operação deve ser um inteiro positivo.");
  }
  requireOrganizationId(organizationId, "confirmar a sincronização");
  const db = await database();
  const result = await db.runAsync(
    "UPDATE offline_operations SET status = 'synced', updated_at = ?, last_error = NULL WHERE id = ? AND organization_id = ? AND status = 'processing'",
    new Date().toISOString(), id, organizationId,
  );
  return result.changes === 1;
}

export async function markOfflineOperationFailed(id: number, organizationId: string, reason: string): Promise<boolean> {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error("O identificador da operação deve ser um inteiro positivo.");
  }
  requireOrganizationId(organizationId, "registar a falha");
  if (typeof reason !== "string" || !reason.trim()) {
    throw new Error("É necessário indicar o motivo da falha de sincronização.");
  }
  const db = await database();
  const result = await db.runAsync(
    "UPDATE offline_operations SET status = 'failed', updated_at = ?, last_error = ? WHERE id = ? AND organization_id = ? AND status = 'processing'",
    new Date().toISOString(), reason.trim().slice(0, 500), id, organizationId,
  );
  return result.changes === 1;
}

export async function resetStaleProcessingOperations(organizationId: string, olderThanMinutes = 10): Promise<number> {
  requireOrganizationId(organizationId, "recuperar operações offline");
  if (!Number.isFinite(olderThanMinutes) || olderThanMinutes <= 0) {
    throw new Error("O intervalo de recuperação deve ser um número positivo.");
  }
  const db = await database();
  const cutoff = new Date(Date.now() - olderThanMinutes * 60_000).toISOString();
  const result = await db.runAsync(
    "UPDATE offline_operations SET status = 'pending', updated_at = ? WHERE organization_id = ? AND status = 'processing' AND updated_at < ?",
    new Date().toISOString(), organizationId, cutoff,
  );
  return result.changes;
}

export async function getOfflineQueueCounts(organizationId: string): Promise<Record<OfflineOperationStatus, number>> {
  requireOrganizationId(organizationId, "consultar a fila");
  const db = await database();
  const rows = await db.getAllAsync<{ status: OfflineOperationStatus; total: number }>(
    "SELECT status, COUNT(*) as total FROM offline_operations WHERE organization_id = ? GROUP BY status",
    organizationId,
  );
  return rows.reduce((counts, row) => ({ ...counts, [row.status]: row.total }), {
    pending: 0, processing: 0, synced: 0, failed: 0,
  });
}

function mapRow<T>(row: OfflineOperationRow): OfflineOperation<T> {
  return {
    id: row.id,
    idempotencyKey: row.idempotency_key,
    organizationId: row.organization_id,
    operation: row.operation,
    payload: JSON.parse(row.payload_json) as T,
    status: row.status,
    attempts: row.attempts,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastError: row.last_error,
  };
}
