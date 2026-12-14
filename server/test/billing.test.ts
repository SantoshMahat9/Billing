import { describe, expect, it } from 'vitest';
import { computeBill, discountAmountPaise, lineTotalPaise } from '../src/services/billing.js';

describe('bill arithmetic', () => {
  it('matches the blueprint example: 10% of ₹10,000', () => {
    const bill = computeBill([{ quantityMilli: 1000, unitPricePaise: 1_000_000 }], 10);
    expect(bill).toMatchObject({
      subtotalPaise: 1_000_000,
      discountAmountPaise: 100_000,
      grandTotalPaise: 900_000,
    });
  });

  it('rounds half a paisa up', () => {
    expect(lineTotalPaise(250, 3333)).toBe(833); // 0.25 kg × ₹33.33 = 833.25 paise
    expect(lineTotalPaise(500, 1)).toBe(1); // 0.5 paise
    expect(discountAmountPaise(105, 10)).toBe(11); // 10.5 paise
    expect(discountAmountPaise(2550, 12.5)).toBe(319); // 318.75 paise
  });

  it('has no floating-point drift', () => {
    // 0.1 + 0.2 style errors would show up here
    const lines = Array.from({ length: 30 }, () => ({ quantityMilli: 3000, unitPricePaise: 10 }));
    expect(computeBill(lines, 0).subtotalPaise).toBe(900);
    expect(discountAmountPaise(1_000_000_000_000, 33.33)).toBe(333_300_000_000);
  });

  it('handles 0% and 100% discount', () => {
    expect(computeBill([{ quantityMilli: 2000, unitPricePaise: 2550 }], 0).grandTotalPaise).toBe(5100);
    expect(computeBill([{ quantityMilli: 2000, unitPricePaise: 2550 }], 100).grandTotalPaise).toBe(0);
  });
});
