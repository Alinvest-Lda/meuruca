const MAX_ATTEMPTS = 8;
const MAX_DELAY_MINUTES = 60;

export function fleetDocumentRetryDelayMinutes(attempt: number): number {
  if (!Number.isSafeInteger(attempt) || attempt < 1) {
    throw new Error("A tentativa de carregamento deve ser um inteiro positivo.");
  }
  return Math.min(2 ** (attempt - 1), MAX_DELAY_MINUTES);
}

export function isFleetDocumentRetryDue(
  job: { attempts: number; updatedAt: string },
  now = Date.now(),
): boolean {
  if (!Number.isSafeInteger(job.attempts) || job.attempts < 0 || job.attempts >= MAX_ATTEMPTS) return false;
  if (job.attempts === 0) return true;
  const updatedAt = Date.parse(job.updatedAt);
  if (!Number.isFinite(updatedAt)) return false;
  return now >= updatedAt + fleetDocumentRetryDelayMinutes(job.attempts) * 60_000;
}

function normalizeRecoveryFileName(value: string): string {
  const base = value.split(/[\\/]/).pop()?.trim() || "documento";
  return base.normalize("NFKC").replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^[.]+/, "").toLowerCase();
}

export function matchesFleetDocumentRecovery(input: {
  expectedName: string; expectedContentType: string; expectedSizeBytes: number;
  selectedName: string; selectedContentType: string; selectedSizeBytes: number;
}): boolean {
  return Boolean(input.expectedName && input.expectedContentType)
    && Number.isSafeInteger(input.expectedSizeBytes) && input.expectedSizeBytes > 0
    && normalizeRecoveryFileName(input.selectedName) === normalizeRecoveryFileName(input.expectedName)
    && input.selectedContentType.toLowerCase() === input.expectedContentType.toLowerCase()
    && input.selectedSizeBytes === input.expectedSizeBytes;
}
