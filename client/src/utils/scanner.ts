/** A USB or Bluetooth scanner types a whole code in well under this many ms per key. */
export const SCANNER_KEY_GAP_MS = 40;
/** A scan may stall once (a busy computer, Bluetooth). A longer pause starts a new one. */
const LONGEST_PAUSE_MS = 250;
/** Shorter bursts are not treated as a scan. Product codes (P0001) have 5 characters. */
const MIN_CODE_LENGTH = 4;

const NOT_TEXT = ['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'password'];

/** The middle value, so a single stall does not make a scan look like typing. */
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? Infinity;

function setValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  // Through the browser's own setter, so React sees the change.
  const proto = input instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Catches a scan made while the cursor is in some other box (a quantity, the discount, cash):
 * that box gets back what it had before, and the code goes to onScan. People cannot type
 * this fast, so typing by hand is not affected. Returns a function that stops listening.
 */
export function catchStrayScans(scanBox: () => HTMLInputElement | null, onScan: (code: string) => void): () => void {
  let target: EventTarget | null = null;
  let before = '';
  let code = '';
  let gaps: number[] = [];
  let last = 0;

  const onKeyDown = (e: KeyboardEvent) => {
    const box = e.target;
    const isText = (box instanceof HTMLInputElement && !NOT_TEXT.includes(box.type)) || box instanceof HTMLTextAreaElement;
    if (!isText || box === scanBox() || e.ctrlKey || e.altKey || e.metaKey) return;

    const continues = box === target && e.timeStamp - last <= LONGEST_PAUSE_MS;
    if (e.key.length === 1) {
      if (continues) gaps.push(e.timeStamp - last);
      else {
        target = box;
        gaps = [];
        before = box.value;
        code = '';
      }
      code += e.key;
      last = e.timeStamp;
    } else if (e.key === 'Enter') {
      const fast = continues && median(gaps) <= SCANNER_KEY_GAP_MS;
      const scanned = fast ? code.trim() : '';
      target = null;
      if (scanned.length < MIN_CODE_LENGTH) return;
      e.preventDefault();
      e.stopPropagation();
      setValue(box, before);
      scanBox()?.focus();
      onScan(scanned);
    }
  };
  // Capture: before the box's own Enter handling or its form.
  window.addEventListener('keydown', onKeyDown, true);
  return () => window.removeEventListener('keydown', onKeyDown, true);
}
