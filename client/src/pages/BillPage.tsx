import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ErrorMessage } from '../components/ErrorMessage';
import { useSession } from '../features/auth/AuthContext';
import { BillActions, ReturnSlipButton } from '../features/bills/BillActions';
import { useShopSettings } from '../features/settings/shopSettings';
import { useI18n } from '../i18n';
import { api } from '../services/api';
import type { Sale, SaleReturnSummary } from '../types';
import { formatRupees } from '../utils/money';
import { paymentBreakdown } from '../utils/payments';
import { formatBillDate, receiptHtml } from '../utils/receipt';

/** One saved bill. Read only: reprinting or sharing never changes it or the stock. */
export function BillPage() {
  const { id } = useParams();
  const { can } = useSession();
  const { t, language } = useI18n();
  const shop = useShopSettings();
  const [sale, setSale] = useState<Sale | null>(null);
  const [returns, setReturns] = useState<SaleReturnSummary[]>([]);
  const [error, setError] = useState<unknown>(null);
  const preview = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    setSale(null);
    api<{ sale: Sale; returns: SaleReturnSummary[] }>(`/sales/${id}`)
      .then((res) => {
        setSale(res.sale);
        setReturns(res.returns);
      })
      .catch(setError);
  }, [id]);

  const back = can('sales:reprint') ? (
    <Link to="/bills" className="inline-block font-medium text-brand hover:underline">
      {t('backToBills')}
    </Link>
  ) : null;

  if (!sale) {
    return (
      <div className="space-y-4">
        {back}
        {error ? <ErrorMessage error={error} /> : <p>{t('loading')}</p>}
      </div>
    );
  }

  const fitPreview = () => {
    const doc = preview.current?.contentDocument;
    // The body, not the page: the page is never shorter than the frame itself.
    if (doc && preview.current) preview.current.style.height = `${Math.ceil(doc.body.getBoundingClientRect().height) + 4}px`;
  };

  return (
    <div className="space-y-4">
      {back}
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="text-xl font-bold">
          {t('saleEntry')} <span className="font-mono">{sale.billNumber}</span>
        </h1>
        <p className="text-2xl font-bold tabular-nums">{formatRupees(sale.grandTotalPaise)}</p>
      </div>
      <div className="card space-y-1">
        <p>
          {t('date')}: {formatBillDate(sale.createdAt, language)}
        </p>
        <p>
          {t('customer')}:{' '}
          {sale.customerId && can('customers:view') ? (
            <Link to={`/customers/${sale.customerId}`} className="font-medium text-brand hover:underline">
              {sale.customerName}
            </Link>
          ) : (
            (sale.customerName ?? t('walkIn'))
          )}
        </p>
        <p>
          {t('paymentMethod')}: {sale.paymentMethod === 'mixed' ? paymentBreakdown(sale, t) : t(sale.paymentMethod)}
          {sale.dueAmountPaise > 0 && (
            <>
              {' '}
              · {t('dueOnBill')}: <span className="font-semibold text-red-700">{formatRupees(sale.dueAmountPaise)}</span>
            </>
          )}
        </p>
        <p>
          {t('billedBy')}: {sale.createdByName}
        </p>
      </div>

      <BillActions sale={sale} />

      {(returns.length > 0 || can('returns:create')) && (
        <section className="card space-y-2" data-testid="bill-returns">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">{t('returns')}</h2>
            {can('returns:create') && sale.refundedPaise < sale.grandTotalPaise && (
              <Link to={`/bills/${sale.id}/return`} className="btn-secondary">
                {t('returnItems')}
              </Link>
            )}
          </div>
          {returns.length === 0 ? (
            <p className="text-slate-600">{t('noReturns')}</p>
          ) : (
            <ul className="space-y-1">
              {returns.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="font-mono">{r.returnNumber}</span> · {formatBillDate(r.createdAt, language)} ·{' '}
                    {r.refundMethod === 'udhar' ? t('takenOffUdhar') : `${t('refunded')} (${t(r.refundMethod)})`}:{' '}
                    <span className="font-semibold tabular-nums">{formatRupees(r.refundPaise)}</span>
                  </span>
                  {can('returns:create') && <ReturnSlipButton returnId={r.id} />}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {shop && (
        <section className="space-y-2">
          <h2 className="font-semibold">
            {t('receiptPreview')} ({shop.receiptWidthMm} mm)
          </h2>
          <iframe
            ref={preview}
            title={t('receiptPreview')}
            className="block rounded-md border border-slate-300 bg-white shadow-sm"
            style={{ width: `${shop.receiptWidthMm}mm`, maxWidth: '100%', height: '30rem' }}
            srcDoc={receiptHtml(sale, shop, t, language)}
            onLoad={fitPreview}
          />
        </section>
      )}
    </div>
  );
}
