import { normalizePhoneForAuth } from "./phone";

describe("normalizePhoneForAuth", () => {
  it("adds Mozambique country code to a local mobile number", () => {
    expect(normalizePhoneForAuth("841234567")).toBe("+258841234567");
  });

  it("accepts formatted Mozambique mobile numbers", () => {
    expect(normalizePhoneForAuth("84 123 4567")).toBe("+258841234567");
    expect(normalizePhoneForAuth("+258 84 123 4567")).toBe("+258841234567");
    expect(normalizePhoneForAuth("258841234567")).toBe("+258841234567");
  });

  it("preserves valid international numbers in E.164 form", () => {
    expect(normalizePhoneForAuth("+351 912 345 678")).toBe("+351912345678");
  });

  it("rejects incomplete or ambiguous numbers", () => {
    expect(normalizePhoneForAuth("12345")).toBeNull();
    expect(normalizePhoneForAuth("25884123456")).toBeNull();
    expect(normalizePhoneForAuth("abcdefgh")).toBeNull();
  });
});
