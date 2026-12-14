import type { TranslationKey } from '../i18n/translations';
import type { Language, Sale, SaleReturn, ShopSettings } from '../types';
import { formatRoundOff, formatRupees } from './money';

type T = (key: TranslationKey) => string;

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const formatBillDate = (iso: string, language: Language) =>
  new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    numberingSystem: 'latn',
  }).format(new Date(iso));

export const formatQuantity = (quantity: number) =>
  quantity.toLocaleString('en-IN', { maximumFractionDigits: 3 });

/** Space for print on the roll; thermal printers cannot print to the edge. */
const PRINTABLE_MM = { 58: 48, 80: 72 } as const;

/**
 * The customer receipt as a complete HTML page, sized for a thermal roll.
 * Only black is used, because thermal printers print nothing else.
 */
export function receiptHtml(sale: Sale, shop: ShopSettings, t: T, language: Language): string {
  const items = sale.items
    .map(
      (item) => `
      <div class="item">
        <div>${escape(item.name)}</div>
        <div class="line"><span>${formatQuantity(item.quantity)} ${escape(t(`unit_${item.unit}` as TranslationKey))} × ${formatRupees(item.unitPricePaise)}</span><span>${formatRupees(item.lineTotalPaise)}</span></div>
      </div>`,
    )
    .join('');

  const totals = [row(t('subtotal'), formatRupees(sale.subtotalPaise))];
  if (sale.discountAmountPaise > 0) {
    totals.push(row(`${t('discount')} (${sale.discountPercent}%)`, `− ${formatRupees(sale.discountAmountPaise)}`));
  }
  if (sale.roundOffPaise) totals.push(row(t('roundOff'), formatRoundOff(sale.roundOffPaise)));
  totals.push(row(t('payable'), formatRupees(sale.grandTotalPaise), 'big'));
  totals.push(row(t('paymentMethod'), t(sale.paymentMethod)));
  // A split bill lists each part paid; the Udhar part is the "due" line below.
  if (sale.paymentMethod === 'mixed') {
    for (const p of sale.payments) totals.push(row(`  ${t(p.method)}`, formatRupees(p.amountPaise)));
  }
  const upiRef = sale.payments.find((p) => p.method === 'upi')?.reference;
  if (upiRef) totals.push(row(t('upiRef'), upiRef));
  if (sale.cashReceivedPaise !== null) {
    totals.push(row(t('cashReceivedShort'), formatRupees(sale.cashReceivedPaise)));
    totals.push(row(t('change'), formatRupees(sale.changePaise ?? 0)));
  }
  if (sale.dueAmountPaise > 0) totals.push(row(t('dueOnBill'), formatRupees(sale.dueAmountPaise), 'bold'));

  return slipHtml(
    sale.billNumber,
    shop,
    language,
    `<table>
    ${row(t('billNumber'), sale.billNumber, 'bold')}
    ${row(t('date'), formatBillDate(sale.createdAt, language))}
  </table>
  <div>${escape(t('customer'))}: ${escape(sale.customerName ?? t('walkIn'))}</div>
  <hr>
  ${items}
  <hr>
  <table>${totals.join('')}</table>
  <hr>
  ${shop.invoiceFooter ? `<div class="c">${escape(shop.invoiceFooter)}</div>` : ''}
  <div class="c muted">${escape(t('billedBy'))}: ${escape(sale.createdByName)}</div>
  <div class="c" style="font-weight:700;margin-top:1mm">${escape(t('thankYou'))}</div>`,
  );
}

/** Given to the customer when goods come back: what was returned and how it was settled. */
export function returnSlipHtml(ret: SaleReturn, shop: ShopSettings, t: T, language: Language): string {
  const items = ret.items
    .map(
      (item) => `
      <div class="item">
        <div>${escape(item.name)}</div>
        <div class="line"><span>${formatQuantity(item.quantity)} ${escape(t(`unit_${item.unit}` as TranslationKey))}</span><span>${formatRupees(item.refundPaise)}</span></div>
      </div>`,
    )
    .join('');
  return slipHtml(
    ret.returnNumber,
    shop,
    language,
    `<div class="c" style="font-weight:700">${escape(t('returnSlip'))}</div>
  <table>
    ${row(t('returnNumber'), ret.returnNumber, 'bold')}
    ${row(t('billNumber'), ret.billNumber)}
    ${row(t('date'), formatBillDate(ret.createdAt, language))}
  </table>
  <div>${escape(t('customer'))}: ${escape(ret.customerName ?? t('walkIn'))}</div>
  <hr>
  ${items}
  <hr>
  <table>
    ${row(t(ret.refundMethod === 'udhar' ? 'takenOffUdhar' : 'refunded'), formatRupees(ret.refundPaise), 'big')}
    ${ret.refundMethod === 'udhar' ? '' : row(t('paymentMethod'), t(ret.refundMethod))}
  </table>
  <div>${escape(t('returnReason'))}: ${escape(ret.reason)}</div>
  <hr>
  <div class="c muted">${escape(t('by'))}: ${escape(ret.createdByName)}</div>`,
  );
}

const row = (label: string, value: string, cls = '') =>
  `<tr class="${cls}"><td>${escape(label)}</td><td class="r">${escape(value)}</td></tr>`;

/** The paper size, styles and shop heading shared by receipts and return slips. */
function slipHtml(title: string, shop: ShopSettings, language: Language, content: string): string {
  const width = PRINTABLE_MM[shop.receiptWidthMm] ?? 72;
  const narrow = shop.receiptWidthMm === 58;
  return `<!DOCTYPE html>
<html lang="${language}"><head><meta charset="utf-8"><title>${escape(title)}</title>
<style>
  @page { margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: #fff; color: #000; overflow-wrap: break-word; }
  body {
    width: ${width}mm; margin: 0 auto; padding: 2mm 0 6mm;
    font: ${narrow ? 11 : 12.5}px/1.35 system-ui, 'Segoe UI', 'Nirmala UI', 'Noto Sans Devanagari', sans-serif;
  }
  .c { text-align: center; }
  .shop { font-size: 1.35em; font-weight: 700; }
  .muted { font-size: 0.9em; }
  hr { border: 0; border-top: 1px dashed #000; margin: 1.5mm 0; }
  .item { margin: 0 0 1mm; break-inside: avoid; }
  .line { display: flex; justify-content: space-between; gap: 2mm; padding-left: 2mm; }
  .line span:last-child, .r { text-align: right; white-space: nowrap; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 0.3mm 0; vertical-align: top; }
  .big td { font-size: 1.3em; font-weight: 700; padding: 1mm 0; }
  .bold td { font-weight: 700; }
  .num { font-variant-numeric: tabular-nums; }
</style></head>
<body class="num">
  <div class="c shop">${escape(shop.shopName || '')}</div>
  ${shop.address ? `<div class="c muted">${escape(shop.address)}</div>` : ''}
  ${shop.phone ? `<div class="c muted">${escape(shop.phone)}</div>` : ''}
  <hr>
  ${content}
</body></html>`;
}

/**
 * Prints a page through a hidden frame, so the rest of the screen is not printed.
 * The paper size itself is set in the printer's own settings.
 */
export function printHtml(html: string): Promise<void> {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      frame.remove();
      resolve();
    };
    frame.onload = () => {
      const win = frame.contentWindow;
      if (!win) return finish();
      win.addEventListener('afterprint', () => setTimeout(finish, 100), { once: true });
      win.focus();
      win.print();
      // Some phones never report that printing ended.
      setTimeout(finish, 120_000);
    };
    frame.srcdoc = html;
    document.body.append(frame);
  });
}

/**
 * A test slip for setting up the receipt printer. It shows the printable width
 * with a ruler, so cut-off edges are easy to spot, plus Hindi text and the ₹ sign.
 */
export function testReceiptHtml(shop: ShopSettings, t: T, language: Language): string {
  const width = PRINTABLE_MM[shop.receiptWidthMm] ?? 72;
  const ticks = Array.from({ length: Math.floor(width / 5) + 1 }, (_, i) => i * 5)
    .map(
      (mm) =>
        `<span class="tick${mm % 10 ? '' : ' long'}" style="left:${mm}mm"></span>` +
        (mm % 10 || mm === 0 || mm >= width - 3 ? '' : `<span class="num" style="left:${mm}mm">${mm}</span>`),
    )
    .join('');
  return `<!DOCTYPE html>
<html lang="${language}"><head><meta charset="utf-8"><title>${escape(t('testPrint'))}</title>
<style>
  @page { margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: #fff; color: #000; }
  body {
    width: ${width}mm; margin: 0 auto; padding: 2mm 0 6mm;
    font: ${shop.receiptWidthMm === 58 ? 11 : 12.5}px/1.35 system-ui, 'Segoe UI', 'Nirmala UI', 'Noto Sans Devanagari', sans-serif;
  }
  .c { text-align: center; }
  .big { font-size: 1.35em; font-weight: 700; }
  .frame { border: 1px solid #000; padding: 1mm; margin: 1.5mm 0; }
  .ruler { position: relative; height: 7mm; border-bottom: 1px solid #000; margin: 1.5mm 0; }
  .tick { position: absolute; bottom: 0; width: 0; height: 1.5mm; border-left: 1px solid #000; }
  .tick.long { height: 3mm; }
  .num { position: absolute; top: 0; transform: translateX(-50%); font-size: 8px; }
  .line { display: flex; justify-content: space-between; }
  hr { border: 0; border-top: 1px dashed #000; margin: 1.5mm 0; }
</style></head>
<body>
  <div class="c big">${escape(shop.shopName || t('appName'))}</div>
  <div class="c">${escape(t('testPrint'))} · ${shop.receiptWidthMm} mm</div>
  <div class="c">${escape(formatBillDate(new Date().toISOString(), language))}</div>
  <div class="ruler">${ticks}</div>
  <div class="frame">${escape(t('testPrintEdges'))}</div>
  <div>English: Puja Wholesale 0123456789</div>
  <div>हिन्दी: पूजा सामग्री — अगरबत्ती, कपूर, दीया</div>
  <hr>
  <div class="line"><span>₹ 1,23,456.50</span><span>₹ 9.99</span></div>
  <div class="line big"><span>${escape(t('payable'))}</span><span>₹ 500.00</span></div>
  <hr>
  <div class="c">${escape(t('testPrintEnd'))}</div>
</body></html>`;
}
