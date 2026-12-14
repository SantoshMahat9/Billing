import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ErrorMessage } from '../components/ErrorMessage';
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/translations';
import { api } from '../services/api';
import type { Purchase } from '../types';
import { formatRupees } from '../utils/money';
import { formatBillDate, formatQuantity } from '../utils/receipt';

/** One saved purchase. Purchases are not edited: a mistake is fixed with a stock adjustment. */
export function PurchasePage() {
  const { id } = useParams();
  const { t, language } = useI18n();
  const [purchase, setPurchase] = useState<Purchase | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    api<{ purchase: Purchase }>(`/purchases/${id}`)
      .then(({ purchase }) => setPurchase(purchase))
      .catch(setError);
  }, [id]);

  return (
    <div className="space-y-4">
      <Link to="/stock" className="inline-block font-medium text-brand hover:underline">
        {t('backToStock')}
      </Link>
      {!purchase ? (
        error ? <ErrorMessage error={error} /> : <p>{t('loading')}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h1 className="text-xl font-bold">
              {t('purchase')} <span className="font-mono">{purchase.purchaseNumber}</span>
            </h1>
            <p className="text-2xl font-bold tabular-nums">{formatRupees(purchase.totalPaise)}</p>
          </div>
          <div className="card space-y-1">
            <p>
              {t('date')}: {formatBillDate(purchase.createdAt, language)}
            </p>
            <p>
              {t('supplier')}:{' '}
              {purchase.supplierId ? (
                <Link to={`/stock/suppliers/${purchase.supplierId}`} className="text-brand hover:underline">
                  {purchase.supplierName}
                </Link>
              ) : (
                t('noSupplier')
              )}
            </p>
            {purchase.paidPaise === null ? (
              <p className="text-slate-600">{t('purchasePaymentUnknown')}</p>
            ) : (
              <p data-testid="purchase-paid">
                {t('paidAtPurchase')}: {formatRupees(purchase.paidPaise)}
                {purchase.paymentMethod && ` · ${t(purchase.paymentMethod)}`}
                {purchase.paymentReference && ` · ${purchase.paymentReference}`}
                {purchase.duePaise > 0 && ` · ${t('addedToOwed')}: ${formatRupees(purchase.duePaise)}`}
              </p>
            )}
            {purchase.supplierInvoiceNumber && (
              <p>
                {t('supplierBillNo')}: {purchase.supplierInvoiceNumber}
              </p>
            )}
            {purchase.note && (
              <p>
                {t('note')}: {purchase.note}
              </p>
            )}
            <p>
              {t('by')}: {purchase.createdByName}
            </p>
          </div>
          <div className="card overflow-x-auto p-0">
            <table className="w-full text-left">
              <thead className="bg-slate-50 text-sm text-slate-600">
                <tr>
                  <th className="px-3 py-2">{t('productName')}</th>
                  <th className="px-3 py-2 text-right">{t('qty')}</th>
                  <th className="px-3 py-2 text-right">{t('costEach')}</th>
                  <th className="px-3 py-2 text-right">{t('amount')}</th>
                </tr>
              </thead>
              <tbody>
                {purchase.items.map((item, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    <td className="px-3 py-2">
                      <Link to={`/products/${item.productId}`} className="text-brand hover:underline">
                        {item.name}
                      </Link>
                      <span className="block font-mono text-xs text-slate-500">{item.productCode}</span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatQuantity(item.quantity)} {t(`unit_${item.unit}` as TranslationKey)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatRupees(item.unitCostPaise)}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatRupees(item.lineTotalPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-sm text-slate-600">{t('purchaseNoEdit')}</p>
        </>
      )}
    </div>
  );
}
