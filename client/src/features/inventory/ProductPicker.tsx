import { useEffect, useState } from 'react';
import { ErrorMessage } from '../../components/ErrorMessage';
import { ScanBox } from '../../components/ScanBox';
import { useI18n } from '../../i18n';
import type { TranslationKey } from '../../i18n/translations';
import { api, ApiError } from '../../services/api';
import type { Product } from '../../types';

/** Find a product by scanning its QR/barcode or by typing part of its name. */
export function ProductPicker({ onPick, autoFocus }: { onPick: (product: Product) => void; autoFocus?: boolean }) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Product[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [unknown, setUnknown] = useState<string | null>(null);

  useEffect(() => {
    const text = search.trim();
    if (text.length < 2) {
      setResults([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      api<{ products: Product[] }>(`/products?search=${encodeURIComponent(text)}&status=all`)
        .then(({ products }) => live && setResults(products.slice(0, 8)))
        .catch((e) => live && setError(e));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [search]);

  async function scan(code: string) {
    setError(null);
    setUnknown(null);
    try {
      const { product } = await api<{ product: Product }>(`/products/lookup?code=${encodeURIComponent(code)}`);
      onPick(product);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'UNKNOWN_CODE') setUnknown(code);
      else setError(e);
    }
  }

  const pick = (product: Product) => {
    onPick(product);
    setSearch('');
    setResults([]);
  };

  return (
    <div className="space-y-3">
      <ScanBox onScan={(code) => void scan(code)} autoFocus={autoFocus} />
      {unknown && (
        <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2">
          {t('unknownCode')} <span className="font-mono">{unknown}</span>
        </p>
      )}
      <label className="block space-y-1">
        <span className="font-medium">{t('orSearchByName')}</span>
        <input
          className="input"
          type="search"
          autoComplete="off"
          maxLength={60}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      {results.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-md border border-slate-200" data-testid="product-results">
          {results.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-slate-50"
                onClick={() => pick(p)}
              >
                <span>
                  {p.name} <span className="font-mono text-sm text-slate-500">{p.productCode}</span>
                  {!p.active && <span className="text-sm text-red-700"> · {t('inactive')}</span>}
                </span>
                <span className="text-sm whitespace-nowrap text-slate-600 tabular-nums">
                  {p.stock} {t(`unit_${p.unit}` as TranslationKey)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <ErrorMessage error={error} />
    </div>
  );
}
