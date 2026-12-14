// Money is handled as whole paise. Text is parsed digit by digit, never through
// floating-point maths, so "0.29" is exactly 29 paise.

export function parseRupees(text: string): number | null {
  const value = text.trim();
  if (!/^\d{1,8}(\.\d{0,2})?$/.test(value)) return null;
  const [rupees, paise = ''] = value.split('.');
  return Number(rupees) * 100 + Number(paise.padEnd(2, '0'));
}

export function paiseToInput(paise: number | null | undefined): string {
  if (paise == null) return '';
  const rupees = Math.floor(paise / 100);
  const rest = paise % 100;
  return rest === 0 ? String(rupees) : `${rupees}.${String(rest).padStart(2, '0')}`;
}

const formatter = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const formatRupees = (paise: number) => formatter.format(paise / 100);

/** Quantities allow up to 3 decimal places (for kg, litre). */
export function parseQuantity(text: string): number | null {
  const value = text.trim();
  if (!/^\d{1,7}(\.\d{1,3})?$/.test(value)) return null;
  return Number(value);
}

/** The rounding to a whole rupee, with its sign: "+ ₹0.39" or "− ₹0.40". */
export const formatRoundOff = (paise: number) => `${paise < 0 ? '−' : '+'} ${formatRupees(Math.abs(paise))}`;
