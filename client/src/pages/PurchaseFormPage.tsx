import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ErrorMessage } from '../components/ErrorMessage';
import { ProductPicker } from '../features/inventory/ProductPicker';
import { emptyPurchasePayment, PurchasePayment, readPurchasePayment } from '../features/suppliers/PurchasePayment';
import { SupplierForm } from '../features/suppliers/SupplierForm';
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/translations';
import { api, ApiError } from '../services/api';
import type { Product, Purchase, Supplier } from '../types';
import { lineTotalPaise, WHOLE_UNITS } from '../utils/bill';
import { newKey } from '../utils/keys';
import { formatRupees, paiseToInput, parseQuantity, parseRupees } from '../utils/money';

interface Line {
  product: Product;
  quantity: string;
  cost: string;
}

const parseLine = (line: Line) => {
  const quantity = parseQuantity(line.quantity);
  const costPaise = parseRupees(line.cost);
  const quantityOk =
    quantity !== null && quantity > 0 && (!WHOLE_UNITS.includes(line.product.unit) || Number.isInteger(quantity));
  return { quantity: quantityOk ? quantity : null, costPaise };
};

/** Goods bought: stock goes up by what is entered here. */
export function PurchaseFormPage() {
  const { t } = useI18n();
  const [key, setKey] = useState(newKey);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierId, setSupplierId] = useState('');
  const [addingSupplier, setAddingSupplier] = useState(false);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [payment, setPayment] = useState(emptyPurchasePayment);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [retry, setRetry] = useState(false);
  const [saved, setSaved] = useState<Purchase | null>(null);

  const loadSuppliers = useCallback(() => {
    api<{ suppliers: Supplier[] }>('/suppliers')
      .then(({ suppliers }) => setSuppliers(suppliers))
      .catch(setError);
  }, []);
  useEffect(loadSuppliers, [loadSuppliers]);
  const supplier = suppliers.find((s) => s.id === supplierId);

  const add = (product: Product) => {
    setSaved(null);
    setLines((current) => {
      const index = current.findIndex((l) => l.product.id === product.id);
      if (index === -1) {
        return [...current, { product, quantity: '1', cost: paiseToInput(product.purchasePricePaise ?? 0) }];
      }
      // Scanning the same product again adds one more.
      const quantity = parseQuantity(current[index].quantity);
      return current.map((l, i) => (i === index && quantity !== null ? { ...l, quantity: String(quantity + 1) } : l));
    });
  };
  const change = (index: number, changes: Partial<Line>) =>
    setLines(lines.map((l, i) => (i === index ? { ...l, ...changes } : l)));

  const parsed = lines.map(parseLine);
  const totalPaise = parsed.reduce(
    (sum, p) => sum + (p.quantity !== null && p.costPaise !== null ? lineTotalPaise(Math.round(p.quantity * 1000), p.costPaise) : 0),
    0,
  );
  const paying = readPurchasePayment(payment, totalPaise, supplierId !== '');
  const allOk = lines.length > 0 && parsed.every((p) => p.quantity !== null && p.costPaise !== null) && paying.ok;

  async function save() {
    if (!allOk || busy) return;
    setBusy(true);
    setError(null);
    setRetry(false);
    try {
      const { purchase } = await api<{ purchase: Purchase }>('/purchases', {
        method: 'POST',
        body: {
          idempotencyKey: key,
          ...(supplierId && { supplierId }),
          supplierInvoiceNumber: invoiceNumber.trim(),
          note: note.trim(),
          items: lines.map((l, i) => ({
            productId: l.product.id,
            quantity: parsed[i].quantity,
            unitCostPaise: parsed[i].costPaise,
          })),
          payment: {
            paidPaise: paying.paidPaise,
            ...(paying.paidPaise && {
              method: payment.method,
              ...(payment.method !== 'cash' && payment.reference.trim() && { reference: payment.reference.trim() }),
            }),
          },
        },
      });
      setSaved(purchase);
      setLines([]);
      setInvoiceNumber('');
      setNote('');
      setPayment(emptyPurchasePayment);
      setKey(newKey());
      loadSuppliers(); // what is owed has changed
    } catch (e) {
      // The same key is sent again on retry, so the purchase cannot be saved twice.
      if (e instanceof ApiError && (e.code === 'NETWORK' || e.status >= 500)) setRetry(true);
      else setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Link to="/stock" className="inline-block font-medium text-brand hover:underline">
        {t('backToStock')}
      </Link>
      <h1 className="text-xl font-bold">{t('newPurchase')}</h1>

      {saved && (
        <section role="status" className="card space-y-1 border-green-300 bg-green-50">
          <p className="text-lg font-bold text-green-800">✓ {t('purchaseSaved')}</p>
          <p>
            <Link to={`/stock/purchases/${saved.id}`} className="font-mono font-semibold text-brand hover:underline">
              {saved.purchaseNumber}
            </Link>{' '}
            · {saved.items.length} {t('items').toLowerCase()} · {formatRupees(saved.totalPaise)}
          </p>
          <p className="text-sm text-green-900">{t('stockAdded')}</p>
          {saved.duePaise > 0 && (
            <p data-testid="saved-due">
              {t('leftToPay')}: <span className="font-semibold">{formatRupees(saved.duePaise)}</span> ·{' '}
              <Link to={`/stock/suppliers/${saved.supplierId}`} className="font-medium text-brand hover:underline">
                {saved.supplierName}
              </Link>
            </p>
          )}
        </section>
      )}

      <div className="grid items-start gap-4 md:grid-cols-[1fr_20rem]">
        <section className="space-y-4">
          <div className="card">
            <ProductPicker onPick={add} autoFocus />
          </div>
          {lines.length === 0 ? (
            <p className="card text-slate-600">{t('purchaseEmpty')}</p>
          ) : (
            <div className="card overflow-x-auto p-0">
              <table className="w-full text-left">
                <thead className="bg-slate-50 text-sm text-slate-600">
                  <tr>
                    <th className="px-3 py-2">{t('productName')}</th>
                    <th className="px-3 py-2">{t('qty')}</th>
                    <th className="px-3 py-2">{t('costEach')}</th>
                    <th className="px-3 py-2 text-right">{t('amount')}</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, i) => (
                    <tr key={line.product.id} className="border-t border-slate-100 align-top">
                      <td className="px-3 py-2">
                        {line.product.name}
                        <span className="block font-mono text-xs text-slate-500">
                          {line.product.productCode} · {t('inStock')}: {line.product.stock}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <input
                          className={`input w-24 ${parsed[i].quantity === null ? 'border-red-500' : ''}`}
                          inputMode="decimal"
                          aria-label={`${t('qty')} ${line.product.name}`}
                          value={line.quantity}
                          onChange={(e) => change(i, { quantity: e.target.value })}
                        />
                        <span className="text-xs text-slate-500">{t(`unit_${line.product.unit}` as TranslationKey)}</span>
                      </td>
                      <td className="px-3 py-2">
                        <input
                          className={`input w-28 ${parsed[i].costPaise === null ? 'border-red-500' : ''}`}
                          inputMode="decimal"
                          aria-label={`${t('costEach')} ${line.product.name}`}
                          value={line.cost}
                          onChange={(e) => change(i, { cost: e.target.value })}
                        />
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {parsed[i].quantity !== null && parsed[i].costPaise !== null
                          ? formatRupees(lineTotalPaise(Math.round(parsed[i].quantity! * 1000), parsed[i].costPaise!))
                          : '—'}
                      </td>
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          className="btn-secondary px-3"
                          aria-label={`${t('remove')} ${line.product.name}`}
                          onClick={() => setLines(lines.filter((_, j) => j !== i))}
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <aside className="card space-y-4">
          <label className="block space-y-1">
            <span className="font-medium">{t('supplier')}</span>
            <select className="input" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">{t('noSupplier')}</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            {supplier && supplier.balancePaise > 0 && (
              <span className="block text-sm text-slate-700 tabular-nums">
                {t('weOwe')}: {formatRupees(supplier.balancePaise)}
              </span>
            )}
          </label>
          {addingSupplier ? (
            <SupplierForm
              compact
              onCancel={() => setAddingSupplier(false)}
              onSaved={(supplier) => {
                setSuppliers([...suppliers, supplier].sort((a, b) => a.name.localeCompare(b.name)));
                setSupplierId(supplier.id);
                setAddingSupplier(false);
              }}
            />
          ) : (
            <button type="button" className="btn-secondary w-full" onClick={() => setAddingSupplier(true)}>
              {t('newSupplier')}
            </button>
          )}
          <label className="block space-y-1">
            <span className="font-medium">{t('supplierBillNo')}</span>
            <input className="input" maxLength={40} value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="font-medium">{t('note')}</span>
            <input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <p className="flex items-baseline justify-between text-lg">
            <span className="font-semibold">{t('total')}</span>
            <span className="text-2xl font-bold tabular-nums" data-testid="purchase-total">
              {formatRupees(totalPaise)}
            </span>
          </p>
          <PurchasePayment state={payment} onChange={setPayment} totalPaise={totalPaise} hasSupplier={supplierId !== ''} />
          <p className="text-sm text-slate-600">{t('purchasePriceNote')}</p>
          {retry && (
            <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2">
              ⚠ {t('purchaseRetry')}
            </p>
          )}
          <ErrorMessage error={error} />
          <button type="button" className="btn w-full py-3 text-lg" disabled={!allOk || busy} onClick={() => void save()}>
            {busy ? t('saving') : t('savePurchase')}
          </button>
        </aside>
      </div>
    </div>
  );
}
