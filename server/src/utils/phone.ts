/**
 * A phone number as WhatsApp wants it: country code and number, digits only.
 * A 10-digit number is taken to be Indian. Same rules as the app's wa.me links.
 */
export function whatsappDigits(input: string): string | null {
  const trimmed = input.trim();
  let digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('+')) {
    // already has a country code
  } else if (digits.startsWith('00')) {
    digits = digits.slice(2);
  } else {
    if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
    if (digits.length === 10) digits = `91${digits}`;
  }
  return /^\d{11,15}$/.test(digits) ? digits : null;
}
