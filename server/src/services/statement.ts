import PDFDocument from 'pdfkit';
import type { Customer } from '../models/Customer.js';
import type { Settings } from '../models/Settings.js';
import type { LedgerEntry } from './customers.js';
import { rupees, type InvoiceLanguage } from './invoice.js';
import { PdfText, type TextStyle } from './pdfText.js';

const LABELS = {
  en: {
    title: 'ACCOUNT STATEMENT',
    customer: 'Customer',
    period: 'Period',
    fullAccount: 'Full account',
    between: (a: string, b: string) => `${a} to ${b}`,
    since: (a: string) => `From ${a}`,
    until: (b: string) => `Up to ${b}`,
    printed: 'Made on',
    date: 'Date',
    details: 'Details',
    added: 'Udhar added',
    paid: 'Paid',
    balance: 'Balance',
    broughtForward: 'Balance before this period',
    opening: 'Old Udhar',
    sale: 'Bill',
    payment: 'Payment received',
    return: 'Return',
    udhar: 'Udhar given',
    cash: 'Cash',
    upi: 'UPI',
    nothing: 'No entries in this period.',
    totals: 'Total',
    due: 'Balance to pay',
    payBy: 'To be paid by',
    page: 'Page',
  },
  hi: {
    title: 'खाता विवरण',
    customer: 'ग्राहक',
    period: 'अवधि',
    fullAccount: 'पूरा खाता',
    between: (a: string, b: string) => `${a} से ${b} तक`,
    since: (a: string) => `${a} से`,
    until: (b: string) => `${b} तक`,
    printed: 'बनाने की तारीख़',
    date: 'तारीख़',
    details: 'विवरण',
    added: 'उधार जुड़ा',
    paid: 'जमा',
    balance: 'बाकी',
    broughtForward: 'इस अवधि से पहले का बाकी',
    opening: 'पुराना उधार',
    sale: 'बिल',
    payment: 'भुगतान मिला',
    return: 'वापसी',
    udhar: 'उधार दिया',
    cash: 'नकद',
    upi: 'UPI',
    nothing: 'इस अवधि में कोई लेन-देन नहीं।',
    totals: 'कुल',
    due: 'कुल बाकी रकम',
    payBy: 'चुकाने की तारीख़',
    page: 'पेज',
  },
};

export interface StatementOptions {
  language: InvoiceLanguage;
  timeZone: string;
  /** The first moment included; nothing means from the start. */
  from?: Date;
  /** The first moment not included; nothing means up to now. */
  to?: Date;
}

/** The entries of one period, oldest first, with the balance before it and after it. */
export function statementPeriod(newestFirst: LedgerEntry[], { from, to }: Pick<StatementOptions, 'from' | 'to'>) {
  const all = [...newestFirst].reverse();
  const before = from ? all.filter((e) => e.date < from) : [];
  const entries = all.filter((e) => (!from || e.date >= from) && (!to || e.date < to));
  const openingPaise = before.at(-1)?.balancePaise ?? 0;
  return {
    openingPaise,
    entries,
    addedPaise: entries.reduce((sum, e) => sum + e.debitPaise, 0),
    paidPaise: entries.reduce((sum, e) => sum + e.creditPaise, 0),
    closingPaise: entries.at(-1)?.balancePaise ?? openingPaise,
  };
}

/** Draws a customer's Udhar account as an A4 PDF. Only reads the account; nothing is changed. */
export function renderStatementPdf(
  customer: InstanceType<typeof Customer>,
  ledger: LedgerEntry[],
  settings: InstanceType<typeof Settings>,
  options: StatementOptions,
): Promise<Buffer> {
  const L = LABELS[options.language];
  const { from, to, timeZone } = options;
  const { openingPaise, entries, addedPaise, paidPaise, closingPaise } = statementPeriod(ledger, options);

  const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: `${L.title} - ${customer.name}` } });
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
  const dayFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone });
  const day = (d: Date) => dayFormat.format(d);

  // The last day shown is the one before `to`, which is the start of the next day.
  const lastDay = to && day(new Date(to.getTime() - 1));
  let period = L.fullAccount;
  if (from && lastDay) period = L.between(day(from), lastDay);
  else if (from) period = L.since(day(from));
  else if (lastDay) period = L.until(lastDay);

  // ---- shop and customer details
  let y = 60;
  const titleStyle: TextStyle = { size: 15, bold: true, color: '#7a1f2b' };
  const shopStyle: TextStyle = { size: 18, bold: true };
  text.draw(L.title, left, y, titleStyle, 'right', width);
  for (const line of text.wrap(settings.shopName, width - text.width(L.title, titleStyle) - 16, shopStyle)) {
    text.draw(line, left, y, shopStyle);
    y += 20;
  }
  for (const line of text.wrap(settings.address, width * 0.6, small)) {
    text.draw(line, left, y, small);
    y += 13;
  }
  if (settings.phone) {
    text.draw(settings.phone, left, y, small);
    y += 13;
  }
  let ry = 78;
  for (const line of [`${L.period}: ${period}`, `${L.printed}: ${day(new Date())}`]) {
    text.draw(line, left, ry, small, 'right', width);
    ry += 13;
  }
  y = Math.max(y, ry) + 10;
  text.draw(`${L.customer}:`, left, y, small);
  y += 14;
  for (const line of text.wrap(customer.name, width, bold)) {
    text.draw(line, left, y, bold);
    y += 14;
  }
  if (customer.phone) {
    text.draw(customer.phone, left, y, small);
    y += 14;
  }
  y += 10;

  // ---- account table
  const cols = { date: left + 4, details: left + 76, added: right - 254, paid: right - 168, balance: right - 86 };
  const amountWidth = 82;
  const detailsWidth = cols.added - cols.details - 6;
  const header = () => {
    doc.rect(left, y - 12, width, 18).fill('#f1f1f1');
    text.draw(L.date, cols.date, y, bold);
    text.draw(L.details, cols.details, y, bold);
    text.draw(L.added, cols.added, y, bold, 'right', amountWidth);
    text.draw(L.paid, cols.paid, y, bold, 'right', amountWidth);
    text.draw(L.balance, cols.balance, y, bold, 'right', amountWidth);
    y += 20;
  };
  const row = (cells: { date?: string; details: string; under?: string; added?: number; paid?: number; balance: number }, style = body) => {
    const lines = text.wrap(cells.details, detailsWidth, style);
    const under = cells.under ? text.wrap(cells.under, detailsWidth, small) : [];
    const height = lines.length * 13 + under.length * 12 + 7;
    if (y + height > bottom) {
      doc.addPage();
      y = 60;
      header();
    }
    if (cells.date) text.draw(cells.date, cols.date, y, small);
    lines.forEach((line, n) => text.draw(line, cols.details, y + n * 13, style));
    under.forEach((line, n) => text.draw(line, cols.details, y + lines.length * 13 + n * 12, small));
    if (cells.added) text.draw(rupees(cells.added), cols.added, y, style, 'right', amountWidth);
    if (cells.paid) text.draw(rupees(cells.paid), cols.paid, y, style, 'right', amountWidth);
    text.draw(rupees(cells.balance), cols.balance, y, style, 'right', amountWidth);
    y += height;
    doc.moveTo(left, y - 11).lineTo(right, y - 11).lineWidth(0.3).strokeColor('#ccc').stroke();
  };

  header();
  if (from) row({ details: L.broughtForward, balance: openingPaise });
  for (const e of entries) {
    const how = e.method === 'cash' || e.method === 'upi' ? ` (${L[e.method]})` : '';
    // Bills and returns show their full amount: part of it may have been paid at once.
    const total = e.billTotalPaise != null ? ` (${rupees(e.billTotalPaise)})` : '';
    row({
      date: day(e.date),
      details: [L[e.type], e.reference].filter(Boolean).join(' ') + (total || how),
      under: e.note ?? undefined,
      added: e.debitPaise,
      paid: e.creditPaise,
      balance: e.balancePaise,
    });
  }
  if (entries.length === 0) {
    text.draw(L.nothing, cols.details, y, small);
    y += 20;
  } else {
    row({ details: L.totals, added: addedPaise, paid: paidPaise, balance: closingPaise }, bold);
  }

  // ---- what is left to pay
  if (y + 60 > bottom) {
    doc.addPage();
    y = 60;
  }
  y += 14;
  text.draw(`${L.due}: ${rupees(closingPaise)}`, left, y, { size: 13, bold: true }, 'right', width);
  // The date is about today's balance, so it is left off a statement of an older period.
  if (customer.payByDate && !to && closingPaise > 0) {
    y += 18;
    const payBy = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(customer.payByDate));
    text.draw(`${L.payBy}: ${payBy}`, left, y, body, 'right', width);
  }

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
