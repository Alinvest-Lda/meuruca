export function normalizePhoneForAuth(value: string): string | null {
  const trimmed = value.trim();
  const digits = trimmed.replace(/[^0-9]/g, "");

  if (trimmed.startsWith("+") && digits.length >= 8 && digits.length <= 15 && digits[0] !== "0") {
    return `+${digits}`;
  }
  if (/^258\d{9}$/.test(digits)) return `+${digits}`;
  if (/^\d{9}$/.test(digits)) return `+258${digits}`;
  return null;
}
