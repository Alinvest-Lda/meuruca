import { fleetDocumentRetryDelayMinutes, isFleetDocumentRetryDue, matchesFleetDocumentRecovery } from "./fleet-document-retry";

describe("fleet document upload retry policy", () => {
  const updatedAt = "2026-12-15T10:00:00.000Z";
  const updated = Date.parse(updatedAt);

  it("uses bounded exponential backoff", () => {
    expect(fleetDocumentRetryDelayMinutes(1)).toBe(1);
    expect(fleetDocumentRetryDelayMinutes(2)).toBe(2);
    expect(fleetDocumentRetryDelayMinutes(3)).toBe(4);
    expect(fleetDocumentRetryDelayMinutes(7)).toBe(60);
    expect(fleetDocumentRetryDelayMinutes(8)).toBe(60);
  });

  it("makes a new upload immediately eligible", () => {
    expect(isFleetDocumentRetryDue({ attempts: 0, updatedAt: "invalid" }, updated)).toBe(true);
  });

  it("waits for the retry window", () => {
    const job = { attempts: 2, updatedAt };
    expect(isFleetDocumentRetryDue(job, updated + 1 * 60_000)).toBe(false);
    expect(isFleetDocumentRetryDue(job, updated + 2 * 60_000)).toBe(true);
  });

  it("stops automatic retries after eight attempts", () => {
    expect(isFleetDocumentRetryDue({ attempts: 8, updatedAt }, updated + 24 * 60 * 60_000)).toBe(false);
  });

  it("rejects invalid retry metadata", () => {
    expect(() => fleetDocumentRetryDelayMinutes(0)).toThrow();
    expect(isFleetDocumentRetryDue({ attempts: 1, updatedAt: "invalid" }, updated)).toBe(false);
  });
});


describe("fleet document local-file recovery", () => {
  const original = {
    expectedName: "livrete.pdf", expectedContentType: "application/pdf", expectedSizeBytes: 2048,
    selectedName: "livrete.pdf", selectedContentType: "application/pdf", selectedSizeBytes: 2048,
  };

  it("accepts a replacement matching the original metadata", () => {
    expect(matchesFleetDocumentRecovery(original)).toBe(true);
  });

  it("rejects a different name, format or byte length", () => {
    expect(matchesFleetDocumentRecovery({ ...original, selectedName: "outro.pdf" })).toBe(false);
    expect(matchesFleetDocumentRecovery({ ...original, selectedContentType: "image/png" })).toBe(false);
    expect(matchesFleetDocumentRecovery({ ...original, selectedSizeBytes: 2047 })).toBe(false);
  });

  it("rejects invalid original file metadata", () => {
    expect(matchesFleetDocumentRecovery({ ...original, expectedSizeBytes: 0 })).toBe(false);
    expect(matchesFleetDocumentRecovery({ ...original, expectedName: "" })).toBe(false);
  });

  it("normalizes picker filenames using the same safe-name convention", () => {
    expect(matchesFleetDocumentRecovery({
      ...original, expectedName: "livrete_comprovativo.pdf", selectedName: "Livrete comprovativo.pdf",
    })).toBe(true);
    expect(matchesFleetDocumentRecovery({
      ...original, expectedName: "carta_de_conduc_o.pdf", selectedName: "carta de condução.pdf",
    })).toBe(true);
  });
});
