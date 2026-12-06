export function normalizeBrazilianPhone(value: string) {
  const digits = value.replace(/\D/g, "");
  const withoutCountryCode =
    digits.startsWith("55") && [12, 13, 14].includes(digits.length) ? digits.slice(2) : digits;

  return withoutCountryCode.startsWith("0") &&
    (withoutCountryCode.length === 11 || withoutCountryCode.length === 12)
    ? withoutCountryCode.slice(1)
    : withoutCountryCode;
}

export function isValidBrazilianPhone(value: string) {
  return /^\d{10,11}$/.test(normalizeBrazilianPhone(value));
}
