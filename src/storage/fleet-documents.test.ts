import { classifyFleetDocumentExpiry } from "./fleet-documents";

describe("classifyFleetDocumentExpiry", () => {
  const today = "2026-12-13";

  it("does not treat missing expiry as valid", () => {
    expect(classifyFleetDocumentExpiry(null, today)).toBe("no_date");
  });

  it("classifies overdue documents", () => {
    expect(classifyFleetDocumentExpiry("2026-12-12", today)).toBe("expired");
  });

  it("classifies the expiry day and the next seven days as urgent", () => {
    expect(classifyFleetDocumentExpiry(today, today)).toBe("due_7_days");
    expect(classifyFleetDocumentExpiry("2026-12-20", today)).toBe("due_7_days");
  });

  it("uses the 30 and 60 day warning windows", () => {
    expect(classifyFleetDocumentExpiry("2026-12-21", today)).toBe("due_30_days");
    expect(classifyFleetDocumentExpiry("2027-01-12", today)).toBe("due_30_days");
    expect(classifyFleetDocumentExpiry("2027-01-13", today)).toBe("due_60_days");
    expect(classifyFleetDocumentExpiry("2027-02-11", today)).toBe("due_60_days");
  });

  it("classifies dates beyond 60 days as valid", () => {
    expect(classifyFleetDocumentExpiry("2027-02-12", today)).toBe("valid");
  });

  it("fails closed for invalid date inputs", () => {
    expect(classifyFleetDocumentExpiry("not-a-date", today)).toBe("no_date");
    expect(classifyFleetDocumentExpiry("2027-01-01", "bad-date")).toBe("no_date");
  });
});
