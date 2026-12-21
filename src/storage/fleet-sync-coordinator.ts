import type { OfflineSyncResult } from "./offline-sync";

export interface FleetPendingSyncDependencies<TCounts> {
  synchronizeOperations: () => Promise<OfflineSyncResult>;
  getQueueCounts: () => Promise<TCounts>;
  hasUnresolvedQueue?: (counts: TCounts) => boolean;
  includeDocuments?: boolean;
  synchronizeDocuments?: () => Promise<void>;
}

export interface FleetPendingSyncResult<TCounts> {
  operationSync: OfflineSyncResult;
  queueCounts: TCounts;
  documentsSynced: boolean;
}

/**
 * Fleet documents may reference vehicles or drivers created in the offline
 * queue. Do not upload them while any operational command remains unresolved:
 * a delayed, failed, rejected or concurrently claimed parent command may not
 * yet exist on the server. The queue snapshot closes the gap left by a bounded
 * sync batch, retry backoff, or another active synchronizer.
 */
export async function synchronizeFleetPendingWork<TCounts>(
  dependencies: FleetPendingSyncDependencies<TCounts>,
): Promise<FleetPendingSyncResult<TCounts>> {
  const operationSync = await dependencies.synchronizeOperations();
  const queueCounts = await dependencies.getQueueCounts();
  const accounted = operationSync.synced + operationSync.failed + operationSync.rejected
    + operationSync.skipped + operationSync.exhausted;
  const hasUnresolvedBatchWork = operationSync.failed > 0
    || operationSync.rejected > 0
    || operationSync.skipped > 0
    || operationSync.exhausted > 0
    || accounted < operationSync.scanned;
  const hasUnresolvedQueueWork = dependencies.hasUnresolvedQueue?.(queueCounts) ?? false;

  let documentsSynced = false;
  if (dependencies.includeDocuments && dependencies.synchronizeDocuments
      && !hasUnresolvedBatchWork && !hasUnresolvedQueueWork) {
    await dependencies.synchronizeDocuments();
    documentsSynced = true;
  }

  return { operationSync, queueCounts, documentsSynced };
}
