import type { TranslationKey } from '../i18n/translations';
import type { Customer, Language, Sale, ShopSettings } from '../types';
import { formatDay } from './dates';
import { formatRupees } from './money';
import { paymentBreakdown } from './payments';
import { formatBillDate } from './receipt';

/**
 * The number in the form wa.me expects: country code and number, digits only.
 * A 10-digit number is taken to be Indian.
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

export function billMessage(
  sale: Sale,
  shop: ShopSettings,
  t: (key: TranslationKey) => string,
  language: Language,
): string {
  const lines = [
    shop.shopName,
    `${t('billNumber')}: ${sale.billNumber}`,
    `${t('date')}: ${formatBillDate(sale.createdAt, language)}`,
    `${t('items')}: ${sale.items.length}`,
    `${t('payable')}: ${formatRupees(sale.grandTotalPaise)} (${t(sale.paymentMethod)})`,
  ];
  if (sale.paymentMethod === 'mixed') lines.push(paymentBreakdown(sale, t));
  if (sale.dueAmountPaise > 0) lines.push(`${t('dueOnBill')}: ${formatRupees(sale.dueAmountPaise)}`);
  lines.push('', t('thankYou'));
  return lines.filter((line, i) => line || i > 0).join('\n');
}

/** A polite reminder of the Udhar still due, for a person to check and send. */
export function reminderMessage(
  customer: Pick<Customer, 'name' | 'balancePaise' | 'payByDate'>,
  shop: ShopSettings,
  t: (key: TranslationKey) => string,
  language: Language,
): string {
  // "Sharma Ji" is not greeted as "Sharma Ji ji".
  const name = /(^|\s)(ji|जी)$/i.test(customer.name.trim()) ? customer.name.trim() : `${customer.name.trim()} ${t('ji')}`;
  const lines = [
    `${t('namaste')} ${name},`,
    `${t('reminderBalance')}: ${formatRupees(customer.balancePaise)}`,
  ];
  if (customer.payByDate) lines.push(`${t('payBy')}: ${formatDay(customer.payByDate, language)}`);
  lines.push(t('reminderPlease'), '', t('thankYou'));
  if (shop.shopName) lines.push(shop.shopName);
  return lines.join('\n');
}

export const whatsappLink = (digits: string, text: string) =>
  `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
