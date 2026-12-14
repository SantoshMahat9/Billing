import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ErrorMessage } from '../../components/ErrorMessage';
import { ScanBox } from '../../components/ScanBox';
import { useI18n } from '../../i18n';
import { api, ApiError } from '../../services/api';
import type { Product } from '../../types';
import { formatRupees } from '../../utils/money';
import { useSession } from '../auth/AuthContext';

const isProductCode = (code: string) => /^P\d+$/i.test(code);

type Result =
  | { kind: 'found'; product: Product; linked?: boolean }
  | { kind: 'unknown'; code: string };

const wideScreen = () => window.matchMedia('(min-width: 768px)').matches;

/** Scan a code to find its product, or deal with a code nobody knows yet. */
export function ScanPanel() {
  const { can } = useSession();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [linking, setLinking] = useState(false);

  async function lookup(code: string) {
    setError(null);
    setLinking(false);
    try {
      const { product } = await api<{ product: Product }>(
        `/products/lookup?code=${encodeURIComponent(code)}`,
      );
      setResult({ kind: 'found', product });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'UNKNOWN_CODE') setResult({ kind: 'unknown', code });
      else setError(e);
    }
  }

  async function link(code: string, productId: string) {
    setError(null);
    try {
      const { product } = await api<{ product: Product }>('/products/barcode-map', {
        method: 'POST',
        body: { productId, barcode: code },
      });
      setLinking(false);
      setResult({ kind: 'found', product, linked: true });
    } catch (e) {
      setError(e);
    }
  }

  const canFix = result?.kind === 'unknown' && !isProductCode(result.code) && can('products:manage');

  return (
    <section className="card space-y-3">
      <ScanBox onScan={lookup} autoFocus={wideScreen()} />
      <ErrorMessage error={error} />

      {result?.kind === 'found' && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-slate-100 p-3">
          <div>
            {result.linked && <p className="text-sm text-green-800">✓ {t('linked')}</p>}
            <p className="font-semibold wrap-anywhere">{result.product.name}</p>
            <p className="text-sm text-slate-600">
              <span className="font-mono">{result.product.productCode}</span> ·{' '}
              {formatRupees(result.product.sellingPricePaise)} · {t('stock')}: {result.product.stock}
            </p>
          </div>
          {can('products:manage') && (
            <Link className="btn-secondary inline-flex items-center" to={`/products/${result.product.id}`}>
              {t('edit')}
            </Link>
          )}
        </div>
      )}

      {result?.kind === 'unknown' && (
        <div role="status" className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-3">
          <p>
            ⚠ {t('unknownCode')} <span className="font-mono font-semibold">{result.code}</span>
          </p>
          {canFix && (
            <div className="flex flex-wrap gap-2">
              {can('prices:edit') && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => navigate(`/products/new?barcode=${encodeURIComponent(result.code)}`)}
                >
                  {t('addWithBarcode')}
                </button>
              )}
              <button type="button" className="btn-secondary" onClick={() => setLinking(!linking)}>
                {t('linkToExisting')}
              </button>
            </div>
          )}
          {canFix && linking && <LinkPicker onPick={(id) => void link(result.code, id)} />}
        </div>
      )}
    </section>
  );
}

function LinkPicker({ onPick }: { onPick: (productId: string) => void }) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [products, setProducts] = useState<Product[]>([]);

  async function find(term: string) {
    setSearch(term);
    if (term.trim().length < 2) return setProducts([]);
    const res = await api<{ products: Product[] }>(`/products?search=${encodeURIComponent(term)}`);
    setProducts(res.products.slice(0, 8));
  }

  return (
    <div className="space-y-2">
      <input
        className="input"
        placeholder={t('searchProducts')}
        aria-label={t('searchProducts')}
        autoFocus
        value={search}
        onChange={(e) => void find(e.target.value).catch(() => {})}
      />
      <ul className="divide-y divide-amber-200">
        {products.map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-2 py-2">
            <span>
              {p.name} <span className="font-mono text-sm text-slate-600">{p.productCode}</span>
            </span>
            <button type="button" className="btn-secondary" onClick={() => onPick(p.id)}>
              {t('link')}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
