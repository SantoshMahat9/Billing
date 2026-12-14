import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ErrorMessage } from '../components/ErrorMessage';
import { useSession } from '../features/auth/AuthContext';
import { ScanPanel } from '../features/products/ScanPanel';
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/translations';
import { api } from '../services/api';
import type { Category, Product } from '../types';
import { formatRupees } from '../utils/money';

type Status = 'active' | 'inactive' | 'all';
interface ProductPage {
  products: Product[];
  total: number;
  pageSize: number;
}

const MAX_LABEL_SELECTION = 200;

export function ProductsPage() {
  const { can } = useSession();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<Status>('active');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ProductPage | null>(null);
  const [categories, setCategories] = useState<Map<string, string>>(new Map());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<unknown>(null);
  const canManage = can('products:manage');

  useEffect(() => {
    api<{ categories: Category[] }>('/categories')
      .then((res) => setCategories(new Map(res.categories.map((c) => [c.id, c.name]))))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let current = true;
    const query = new URLSearchParams({ search, status, page: String(page) });
    // Wait for typing to pause before searching.
    const timer = setTimeout(() => {
      api<ProductPage>(`/products?${query}`)
        .then((res) => current && (setData(res), setError(null)))
        .catch((e) => current && setError(e));
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [search, status, page]);

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else if (next.size < MAX_LABEL_SELECTION) next.add(id);
    setSelected(next);
  };

  const selectPage = () => {
    const next = new Set(selected);
    for (const p of data?.products ?? []) if (next.size < MAX_LABEL_SELECTION) next.add(p.id);
    setSelected(next);
  };

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">{t('navProducts')}</h1>
        {canManage && can('prices:edit') && (
          <Link to="/products/new" className="btn inline-flex items-center">
            {t('addProduct')}
          </Link>
        )}
      </div>

      <ScanPanel />

      <div className="flex flex-wrap gap-2">
        <input
          className="input flex-1 basis-60"
          type="search"
          placeholder={t('searchProducts')}
          aria-label={t('searchProducts')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <select
          className="input w-auto"
          aria-label={t('active')}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as Status);
            setPage(1);
          }}
        >
          <option value="active">{t('active')}</option>
          <option value="inactive">{t('inactive')}</option>
          <option value="all">{t('all')}</option>
        </select>
      </div>

      {canManage && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-secondary" disabled={!data?.products.length} onClick={selectPage}>
            {t('selectPage')}
          </button>
          {selected.size > 0 && (
            <>
              <button type="button" className="btn-secondary" onClick={() => setSelected(new Set())}>
                {t('clearSelection')}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => navigate(`/labels?ids=${[...selected].join(',')}`)}
              >
                {t('printLabels')} ({selected.size} {t('selected')})
              </button>
            </>
          )}
        </div>
      )}

      <ErrorMessage error={error} />

      {!data ? (
        !error && <p>{t('loading')}</p>
      ) : data.products.length === 0 ? (
        <p className="card text-slate-600">{t('noProducts')}</p>
      ) : (
        <ul className="card divide-y divide-slate-200 py-0">
          {data.products.map((p) => (
            <li key={p.id} className="flex items-center gap-3 py-3">
              {canManage && (
                <input
                  type="checkbox"
                  className="size-5 shrink-0 accent-brand"
                  aria-label={p.name}
                  checked={selected.has(p.id)}
                  onChange={() => toggle(p.id)}
                />
              )}
              <div className="min-w-0 flex-1">
                {canManage ? (
                  <Link to={`/products/${p.id}`} className="font-semibold text-brand wrap-anywhere hover:underline">
                    {p.name}
                  </Link>
                ) : (
                  <p className="font-semibold wrap-anywhere">{p.name}</p>
                )}
                <p className="text-sm text-slate-600">
                  <span className="font-mono">{p.productCode}</span>
                  {p.categoryId && categories.has(p.categoryId) && ` · ${categories.get(p.categoryId)}`}
                  {!p.active && ` · ${t('inactive')}`}
                </p>
              </div>
              <div className="text-right tabular-nums">
                <p className="font-semibold">{formatRupees(p.sellingPricePaise)}</p>
                <p className={`text-sm ${p.lowStock ? 'font-semibold text-red-700' : 'text-slate-600'}`}>
                  {p.lowStock && `⚠ ${t('lowStock')}: `}
                  {p.stock} {t(`unit_${p.unit}` as TranslationKey)}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-center gap-3">
          <button type="button" className="btn-secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            {t('previous')}
          </button>
          <span>
            {t('page')} {page} / {pages}
          </span>
          <button type="button" className="btn-secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            {t('next')}
          </button>
        </div>
      )}
    </div>
  );
}
