import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { ErrorMessage } from '../components/ErrorMessage';
import { useSession } from '../features/auth/AuthContext';
import { loadShopSettings } from '../features/settings/shopSettings';
import { useI18n } from '../i18n';
import { api, ApiError } from '../services/api';
import type { Product } from '../types';
import { formatRupees } from '../utils/money';
import { printHtml, testReceiptHtml } from '../utils/receipt';
import { SCANNER_KEY_GAP_MS } from '../utils/scanner';

/** Text that sits in the box this long without Enter means the scanner sends no Enter. */
const NO_ENTER_AFTER_MS = 1200;

type ScanResult = {
  code: string;
  keys: number;
  averageGapMs: number | null;
  product: Product | null;
  lookupError: unknown;
};

function ScannerTest() {
  const { t } = useI18n();
  const [value, setValue] = useState('');
  const [result, setResult] = useState<ScanResult | null>(null);
  const [noEnter, setNoEnter] = useState(false);
  const keyTimes = useRef<number[]>([]);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!value) return;
    const timer = setTimeout(() => setNoEnter(true), NO_ENTER_AFTER_MS);
    return () => clearTimeout(timer);
  }, [value]);

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key.length === 1) keyTimes.current.push(performance.now());
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const code = value.trim();
    const times = keyTimes.current;
    keyTimes.current = [];
    setValue('');
    setNoEnter(false);
    input.current?.focus();
    if (!code) return;

        const averageGapMs =
      times.length > 1 ? Math.round((times[times.length - 1] - times[0]) / (times.length - 1)) : null;
    const scan = { code, keys: times.length, averageGapMs };
    try {
      const { product } = await api<{ product: Product }>(
        `/products/lookup?code=${encodeURIComponent(code)}`,
      );
      setResult({ ...scan, product, lookupError: null });
    } catch (e) {
      setResult({ ...scan, product: null, lookupError: e });
    }
  }

  const fast = result?.averageGapMs !== null && result !== null && result.averageGapMs <= SCANNER_KEY_GAP_MS;

  return (
    <section className="card space-y-3">
      <h2 className="text-lg font-bold">{t('scannerTest')}</h2>
      <p className="text-slate-600">{t('scannerTestHint')}</p>
      <form onSubmit={submit} className="flex gap-2">
        <label htmlFor="scanner-test" className="sr-only">
          {t('scanLabel')}
        </label>
        <input
          id="scanner-test"
          ref={input}
          className="input font-mono"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="go"
          value={value}
          onKeyDown={onKeyDown}
          onChange={(e) => {
            setValue(e.target.value);
            if (!e.target.value) keyTimes.current = [];
          }}
        />
        <button className="btn">{t('find')}</button>
      </form>

      {noEnter && (
        <p role="alert" className="rounded-md bg-amber-50 p-3 text-amber-900">
          ⚠ {t('scannerNoEnter')}
        </p>
      )}

      {result && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1" data-testid="scan-result">
          <dt className="text-slate-600">{t('codeReceived')}</dt>
          <dd className="font-mono break-all">{result.code}</dd>
          <dt className="text-slate-600">{t('enterKey')}</dt>
          <dd className="text-green-700">✓ {t('received')}</dd>
          <dt className="text-slate-600">{t('scanSpeed')}</dt>
          <dd>
            {result.averageGapMs === null
              ? '—'
              : `${result.keys} ${t('keysCount')} · ${result.averageGapMs} ms/${t('perKey')} — ${
                  fast ? t('looksLikeScanner') : t('looksTyped')
                }`}
          </dd>
          <dt className="text-slate-600">{t('product')}</dt>
          <dd>
            {result.product ? (
              <span className="text-green-700">
                ✓ {result.product.name} · {formatRupees(result.product.sellingPricePaise)}
              </span>
            ) : result.lookupError instanceof ApiError && result.lookupError.code === 'UNKNOWN_CODE' ? (
              <span className="text-amber-800">{t('codeNotLinked')}</span>
            ) : (
              <ErrorMessage error={result.lookupError} />
            )}
          </dd>
        </dl>
      )}
    </section>
  );
}

function PrinterTest() {
  const { t, language } = useI18n();
  const { can } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [width, setWidth] = useState<number | null>(null);

  useEffect(() => {
    loadShopSettings()
      .then((shop) => setWidth(shop.receiptWidthMm))
      .catch(setError);
  }, []);

  async function print() {
    setBusy(true);
    setError(null);
    try {
      await printHtml(testReceiptHtml(await loadShopSettings(), t, language));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-3">
      <h2 className="text-lg font-bold">{t('receiptPrinterTest')}</h2>
      <p className="text-slate-600">
        {t('receiptPrinterHint')} {width !== null && `(${t('receiptWidth')}: ${width} mm)`}
      </p>
      <ul className="list-disc space-y-1 pl-5 text-slate-700">
        <li>{t('printCheckEdges')}</li>
        <li>{t('printCheckHindi')}</li>
        <li>{t('printCheckMargins')}</li>
      </ul>
      <ErrorMessage error={error} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" disabled={busy} onClick={() => void print()}>
          {busy ? t('preparing') : t('printTestReceipt')}
        </button>
        {can('settings:manage') && (
          <Link to="/settings" className="btn-secondary">
            {t('navSettings')}
          </Link>
        )}
      </div>
      {can('products:manage') && (
        <>
          <h2 className="pt-2 text-lg font-bold">{t('labelPrinterTest')}</h2>
          <p className="text-slate-600">{t('labelPrinterHint')}</p>
          <Link to="/labels" className="btn-secondary">
            {t('printLabels')}
          </Link>
        </>
      )}
    </section>
  );
}

function canShareFiles() {
  try {
    const file = new File(['test'], 'test.pdf', { type: 'application/pdf' });
    return typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

function DeviceInfo() {
  const { t } = useI18n();
  const [online, setOnline] = useState(navigator.onLine);
  const [size, setSize] = useState({
    w: window.innerWidth,
    h: window.innerHeight,
  });
  const [serverMs, setServerMs] = useState<number | 'down' | null>(null);

  useEffect(() => {
    const update = () => {
      setOnline(navigator.onLine);
      setSize({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    window.addEventListener('resize', update);
    const started = performance.now();
    api('/health')
      .then(() => setServerMs(Math.round(performance.now() - started)))
      .catch(() => setServerMs('down'));
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  const yes = (ok: boolean) =>
    ok ? <span className="text-green-700">✓ {t('yes')}</span> : <span>✗ {t('no')}</span>;

  return (
    <section className="card space-y-3">
      <h2 className="text-lg font-bold">{t('thisDevice')}</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <dt className="text-slate-600">{t('internet')}</dt>
        <dd>
          {online ? (
            <span className="text-green-700">✓ {t('statusOk')}</span>
          ) : (
            <span className="text-red-700">⚠ {t('statusDown')}</span>
          )}
        </dd>
        <dt className="text-slate-600">{t('serverResponse')}</dt>
        <dd>
          {serverMs === null ? (
            t('loading')
          ) : serverMs === 'down' ? (
            <span className="text-red-700">⚠ {t('statusDown')}</span>
          ) : (
            `${serverMs} ms`
          )}
        </dd>
        <dt className="text-slate-600">{t('screenSize')}</dt>
        <dd>
          {size.w} × {size.h} · {size.w >= 768 ? t('desktopLayout') : t('phoneLayout')}
        </dd>
        <dt className="text-slate-600">{t('secureConnection')}</dt>
        <dd>{yes(window.isSecureContext)}</dd>
        <dt className="text-slate-600">{t('canSharePdf')}</dt>
        <dd>{yes(canShareFiles())}</dd>
      </dl>
    </section>
  );
}

/** Checks the counter's scanner, printers and connection before the shop opens. */
export function DevicesPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{t('navDevices')}</h1>
      <ScannerTest />
      <PrinterTest />
      <DeviceInfo />
    </div>
  );
}
