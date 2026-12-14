import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ErrorMessage } from '../components/ErrorMessage';
import { QrCode } from '../components/QrCode';
import { useI18n } from '../i18n';
import { api } from '../services/api';
import type { Product } from '../types';
import { formatRupees } from '../utils/money';

const STORAGE_KEY = 'puja.labels';
const MAX_LABELS = 1000;

interface LabelSettings {
  mode: 'roll' | 'a4';
  widthMm: number;
  heightMm: number;
  copies: number;
  showPrice: boolean;
}

// 50 × 25 mm is a common thermal label size. Change it to match your labels.
const DEFAULTS: LabelSettings = { mode: 'roll', widthMm: 50, heightMm: 25, copies: 1, showPrice: false };

function loadSettings(): LabelSettings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') };
  } catch {
    return DEFAULTS;
  }
}

const clamp = (n: number, min: number, max: number) => (Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min);

export function LabelsPage() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [settings, setSettings] = useState(loadSettings);
  const [error, setError] = useState<unknown>(null);
  const ids = params.get('ids') ?? '';

  useEffect(() => {
    if (!ids) return setProducts([]);
    api<{ products: Product[] }>(`/products?ids=${encodeURIComponent(ids)}`)
      .then((res) => setProducts(res.products))
      .catch(setError);
  }, [ids]);

  const update = (changes: Partial<LabelSettings>) => {
    const next = { ...settings, ...changes };
    setSettings(next);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  };

  if (error) return <ErrorMessage error={error} />;
  if (!products) return <p>{t('loading')}</p>;
  if (products.length === 0) {
    return (
      <div className="card space-y-3">
        <p>{t('noLabels')}</p>
        <Link to="/products" className="font-medium text-brand hover:underline">
          {t('backToProducts')}
        </Link>
      </div>
    );
  }

  const { mode, widthMm: w, heightMm: h, copies, showPrice } = settings;
  const labels = products.flatMap((p) => Array.from({ length: copies }, () => p)).slice(0, MAX_LABELS);
  const pageRule =
    mode === 'roll' ? `@page { size: ${w}mm ${h}mm; margin: 0; }` : '@page { size: A4; margin: 8mm; }';

  const numberField = (key: 'widthMm' | 'heightMm' | 'copies', label: Parameters<typeof t>[0], min: number, max: number) => (
    <label className="block space-y-1">
      <span className="font-medium">{t(label)}</span>
      <input
        className="input"
        type="number"
        min={min}
        max={max}
        value={settings[key]}
        onChange={(e) => update({ [key]: clamp(Math.round(Number(e.target.value)), min, max) })}
      />
    </label>
  );

  return (
    <div className="space-y-4">
      <style>{pageRule}</style>

      <div className="card space-y-4 print:hidden">
        <Link to="/products" className="inline-block font-medium text-brand hover:underline">
          {t('backToProducts')}
        </Link>
        <h1 className="text-xl font-bold">{t('labelsTitle')}</h1>
        <label className="block space-y-1">
          <span className="font-medium">{t('printerType')}</span>
          <select
            className="input"
            value={mode}
            onChange={(e) => update({ mode: e.target.value as LabelSettings['mode'] })}
          >
            <option value="roll">{t('labelPrinter')}</option>
            <option value="a4">{t('a4Sheet')}</option>
          </select>
        </label>
        <div className="grid gap-4 sm:grid-cols-3">
          {numberField('widthMm', 'labelWidth', 20, 150)}
          {numberField('heightMm', 'labelHeight', 10, 150)}
          {numberField('copies', 'copies', 1, 100)}
        </div>
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            className="size-5 accent-brand"
            checked={showPrice}
            onChange={(e) => update({ showPrice: e.target.checked })}
          />
          <span className="font-medium">{t('showPrice')}</span>
        </label>
        {showPrice && <p className="text-sm text-amber-800">⚠ {t('showPriceHint')}</p>}
        <p className="text-sm text-slate-600">{t('printTip')}</p>
        <button type="button" className="btn" onClick={() => window.print()}>
          {t('print')} ({labels.length} {t('labelsTotal')})
        </button>
      </div>

      <div className={mode === 'a4' ? 'flex flex-wrap gap-[2mm]' : 'flex flex-wrap gap-3 print:block'}>
        {labels.map((p, i) => (
          <div
            key={i}
            className={`flex items-center gap-[1.5mm] overflow-hidden bg-white p-[1.5mm] text-black outline outline-dashed outline-slate-300 print:outline-none ${
              mode === 'roll' ? 'break-after-page last:break-after-auto' : 'break-inside-avoid'
            }`}
            style={{ width: `${w}mm`, height: `${h}mm` }}
          >
            <QrCode value={p.productCode} className="h-full shrink-0" />
            <div className="min-w-0 flex-1 leading-tight">
              <p className="line-clamp-3 font-semibold" style={{ fontSize: `${Math.max(6, h * 0.28)}pt` }}>
                {p.name}
              </p>
              <p className="font-mono font-bold" style={{ fontSize: `${Math.max(7, h * 0.34)}pt` }}>
                {p.productCode}
              </p>
              {showPrice && (
                <p className="font-bold" style={{ fontSize: `${Math.max(7, h * 0.34)}pt` }}>
                  {formatRupees(p.sellingPricePaise)}
                </p>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
