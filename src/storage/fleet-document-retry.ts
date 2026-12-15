export interface FleetDocumentRetryMetadata {
  attempts: number;
  updatedAt: string;
}

export function fleetDocumentRetryDelayMinutes(attempt: number): number {
  if (!Number.isSafeInteger(attempt) || attempt < 1) throw new Error("A tentativa deve ser um inteiro positivo.");
  return Math.min(2 ** (attempt - 1), 60);
}

export function isFleetDocumentRetryDue(
  job: FleetDocumentRetryMetadata, now = Date.now(),
): boolean {
  if (!Number.isSafeInteger(job.attempts) || job.attempts < 0 || job.attempts >= 8) return false;
  if (job.attempts === 0) return true;
  const updated = Date.parse(job.updatedAt);
  if (!Number.isFinite(updated)) return false;
  return now >= updated + fleetDocumentRetryDelayMinutes(job.attempts) * 60_000;
}
