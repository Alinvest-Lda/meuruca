import { fleetDocumentRetryDelayMinutes, isFleetDocumentRetryDue } from "./fleet-document-queue";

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
    expect(isFleetDocumentRetryDue(job, updated + 3 * 60_000)).toBe(false);
    expect(isFleetDocumentRetryDue(job, updated + 4 * 60_000)).toBe(true);
  });

  it("stops automatic retries after eight attempts", () => {
    expect(isFleetDocumentRetryDue({ attempts: 8, updatedAt }, updated + 24 * 60 * 60_000)).toBe(false);
  });

  it("rejects invalid retry metadata", () => {
    expect(() => fleetDocumentRetryDelayMinutes(0)).toThrow();
    expect(isFleetDocumentRetryDue({ attempts: 1, updatedAt: "invalid" }, updated)).toBe(false);
  });
});
