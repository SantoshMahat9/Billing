import type { TranslationKey } from '../i18n/translations';
import type { Sale } from '../types';
import { formatRupees } from './money';

/** How a bill was paid, part by part: "Cash ₹300.00 · UPI ₹200.00 · Udhar ₹300.00". */
export function paymentBreakdown(sale: Sale, t: (key: TranslationKey) => string): string {
  const parts = sale.payments.map((p) => `${t(p.method)} ${formatRupees(p.amountPaise)}`);
  if (sale.dueAmountPaise > 0) parts.push(`${t('credit')} ${formatRupees(sale.dueAmountPaise)}`);
  return parts.join(' · ');
}
