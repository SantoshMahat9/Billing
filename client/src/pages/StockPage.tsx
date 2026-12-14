import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ErrorMessage } from '../components/ErrorMessage';
import { TabButton } from '../components/TabButton';
import { useSession } from '../features/auth/AuthContext';
import { movementLabel, StockHistory } from '../features/inventory/StockHistory';
import { SupplierList } from '../features/suppliers/SupplierList';
import { useI18n } from '../i18n';
import { api } from '../services/api';
import type { MovementType, Purchase } from '../types';
import { formatRupees } from '../utils/money';
import { formatBillDate } from '../utils/receipt';

const MOVEMENT_FILTERS: MovementType[] = [
  'purchase',
  'sale',
  'return',
  'damage',
  'expiry',
  'internal_use',
  'correction',
  'stock_count',
  'other',
  'opening',
];

/** Stock in (purchases), stock out (adjustments), the history of both, and suppliers. */
export function StockPage() {
  const { t } = useI18n();
  const { can } = useSession();
  const [params, setParams] = useSearchParams();
  const canBuy = can('purchases:create');
  const wanted = params.get('tab');
  const tab = !canBuy || wanted === 'movements' ? 'movements' : wanted === 'suppliers' ? 'suppliers' : 'purchases';
  const [type, setType] = useState<MovementType | ''>('');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">{t('navStock')}</h1>
        <div className="flex flex-wrap gap-2">
          {canBuy && (
            <Link to="/stock/purchases/new" className="btn">
              {t('newPurchase')}
            </Link>
          )}
          {can('stock:adjust') && (
            <Link to="/stock/adjust" className="btn-secondary">
              {t('adjustStock')}
            </Link>
          )}
        </div>
      </div>

      <div role="tablist" className="flex gap-2 overflow-x-auto border-b border-slate-200">
        {canBuy && (
          <TabButton active={tab === 'purchases'} onClick={() => setParams({})}>
            {t('purchases')}
          </TabButton>
        )}
        {canBuy && (
          <TabButton active={tab === 'suppliers'} onClick={() => setParams({ tab: 'suppliers' })}>
            {t('suppliers')}
          </TabButton>
        )}
        <TabButton active={tab === 'movements'} onClick={() => setParams({ tab: 'movements' })}>
          {t('stockMovements')}
        </TabButton>
      </div>

      {tab === 'purchases' ? (
        <PurchaseList />
      ) : tab === 'suppliers' ? (
        <SupplierList />
      ) : (
        <div className="card space-y-3">
          <label className="block max-w-xs space-y-1">
            <span className="font-medium">{t('show')}</span>
            <select className="input" value={type} onChange={(e) => setType(e.target.value as MovementType | '')}>
              <option value="">{t('all')}</option>
              {MOVEMENT_FILTERS.map((m) => (
                <option key={m} value={m}>
                  {movementLabel(t, m)}
                </option>
              ))}
            </select>
          </label>
          <StockHistory type={type} />
        </div>
      )}
    </div>
  );
}

function PurchaseList() {
  const { t, language } = useI18n();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [list, setList] = useState<{ purchases: Purchase[]; total: number; pageSize: number } | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    const params = new URLSearchParams({ page: String(page) });
    if (query) params.set('search', query);
    let live = true;
    api<{ purchases: Purchase[]; total: number; pageSize: number }>(`/purchases?${params}`)
      .then((res) => live && setList(res))
      .catch((e) => live && setError(e));
    return () => {
      live = false;
    };
  }, [query, page]);

  const pages = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1;
  return (
    <div className="space-y-3">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(search.trim());
          setPage(1);
        }}
      >
        <input
          className="input"
          type="search"
          aria-label={t('searchPurchases')}
          placeholder={t('searchPurchases')}
          maxLength={60}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button className="btn">{t('find')}</button>
      </form>
      <ErrorMessage error={error} />
      {list &&
        (list.purchases.length === 0 ? (
          <p className="card text-slate-600">{t('noPurchases')}</p>
        ) : (
          <div className="card overflow-x-auto p-0">
            <table className="w-full text-left">
              <thead className="bg-slate-50 text-sm text-slate-600">
                <tr>
                  <th className="px-3 py-2">{t('purchaseNumber')}</th>
                  <th className="px-3 py-2">{t('date')}</th>
                  <th className="px-3 py-2">{t('supplier')}</th>
                  <th className="px-3 py-2">{t('items')}</th>
                  <th className="px-3 py-2 text-right">{t('total')}</th>
                </tr>
              </thead>
              <tbody>
                {list.purchases.map((p) => (
                  <tr key={p.id} className="border-t border-slate-100">
                    <td className="px-3 py-2">
                      <Link to={`/stock/purchases/${p.id}`} className="font-mono font-semibold text-brand hover:underline">
                        {p.purchaseNumber}
                      </Link>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{formatBillDate(p.createdAt, language)}</td>
                    <td className="px-3 py-2">
                      {p.supplierName ?? <span className="text-slate-500">{t('noSupplier')}</span>}
                      {p.supplierInvoiceNumber && (
                        <span className="block text-sm text-slate-500">
                          {t('supplierBillNo')}: {p.supplierInvoiceNumber}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">{p.items.length}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatRupees(p.totalPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      {pages > 1 && (
        <div className="flex items-center gap-3">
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
