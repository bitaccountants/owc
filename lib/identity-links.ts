/** The 13 digits of a national identity card, or null when the stored value is not a usable card number. */
export function identityDigits(value?: string | null): string | null {
  const digits = (value ?? "").replace(/\D/g, "");
  // Placeholders such as 0000000000000 are typed where no card was recorded.
  if (digits.length !== 13 || /^(\d)\1{12}$/.test(digits)) return null;
  return digits;
}

/** 3520212345671 → 35202-1234567-1 */
export function formatIdentity(digits: string) {
  return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
}

/** Link to the page listing every application made under an identity card. */
export function identityHref(value?: string | null): string | null {
  const digits = identityDigits(value);
  return digits ? `/people/${digits}` : null;
}
