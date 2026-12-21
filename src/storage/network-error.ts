export function isTransientNetworkError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: unknown; message?: unknown; code?: unknown };
  const message = typeof candidate.message === "string" ? candidate.message.toLowerCase() : "";
  const name = typeof candidate.name === "string" ? candidate.name.toLowerCase() : "";
  const code = typeof candidate.code === "string" ? candidate.code.toLowerCase() : "";
  if (name === "aborterror" || code === "aborted") return false;
  return name === "networkerror"
    || /network request failed|failed to fetch|networkerror|load failed|fetch failed|connection is offline|network unavailable/.test(message);
}

