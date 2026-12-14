import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ErrorMessage } from '../components/ErrorMessage';
import { ReturnSlipButton } from '../features/bills/BillActions';
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/translations';
import { api, ApiError } from '../services/api';
import type { RefundMethod, Sale, SaleReturn } from '../types';
import { WHOLE_UNITS } from '../utils/bill';
import { newKey } from '../utils/keys';
import { formatRupees, parseQuantity } from '../utils/money';
import { formatQuantity } from '../utils/receipt';

interface Returnable {
  productId: string;
  returnedQuantity: number;
  returnableQuantity: number;
}

interface Line {
  quantity: string;
  restock: boolean;
}

/** Goods brought back against a bill. */
export function ReturnPage() {
  const { id } = useParams();
  const { t } = useI18n();
  const [sale, setSale] = useState<Sale | null>(null);
  const [returnable, setReturnable] = useState<Returnable[]>([]);
  const [lines, setLines] = useState<Record<string, Line>>({});
  const [reason, setReason] = useState('');
  const [method, setMethod] = useState<RefundMethod>('cash');
  const [quote, setQuote] = useState<number | null>(null);
  const [key, setKey] = useState(newKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState<SaleReturn | null>(null);

  const load = () =>
    api<{ sale: Sale; returnable: Returnable[] }>(`/sales/${id}`)
      .then((res) => {
        setSale(res.sale);
        setReturnable(res.returnable ?? []);
        setLines(Object.fromEntries(res.sale.items.map((i) => [i.productId, { quantity: '', restock: true }])));
        // A bill with Udhar on it is normally settled by taking the amount off the Udhar.
        setMethod(res.sale.dueAmountPaise > 0 ? 'udhar' : (res.sale.payments[0]?.method ?? 'cash'));
      })
      .catch(setError);
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const chosen =
    sale?.items.flatMap((item) => {
      const line = lines[item.productId];
      const quantity = line ? parseQuantity(line.quantity) : null;
      return quantity && quantity > 0 ? [{ productId: item.productId, quantity, restock: line.restock }] : [];
    }) ?? [];
  const problems =
    sale?.items.filter((item) => {
      const text = lines[item.productId]?.quantity.trim();
      if (!text) return false;
      const q = parseQuantity(text);
      const left = returnable.find((r) => r.productId === item.productId)?.returnableQuantity ?? 0;
      return q === null || q > left || (WHOLE_UNITS.includes(item.unit) && !Number.isInteger(q));
    }) ?? [];
  const itemsKey = JSON.stringify(chosen);

  // The refund is always worked out by the server, from the saved bill.
  useEffect(() => {
    setQuote(null);
    if (!sale || chosen.length === 0 || problems.length) return;
    let live = true;
    const timer = setTimeout(() => {
      api<{ quote: { refundPaise: number } }>('/returns/quote', { method: 'POST', body: { saleId: sale.id, items: chosen } })
        .then(({ quote }) => live && setQuote(quote.refundPaise))
        .catch((e) => live && setError(e));
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey, problems.length, sale?.id]);

  if (!sale) return error ? <ErrorMessage error={error} /> : <p>{t('loading')}</p>;

  const canSave = chosen.length > 0 && problems.length === 0 && reason.trim().length >= 3 && quote !== null && !busy;

  async function save() {
    if (!canSave) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ return: SaleReturn }>('/returns', {
        method: 'POST',
        body: { idempotencyKey: key, saleId: sale!.id, items: chosen, reason: reason.trim(), refundMethod: method },
      });
      setSaved(res.return);
      setReason('');
      setKey(newKey());
      await load();
    } catch (e) {
      if (!(e instanceof ApiError && (e.code === 'NETWORK' || e.status >= 500))) setKey(newKey());
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const methods: RefundMethod[] = sale.customerId ? ['cash', 'upi', 'udhar'] : ['cash', 'upi'];
  const nothingLeft = returnable.every((r) => r.returnableQuantity === 0);

  return (
    <div className="space-y-4">
      <Link to={`/bills/${sale.id}`} className="inline-block font-medium text-brand hover:underline">
        ← {t('saleEntry')} {sale.billNumber}
      </Link>
      <h1 className="text-xl font-bold">
        {t('returnItems')} · <span className="font-mono">{sale.billNumber}</span>
      </h1>
      <p className="text-slate-600">
        {sale.customerName ?? t('walkIn')} · {t('payable')} {formatRupees(sale.grandTotalPaise)} · {t(sale.paymentMethod)}
        {sale.discountPercent > 0 && ` · ${t('discount')} ${sale.discountPercent}%`}
      </p>

      {saved && (
        <section role="status" className="card space-y-1 border-green-300 bg-green-50">
          <p className="text-lg font-bold text-green-800">
            ✓ {t('returnSaved')} <span className="font-mono">{saved.returnNumber}</span>
          </p>
          <p className="text-lg">
            {saved.refundMethod === 'udhar' ? t('takenOffUdhar') : t('refundToGive')}:{' '}
            <span className="font-bold tabular-nums">{formatRupees(saved.refundPaise)}</span>
            {saved.refundMethod !== 'udhar' && ` (${t(saved.refundMethod)})`}
          </p>
          <ReturnSlipButton returnId={saved.id} />
        </section>
      )}

      {nothingLeft ? (
        <p className="card text-slate-600">{t('allReturned')}</p>
      ) : (
        <div className="grid items-start gap-4 md:grid-cols-[1fr_20rem]">
          <div className="card overflow-x-auto p-0">
            <table className="w-full text-left">
              <thead className="bg-slate-50 text-sm text-slate-600">
                <tr>
                  <th className="px-3 py-2">{t('productName')}</th>
                  <th className="px-3 py-2 text-right">{t('canReturn')}</th>
                  <th className="px-3 py-2">{t('returnQty')}</th>
                  <th className="px-3 py-2">{t('putBack')}</th>
                </tr>
              </thead>
              <tbody>
                {sale.items.map((item) => {
                  const left = returnable.find((r) => r.productId === item.productId);
                  const line = lines[item.productId];
                  const unit = t(`unit_${item.unit}` as TranslationKey);
                  const bad = problems.includes(item);
                  return (
                    <tr key={item.productId} className="border-t border-slate-100 align-top">
                      <td className="px-3 py-2">
                        {item.name}
                        <span className="block text-sm text-slate-500">
                          {formatQuantity(item.quantity)} {unit} × {formatRupees(item.unitPricePaise)}
                          {left && left.returnedQuantity > 0 && ` · ${t('alreadyReturned')} ${formatQuantity(left.returnedQuantity)}`}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatQuantity(left?.returnableQuantity ?? 0)} {unit}
                      </td>
                      <td className="px-3 py-2">
                        <input
                          className={`input w-24 ${bad ? 'border-red-500' : ''}`}
                          inputMode="decimal"
                          aria-label={`${t('returnQty')} ${item.name}`}
                          disabled={!left?.returnableQuantity}
                          value={line?.quantity ?? ''}
                          onChange={(e) => setLines({ ...lines, [item.productId]: { ...line, quantity: e.target.value } })}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <label className="flex min-h-11 items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            className="size-5 accent-brand"
                            checked={line?.restock ?? true}
                            onChange={(e) => setLines({ ...lines, [item.productId]: { ...line, restock: e.target.checked } })}
                          />
                          {t('backInStock')}
                        </label>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {problems.length > 0 && <p className="px-3 py-2 text-sm text-red-700">{t('returnQtyProblem')}</p>}
          </div>

          <aside className="card space-y-4">
            <label className="block space-y-1">
              <span className="font-medium">{t('returnReason')}</span>
              <input className="input" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            <fieldset className="space-y-1">
              <legend className="font-medium">{t('refundHow')}</legend>
              {methods.map((m) => (
                <label key={m} className="flex min-h-11 items-center gap-2">
                  <input type="radio" name="refund" className="size-5 accent-brand" checked={method === m} onChange={() => setMethod(m)} />
                  {t(`refund_${m}` as TranslationKey)}
                </label>
              ))}
            </fieldset>
            {sale.dueAmountPaise > 0 && method !== 'udhar' && (
              <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm">{t('udharBillCashRefund')}</p>
            )}
            <p className="flex items-baseline justify-between">
              <span className="font-semibold">{method === 'udhar' ? t('takenOffUdhar') : t('refundToGive')}</span>
              <span className="text-2xl font-bold tabular-nums" data-testid="refund-amount">
                {quote === null ? '—' : formatRupees(quote)}
              </span>
            </p>
            {sale.discountPercent > 0 && <p className="text-sm text-slate-600">{t('refundAfterDiscount')}</p>}
            <ErrorMessage error={error} />
            <button type="button" className="btn w-full py-3 text-lg" disabled={!canSave} onClick={() => void save()}>
              {busy ? t('saving') : t('saveReturn')}
            </button>
          </aside>
        </div>
      )}
    </div>
  );
}
