import PDFDocument from 'pdfkit';
import type { Sale } from '../models/Sale.js';
import type { Settings } from '../models/Settings.js';
import { PdfText, type TextStyle } from './pdfText.js';

export type InvoiceLanguage = 'en' | 'hi';

const LABELS = {
  en: {
    title: 'BILL',
    billNo: 'Bill No.',
    date: 'Date',
    customer: 'Customer',
    walkIn: 'Walk-in customer',
    item: 'Item',
    qty: 'Qty',
    rate: 'Rate',
    amount: 'Amount',
    subtotal: 'Subtotal',
    discount: 'Discount',
    roundOff: 'Round-off',
    payable: 'Payable',
    payment: 'Payment',
    cash: 'Cash',
    upi: 'UPI',
    credit: 'Udhar',
    mixed: 'Split',
    cashReceived: 'Cash received',
    change: 'Change returned',
    reference: 'Ref.',
    due: 'Udhar on this bill',
    billedBy: 'Billed by',
    thanks: 'Thank you!',
    page: 'Page',
    units: { piece: 'pc', packet: 'pkt', box: 'box', dozen: 'doz', bundle: 'bdl', kg: 'kg', gram: 'g', litre: 'L', ml: 'ml' },
  },
  hi: {
    title: 'बिल',
    billNo: 'बिल नं.',
    date: 'तारीख़',
    customer: 'ग्राहक',
    walkIn: 'आम ग्राहक',
    item: 'सामान',
    qty: 'मात्रा',
    rate: 'दर',
    amount: 'रकम',
    subtotal: 'कुल',
    discount: 'छूट',
    roundOff: 'राउंड-ऑफ़',
    payable: 'देय रकम',
    payment: 'भुगतान',
    cash: 'नकद',
    upi: 'UPI',
    credit: 'उधार',
    mixed: 'मिश्रित',
    cashReceived: 'मिला नकद',
    change: 'लौटाए',
    reference: 'रेफ़.',
    due: 'इस बिल का उधार',
    billedBy: 'बिल बनाया',
    thanks: 'धन्यवाद!',
    page: 'पेज',
    units: { piece: 'पीस', packet: 'पैकेट', box: 'डिब्बा', dozen: 'दर्जन', bundle: 'बंडल', kg: 'किलो', gram: 'ग्राम', litre: 'लीटर', ml: 'मि.ली.' },
  },
};

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const rupees = (paise: number) => money.format(paise / 100);

type SaleDoc = InstanceType<typeof Sale>;
type SettingsDoc = InstanceType<typeof Settings>;

/** Draws a saved bill as an A4 PDF. Only reads the bill; nothing is changed. */
export function renderInvoicePdf(
  sale: SaleDoc,
  settings: SettingsDoc,
  options: { language: InvoiceLanguage; timeZone: string },
): Promise<Buffer> {
  const L = LABELS[options.language];
  const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: sale.billNumber } });
  const text = new PdfText(doc);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const left = 40;
  const right = doc.page.width - 40;
  const width = right - left;
  const bottom = doc.page.height - 60;
  const small: TextStyle = { size: 9, color: '#444' };
  const body: TextStyle = { size: 10 };
  const bold: TextStyle = { size: 10, bold: true };
  const date = new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: options.timeZone,
  }).format(sale.createdAt);

  // ---- shop and bill details
  let y = 60;
  text.draw(settings.shopName || ' ', left, y, { size: 18, bold: true });
  text.draw(L.title, left, y, { size: 18, bold: true, color: '#7a1f2b' }, 'right', width);
  y += 18;
  for (const line of text.wrap(settings.address, width * 0.6, small)) {
    text.draw(line, left, y, small);
    y += 13;
  }
  if (settings.phone) {
    text.draw(settings.phone, left, y, small);
    y += 13;
  }
  let ry = 78;
  for (const [label, value] of [
    [L.billNo, sale.billNumber],
    [L.date, date],
  ]) {
    text.draw(`${label}: ${value}`, left, ry, body, 'right', width);
    ry += 14;
  }
  y = Math.max(y, ry) + 10;

  text.draw(`${L.customer}:`, left, y, small);
  y += 14;
  text.draw(sale.customerName ?? L.walkIn, left, y, bold);
  y += 18;

  // ---- items table
  const cols = { no: left, item: left + 24, qty: right - 230, rate: right - 150, amount: right - 80 };
  const itemWidth = cols.qty - cols.item - 10;
  const header = () => {
    doc.rect(left, y - 12, width, 18).fill('#f1f1f1');
    text.draw('#', cols.no + 4, y, bold);
    text.draw(L.item, cols.item, y, bold);
    text.draw(L.qty, cols.qty, y, bold, 'right', 70);
    text.draw(L.rate, cols.rate, y, bold, 'right', 70);
    text.draw(L.amount, cols.amount, y, bold, 'right', 80);
    y += 20;
  };
  header();

  sale.items.forEach((item, i) => {
    const nameLines = text.wrap(item.name, itemWidth, body);
    const rowHeight = nameLines.length * 13 + 12;
    if (y + rowHeight > bottom) {
      doc.addPage();
      y = 60;
      header();
    }
    const unit = L.units[item.unit as keyof typeof L.units] ?? item.unit;
    text.draw(String(i + 1), cols.no + 4, y, body);
    nameLines.forEach((line, n) => text.draw(line, cols.item, y + n * 13, body));
    text.draw(item.productCode, cols.item, y + nameLines.length * 13 - 2, { size: 7.5, color: '#666' });
    text.draw(`${item.quantityMilli / 1000} ${unit}`, cols.qty, y, body, 'right', 70);
    text.draw(rupees(item.unitPricePaise), cols.rate, y, body, 'right', 70);
    text.draw(rupees(item.lineTotalPaise), cols.amount, y, body, 'right', 80);
    y += rowHeight;
    doc.moveTo(left, y - 9).lineTo(right, y - 9).lineWidth(0.3).strokeColor('#ccc').stroke();
  });

  // ---- totals
  const totals: [string, string, TextStyle][] = [[L.subtotal, rupees(sale.subtotalPaise), body]];
  if (sale.discountAmountPaise > 0) {
    totals.push([`${L.discount} (${sale.discountPercent}%)`, `− ${rupees(sale.discountAmountPaise)}`, body]);
  }
  if (sale.roundOffPaise) {
    totals.push([L.roundOff, `${sale.roundOffPaise < 0 ? '−' : '+'} ${rupees(Math.abs(sale.roundOffPaise))}`, body]);
  }
  totals.push([L.payable, rupees(sale.grandTotalPaise), { size: 13, bold: true }]);
  totals.push([L.payment, L[sale.paymentMethod as 'cash' | 'upi' | 'credit' | 'mixed'], body]);
  // A split bill lists each part; the Udhar part is the "due" line below.
  if (sale.paymentMethod === 'mixed') {
    for (const p of sale.payments) totals.push([`  ${L[p.method as 'cash' | 'upi']}`, rupees(p.amountPaise), body]);
  }
  const upiRef = sale.payments.find((p) => p.method === 'upi')?.reference;
  if (upiRef) totals.push([L.reference, upiRef, body]);
  if (sale.cashReceivedPaise != null) {
    totals.push([L.cashReceived, rupees(sale.cashReceivedPaise), body]);
    totals.push([L.change, rupees(sale.changePaise ?? 0), body]);
  }
  if (sale.dueAmountPaise > 0) {
    totals.push([L.due, rupees(sale.dueAmountPaise), { size: 11, bold: true, color: '#b91c1c' }]);
  }
  if (y + totals.length * 18 + 60 > bottom) {
    doc.addPage();
    y = 60;
  }
  y += 6;
  for (const [label, value, style] of totals) {
    text.draw(label, right - 260, y, style);
    text.draw(value, right - 120, y, style, 'right', 120);
    y += style.size + 8;
  }

  // ---- footer
  y += 16;
  text.draw(`${L.billedBy}: ${sale.createdByName}`, left, y, small);
  y += 18;
  for (const line of text.wrap(settings.invoiceFooter, width, body)) {
    text.draw(line, left, y, body, 'center', width);
    y += 14;
  }
  text.draw(L.thanks, left, y + 4, bold, 'center', width);

  const range = doc.bufferedPageRange();
  if (range.count > 1) {
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      text.draw(`${L.page} ${i + 1} / ${range.count}`, left, doc.page.height - 30, small, 'right', width);
    }
  }
  doc.end();
  return finished;
}
