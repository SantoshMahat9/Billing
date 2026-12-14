// Bill arithmetic. All amounts are whole paise and quantities whole thousandths.
// BigInt keeps large multiplications exact. Rounding is half-up to the nearest paisa.
// Copy of server/src/services/billing.ts, so totals show instantly. Keep them the same;
// the server recalculates everything and refuses the sale if its total differs.

export const WHOLE_UNITS = ['piece', 'packet', 'box', 'dozen', 'bundle'];

export function lineTotalPaise(quantityMilli: number, unitPricePaise: number): number {
  return Number((BigInt(quantityMilli) * BigInt(unitPricePaise) + 500n) / 1000n);
}

/** discountPercent has at most 2 decimal places, e.g. 12.5 */
export function discountAmountPaise(subtotalPaise: number, discountPercent: number): number {
  const basisPoints = BigInt(Math.round(discountPercent * 100));
  return Number((BigInt(subtotalPaise) * basisPoints + 5000n) / 10000n);
}

/** To the nearest rupee, 50 paise up. An amount under 50 paise stays as it is, never ₹0. */
export function roundToRupee(paise: number): number {
  return Math.floor((paise + 50) / 100) * 100 || paise;
}

export function computeBill(
  lines: { quantityMilli: number; unitPricePaise: number }[],
  discountPercent: number,
  roundBills = false,
) {
  const lineTotals = lines.map((l) => lineTotalPaise(l.quantityMilli, l.unitPricePaise));
  const subtotalPaise = lineTotals.reduce((sum, n) => sum + n, 0);
  const discount = discountAmountPaise(subtotalPaise, discountPercent);
  const exact = subtotalPaise - discount;
  const grandTotalPaise = roundBills ? roundToRupee(exact) : exact;
  return {
    lineTotals,
    subtotalPaise,
    discountAmountPaise: discount,
    // Added (or, below zero, taken off) to reach a whole rupee.
    roundOffPaise: grandTotalPaise - exact,
    grandTotalPaise,
  };
}
