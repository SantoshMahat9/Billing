import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useI18n } from '../i18n';
import { catchStrayScans } from '../utils/scanner';

// USB scanners type the code and press Enter, so this is a small form.
// The field keeps focus after each scan, ready for the next one. A scan made while
// the cursor is in another box on the screen is caught and handled here too.
export function ScanBox({ onScan, autoFocus }: { onScan: (code: string) => void; autoFocus?: boolean }) {
  const { t } = useI18n();
  const [value, setValue] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;
  useEffect(() => catchStrayScans(() => input.current, (code) => onScanRef.current(code)), []);

  function submit(event: FormEvent) {
    event.preventDefault();
    const code = value.trim();
    setValue('');
    input.current?.focus();
    if (code) onScan(code);
  }

  return (
    <form onSubmit={submit} className="space-y-1">
      <label htmlFor="scan-box" className="block font-medium">
        {t('scanLabel')}
      </label>
      <div className="flex gap-2">
        <input
          id="scan-box"
          ref={input}
          className="input font-mono"
          autoFocus={autoFocus}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="search"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button className="btn">{t('find')}</button>
      </div>
    </form>
  );
}
