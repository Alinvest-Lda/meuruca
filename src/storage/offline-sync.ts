import {
  getPendingOfflineOperations,
  markOfflineOperationFailed,
  markOfflineOperationRejected,
  markOfflineOperationProcessing,
  markOfflineOperationSynced,
  resetStaleProcessingOperations,
  type OfflineOperation,
} from "./offline-queue";

const MAX_ATTEMPTS = 8;
const MAX_BATCH_SIZE = 50;
const MAX_BACKOFF_MINUTES = 60;

export interface OfflineSyncTransport {
  send(input: {
    organizationId: string;
    operation: string;
    payload: unknown;
    idempotencyKey: string;
  }): Promise<void>;
}

export interface OfflineSyncResult {
  scanned: number;
  synced: number;
  failed: number;
  rejected: number;
  skipped: number;
  exhausted: number;
}

export class OfflineSyncPermanentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OfflineSyncPermanentError";
  }
}

export function retryDelayMinutes(attempt: number): number {
  if (!Number.isSafeInteger(attempt) || attempt < 1) {
    throw new Error("A tentativa de sincronização deve ser um inteiro positivo.");
  }
  return Math.min(2 ** (attempt - 1), MAX_BACKOFF_MINUTES);
}

export function isRetryDue(
  operation: Pick<OfflineOperation, "status" | "attempts" | "updatedAt">,
  now = Date.now(),
): boolean {
  if (operation.status === "pending") return true;
  if (operation.status !== "failed" || operation.attempts >= MAX_ATTEMPTS) return false;
  const updatedAt = Date.parse(operation.updatedAt);
  if (!Number.isFinite(updatedAt)) return false;
  return now >= updatedAt + retryDelayMinutes(Math.max(1, operation.attempts)) * 60_000;
}

/**
 * Processes a bounded batch for one organization. The transport must enforce
 * server-side authorization and idempotency; local queue state is not authority.
 */
export async function synchronizeOfflineQueue(
  organizationId: string,
  actorId: string,
  transport: OfflineSyncTransport,
  options: { limit?: number; now?: () => number } = {},
): Promise<OfflineSyncResult> {
  if (typeof organizationId !== "string" || !organizationId.trim()) {
    throw new Error("A organização é obrigatória para sincronizar a fila.");
  }
  if (typeof actorId !== "string" || !actorId.trim()) {
    throw new Error("A identidade do utilizador é obrigatória para sincronizar a fila.");
  }
  const limit = options.limit ?? 20;
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new Error("O limite de sincronização deve ser um inteiro positivo.");
  }
  const batchSize = Math.min(limit, MAX_BATCH_SIZE);
  const now = options.now ?? Date.now;

  await resetStaleProcessingOperations(organizationId, actorId);
  const candidates = await getPendingOfflineOperations(organizationId, actorId, Math.min(200, batchSize * 4));
  const result: OfflineSyncResult = {
    scanned: candidates.length, synced: 0, failed: 0, rejected: 0, skipped: 0, exhausted: 0,
  };

  for (const operation of candidates) {
    // Defense in depth: never trust a candidate whose stored owner differs.
    if (operation.actorId !== actorId || operation.organizationId !== organizationId) {
      result.skipped += 1;
      continue;
    }
    // Skipped work (backoff or a lost claim race) must not consume the send budget;
    // otherwise a prefix of delayed retries can starve eligible work later in the batch.
    if (result.synced + result.failed >= batchSize) break;
    if (!isRetryDue(operation, now())) {
      if (operation.status === "failed" && operation.attempts >= MAX_ATTEMPTS) result.exhausted += 1;
      else result.skipped += 1;
      continue;
    }
    const claimed = await markOfflineOperationProcessing(operation.id, organizationId, actorId);
    if (!claimed) {
      result.skipped += 1;
      continue;
    }
    try {
      await transport.send({
        organizationId,
        operation: operation.operation,
        payload: operation.payload,
        idempotencyKey: operation.idempotencyKey,
      });
      const confirmed = await markOfflineOperationSynced(operation.id, organizationId, actorId);
      if (confirmed) result.synced += 1;
      else result.skipped += 1;
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Falha desconhecida no envio.";
      if (error instanceof OfflineSyncPermanentError) {
        const recorded = await markOfflineOperationRejected(operation.id, organizationId, actorId, reason);
        if (recorded) result.rejected += 1;
        else result.skipped += 1;
      } else {
        const recorded = await markOfflineOperationFailed(operation.id, organizationId, actorId, reason);
        if (recorded) result.failed += 1;
        else result.skipped += 1;
      }
    }
  }
  return result;
}
