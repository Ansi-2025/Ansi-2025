export function normalizeBrazilianPhone(value: string) {
  const digits = value.replace(/\D/g, "");
  return digits.startsWith("55") && (digits.length === 12 || digits.length === 13)
    ? digits.slice(2)
    : digits;
}

export function isValidBrazilianPhone(value: string) {
  return /^\d{10,11}$/.test(normalizeBrazilianPhone(value));
}
