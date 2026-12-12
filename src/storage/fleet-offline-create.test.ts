import { isTransientNetworkError } from "./fleet-offline-create";

describe("isTransientNetworkError", () => {
  it.each([
    new TypeError("Network request failed"),
    new Error("Failed to fetch"),
    Object.assign(new Error("Load failed"), { name: "NetworkError" }),
  ])("recognizes transient network failures", (error) => {
    expect(isTransientNetworkError(error)).toBe(true);
  });

  it.each([
    new Error("new row violates row-level security policy"),
    new Error("Invalid vehicle registration"),
    Object.assign(new Error("Request aborted"), { name: "AbortError" }),
    { code: "42501", message: "permission denied" },
  ])("does not queue authorization, validation, or aborted requests", (error) => {
    expect(isTransientNetworkError(error)).toBe(false);
  });
});
