import { downloadBlob } from './download';

/** Saves rows as a CSV file that Excel opens directly (UTF-8 with BOM, so Hindi shows correctly). */
export function downloadCsv(fileName: string, header: string[], rows: (string | number | null)[][]) {
  const cell = (value: string | number | null) => {
    const text = value === null ? '' : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const csv = [header, ...rows].map((row) => row.map(cell).join(',')).join('\r\n');
  downloadBlob(fileName, new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }));
}

/** Paise as plain rupees for a spreadsheet: 12345 → "123.45". */
export const csvRupees = (paise: number) => (paise / 100).toFixed(2);
