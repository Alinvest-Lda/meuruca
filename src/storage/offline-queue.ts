import * as SQLite from "expo-sqlite";

export type OfflineOperationStatus = "pending" | "processing" | "synced" | "failed";

export interface OfflineOperation<T = unknown> {
  id: number;
  idempotencyKey: string;
  organizationId: string;
  actorId: string | null;
  operation: string;
  payload: T;
  status: OfflineOperationStatus;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  lastError: string | null;
}

type OfflineOperationRow = {
  id: number; idempotency_key: string; organization_id: string; actor_id: string | null; operation: string;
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
          actor_id TEXT,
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
      const columns = await db.getAllAsync<{ name: string }>("PRAGMA table_info(offline_operations)");
      if (!columns.some((column) => column.name === "actor_id")) {
        await db.execAsync("ALTER TABLE offline_operations ADD COLUMN actor_id TEXT");
      }
      // Legacy queued work has no trustworthy owner. Quarantine it; never
      // attribute it to whichever account happens to sign in next.
      await db.runAsync(
        "UPDATE offline_operations SET status = 'failed', last_error = 'Operação antiga sem identidade de origem; requer revisão manual.' WHERE actor_id IS NULL AND status IN ('pending','processing')",
      );
      await db.execAsync("CREATE INDEX IF NOT EXISTS offline_operations_actor_idx ON offline_operations(organization_id, actor_id, status, created_at)");
      return db;
    }).catch((error) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}

function requireActorId(actorId: string, action: string): void {
  if (typeof actorId !== "string" || !actorId.trim()) {
    throw new Error(`A identidade do utilizador é obrigatória para ${action}.`);
  }
}

function requireOrganizationId(organizationId: string, action: string): void {
  if (typeof organizationId !== "string" || !organizationId.trim()) {
    throw new Error(`A organização é obrigatória para ${action}.`);
  }
}

export async function enqueueOfflineOperation<T>(
  input: { idempotencyKey: string; organizationId: string; actorId: string; operation: string; payload: T },
): Promise<OfflineOperation<T>> {
  if (!input.idempotencyKey.trim() || !input.organizationId.trim() || !input.actorId.trim() || !input.operation.trim()) {
    throw new Error("A operação offline precisa de organização, utilizador, tipo e chave idempotente.");
  }
  const payloadJson = JSON.stringify(input.payload);
  if (payloadJson === undefined) throw new Error("O conteúdo da operação offline não é serializável.");
  const now = new Date().toISOString();
  const db = await database();
  await db.runAsync(
    `INSERT INTO offline_operations
      (idempotency_key, organization_id, actor_id, operation, payload_json, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
     ON CONFLICT(idempotency_key) DO NOTHING`,
    input.idempotencyKey, input.organizationId, input.actorId, input.operation, payloadJson, now, now,
  );
  const row = await db.getFirstAsync<OfflineOperationRow>(
    "SELECT * FROM offline_operations WHERE idempotency_key = ?", input.idempotencyKey,
  );
  if (!row) throw new Error("Não foi possível guardar a operação offline.");
  if (row.organization_id !== input.organizationId || row.actor_id !== input.actorId || row.operation !== input.operation
      || row.payload_json !== payloadJson) {
    throw new Error("A chave idempotente já está associada a outra operação.");
  }
  return mapRow<T>(row);
}

export async function getPendingOfflineOperations<T = unknown>(
  organizationId: string,
  actorId: string,
  limit = 50,
): Promise<OfflineOperation<T>[]> {
  requireOrganizationId(organizationId, "consultar a fila");
  requireActorId(actorId, "consultar a fila");
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new Error("O limite da fila deve ser um número inteiro positivo.");
  }
  const db = await database();
  const rows = await db.getAllAsync<OfflineOperationRow>(
    "SELECT * FROM offline_operations WHERE organization_id = ? AND actor_id = ? AND status IN ('pending','failed') ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at, updated_at LIMIT ?",
    organizationId, actorId, Math.min(limit, 200),
  );
  return rows.map((row) => mapRow<T>(row));
}

/** Atomically claims an operation for one synchronizer; false means it is not eligible. */
export async function markOfflineOperationProcessing(id: number, organizationId: string, actorId: string): Promise<boolean> {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error("O identificador da operação deve ser um inteiro positivo.");
  }
  requireOrganizationId(organizationId, "iniciar a sincronização");
  requireActorId(actorId, "iniciar a sincronização");
  const db = await database();
  const result = await db.runAsync(
    "UPDATE offline_operations SET status = 'processing', attempts = attempts + 1, updated_at = ?, last_error = NULL WHERE id = ? AND organization_id = ? AND actor_id = ? AND status IN ('pending','failed')",
    new Date().toISOString(), id, organizationId, actorId,
  );
  return result.changes === 1;
}

export async function markOfflineOperationSynced(id: number, organizationId: string, actorId: string): Promise<boolean> {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error("O identificador da operação deve ser um inteiro positivo.");
  }
  requireOrganizationId(organizationId, "confirmar a sincronização");
  requireActorId(actorId, "confirmar a sincronização");
  const db = await database();
  const result = await db.runAsync(
    "UPDATE offline_operations SET status = 'synced', updated_at = ?, last_error = NULL WHERE id = ? AND organization_id = ? AND actor_id = ? AND status = 'processing'",
    new Date().toISOString(), id, organizationId, actorId,
  );
  return result.changes === 1;
}

export async function markOfflineOperationRejected(id: number, organizationId: string, actorId: string, reason: string): Promise<boolean> {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("O identificador da operação deve ser um inteiro positivo.");
  requireOrganizationId(organizationId, "registar uma rejeição");
  requireActorId(actorId, "registar uma rejeição");
  if (typeof reason !== "string" || !reason.trim()) throw new Error("É necessário indicar o motivo da rejeição.");
  const db = await database();
  const result = await db.runAsync(
    "UPDATE offline_operations SET status = 'failed', attempts = 8, updated_at = ?, last_error = ? WHERE id = ? AND organization_id = ? AND actor_id = ? AND status = 'processing'",
    new Date().toISOString(), `REJEICAO_PERMANENTE: ${reason.trim()}`.slice(0, 500), id, organizationId, actorId,
  );
  return result.changes === 1;
}

export async function markOfflineOperationFailed(id: number, organizationId: string, actorId: string, reason: string): Promise<boolean> {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error("O identificador da operação deve ser um inteiro positivo.");
  }
  requireOrganizationId(organizationId, "registar a falha");
  requireActorId(actorId, "registar a falha");
  if (typeof reason !== "string" || !reason.trim()) {
    throw new Error("É necessário indicar o motivo da falha de sincronização.");
  }
  const db = await database();
  const result = await db.runAsync(
    "UPDATE offline_operations SET status = 'failed', updated_at = ?, last_error = ? WHERE id = ? AND organization_id = ? AND actor_id = ? AND status = 'processing'",
    new Date().toISOString(), reason.trim().slice(0, 500), id, organizationId, actorId,
  );
  return result.changes === 1;
}

export async function resetStaleProcessingOperations(organizationId: string, actorId: string, olderThanMinutes = 10): Promise<number> {
  requireOrganizationId(organizationId, "recuperar operações offline");
  requireActorId(actorId, "recuperar operações offline");
  if (!Number.isFinite(olderThanMinutes) || olderThanMinutes <= 0) {
    throw new Error("O intervalo de recuperação deve ser um número positivo.");
  }
  const db = await database();
  const cutoff = new Date(Date.now() - olderThanMinutes * 60_000).toISOString();
  const result = await db.runAsync(
    "UPDATE offline_operations SET status = 'pending', updated_at = ? WHERE organization_id = ? AND actor_id = ? AND status = 'processing' AND updated_at < ?",
    new Date().toISOString(), organizationId, actorId, cutoff,
  );
  return result.changes;
}

export async function getOfflineQueueCounts(organizationId: string, actorId: string): Promise<Record<OfflineOperationStatus, number> & { rejected: number; unassigned: number }> {
  requireOrganizationId(organizationId, "consultar a fila");
  requireActorId(actorId, "consultar a fila");
  const db = await database();
  const rows = await db.getAllAsync<{ status: OfflineOperationStatus; total: number }>(
    "SELECT status, COUNT(*) as total FROM offline_operations WHERE organization_id = ? AND actor_id = ? GROUP BY status",
    organizationId, actorId,
  );
  const counts = rows.reduce((result, row) => ({ ...result, [row.status]: row.total }), {
    pending: 0, processing: 0, synced: 0, failed: 0,
  });
  const rejected = await db.getFirstAsync<{ total: number }>(
    "SELECT COUNT(*) as total FROM offline_operations WHERE organization_id = ? AND actor_id = ? AND status = 'failed' AND last_error LIKE 'REJEICAO_PERMANENTE:%'",
    organizationId, actorId,
  );
  const rejectedCount = rejected?.total ?? 0;
  counts.failed = Math.max(0, counts.failed - rejectedCount);
  const legacy = await db.getFirstAsync<{ total: number }>(
    "SELECT COUNT(*) as total FROM offline_operations WHERE organization_id = ? AND actor_id IS NULL AND status = 'failed'",
    organizationId,
  );
  return { ...counts, rejected: rejectedCount, unassigned: legacy?.total ?? 0 };
}

function mapRow<T>(row: OfflineOperationRow): OfflineOperation<T> {
  return {
    id: row.id,
    idempotencyKey: row.idempotency_key,
    organizationId: row.organization_id,
    actorId: row.actor_id,
    operation: row.operation,
    payload: JSON.parse(row.payload_json) as T,
    status: row.status,
    attempts: row.attempts,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastError: row.last_error,
  };
}
