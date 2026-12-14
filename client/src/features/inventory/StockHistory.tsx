import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ErrorMessage } from '../../components/ErrorMessage';
import { useSession } from '../auth/AuthContext';
import { useI18n } from '../../i18n';
import type { TranslationKey } from '../../i18n/translations';
import { api } from '../../services/api';
import type { MovementType, StockMovement } from '../../types';
import { formatBillDate, formatQuantity } from '../../utils/receipt';

interface MovementList {
  movements: StockMovement[];
  total: number;
  page: number;
  pageSize: number;
  stockCheck: { stock: number; fromMovements: number } | null;
}

export const movementLabel = (t: (key: TranslationKey) => string, type: MovementType) =>
  t(`mv_${type}` as TranslationKey);

/**
 * Stock changes, newest first. With a product, its full history and the stock
 * after each change; without one, every product's changes.
 */
export function StockHistory({
  productId,
  type,
  refreshKey = 0,
}: {
  productId?: string;
  type?: MovementType | '';
  refreshKey?: number;
}) {
  const { t, language } = useI18n();
  const { can } = useSession();
  const [page, setPage] = useState(1);
  const [list, setList] = useState<MovementList | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => setPage(1), [productId, type]);
  useEffect(() => {
    const query = new URLSearchParams({ page: String(page) });
    if (productId) query.set('productId', productId);
    if (type) query.set('type', type);
    let live = true;
    api<MovementList>(`/stock-movements?${query}`)
      .then((res) => {
        if (!live) return;
        setList(res);
        setError(null);
      })
      .catch((e) => live && setError(e));
    return () => {
      live = false;
    };
  }, [productId, type, page, refreshKey]);

  if (!list) return error ? <ErrorMessage error={error} /> : <p>{t('loading')}</p>;
  const pages = Math.max(1, Math.ceil(list.total / list.pageSize));

  const reference = (m: StockMovement) => {
    if (!m.referenceNumber || !m.referenceId) return null;
    const to =
      m.referenceType === 'sale'
        ? `/bills/${m.referenceId}`
        : m.referenceType === 'purchase'
          ? `/stock/purchases/${m.referenceId}`
          : null;
    return to && (m.referenceType !== 'sale' || can('sales:reprint')) ? (
      <Link to={to} className="font-mono text-brand hover:underline">
        {m.referenceNumber}
      </Link>
    ) : (
      <span className="font-mono">{m.referenceNumber}</span>
    );
  };

  return (
    <div className="space-y-3">
      <ErrorMessage error={error} />
      {list.stockCheck && list.stockCheck.stock !== list.stockCheck.fromMovements && (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-red-800">
          ⚠ {t('stockMismatch')}
        </p>
      )}
      {list.movements.length === 0 ? (
        <p className="text-slate-600">{t('noMovements')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm" data-testid="stock-history">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-2 py-2">{t('date')}</th>
                {!productId && <th className="px-2 py-2">{t('productName')}</th>}
                <th className="px-2 py-2">{t('details')}</th>
                <th className="px-2 py-2 text-right">{t('qtyChange')}</th>
                {productId && <th className="px-2 py-2 text-right">{t('stockAfter')}</th>}
                <th className="px-2 py-2">{t('by')}</th>
              </tr>
            </thead>
            <tbody>
              {list.movements.map((m) => (
                <tr key={m.id} className="border-t border-slate-100 align-top">
                  <td className="px-2 py-2 whitespace-nowrap">{formatBillDate(m.createdAt, language)}</td>
                  {!productId && (
                    <td className="px-2 py-2">
                      <Link to={`/products/${m.productId}`} className="text-brand hover:underline">
                        {m.productName}
                      </Link>
                    </td>
                  )}
                  <td className="px-2 py-2">
                    {movementLabel(t, m.type)} {reference(m)}
                    {m.note && <span className="block text-slate-600">{m.note}</span>}
                  </td>
                  <td
                    className={`px-2 py-2 text-right font-semibold tabular-nums ${m.quantity < 0 ? 'text-red-700' : 'text-green-700'}`}
                  >
                    {m.quantity > 0 ? '+' : ''}
                    {formatQuantity(m.quantity)} {t(`unit_${m.unit}` as TranslationKey)}
                  </td>
                  {productId && (
                    <td className="px-2 py-2 text-right tabular-nums">
                      {m.balanceAfter === null ? '' : formatQuantity(m.balanceAfter)}
                    </td>
                  )}
                  <td className="px-2 py-2">{m.createdByName ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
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
