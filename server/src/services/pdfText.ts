import { fileURLToPath } from 'node:url';
import type PDFDocument from 'pdfkit';

// Noto Sans has Latin letters and ₹; Noto Sans Devanagari has Hindi. Neither has
// both, so each line is split into runs and each run drawn in the right font.
// PDFKit shapes Devanagari (conjuncts, vowel signs) correctly with these fonts.
const font = (name: string) => fileURLToPath(new URL(`../../assets/fonts/${name}.ttf`, import.meta.url));
export const FONT_FILES = {
  latin: font('NotoSans-Regular'),
  latinBold: font('NotoSans-Bold'),
  deva: font('NotoSansDevanagari-Regular'),
  devaBold: font('NotoSansDevanagari-Bold'),
};

const DEVANAGARI = /[ऀ-ॿ꣠-ꣿ᳐-᳿]/;
// A Hindi run keeps the spaces between Hindi words, so words stay in one font.
const RUNS =
  /[ऀ-ॿ꣠-ꣿ᳐-᳿‌‍]+(?:\s+[ऀ-ॿ꣠-ꣿ᳐-᳿‌‍]+)*|[^ऀ-ॿ꣠-ꣿ᳐-᳿‌‍]+/g;

export interface TextStyle {
  size: number;
  bold?: boolean;
  color?: string;
}

export class PdfText {
  constructor(private doc: PDFKit.PDFDocument) {
    for (const [name, file] of Object.entries(FONT_FILES)) doc.registerFont(name, file);
  }

  private runs(text: string) {
    return (text.match(RUNS) ?? []).map((part) => ({ part, deva: DEVANAGARI.test(part) }));
  }

  private use(deva: boolean, style: TextStyle) {
    const name = deva ? (style.bold ? 'devaBold' : 'deva') : style.bold ? 'latinBold' : 'latin';
    this.doc.font(name).fontSize(style.size).fillColor(style.color ?? '#000');
  }

  width(text: string, style: TextStyle): number {
    let total = 0;
    for (const { part, deva } of this.runs(text)) {
      this.use(deva, style);
      total += this.doc.widthOfString(part);
    }
    return total;
  }

  /** Draws one line with its baseline at y. */
  draw(text: string, x: number, y: number, style: TextStyle, align: 'left' | 'right' | 'center' = 'left', boxWidth = 0) {
    if (align !== 'left') {
      const w = this.width(text, style);
      x += align === 'right' ? boxWidth - w : (boxWidth - w) / 2;
    }
    for (const { part, deva } of this.runs(text)) {
      this.use(deva, style);
      this.doc.text(part, x, y, { lineBreak: false, baseline: 'alphabetic' });
      x += this.doc.widthOfString(part);
    }
  }

  /** Breaks text into lines no wider than maxWidth, at spaces where possible. */
  wrap(text: string, maxWidth: number, style: TextStyle): string[] {
    const lines: string[] = [];
    let line = '';
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (this.width(candidate, style) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = word;
      // A single word longer than the line is cut by characters.
      while (this.width(line, style) > maxWidth && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && this.width(line.slice(0, cut), style) > maxWidth) cut--;
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    if (line) lines.push(line);
    return lines.length ? lines : [''];
  }
}

export type PdfDoc = InstanceType<typeof PDFDocument>;
