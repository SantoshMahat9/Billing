import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ErrorMessage } from '../components/ErrorMessage';
import { ProductPicker } from '../features/inventory/ProductPicker';
import { movementLabel, StockHistory } from '../features/inventory/StockHistory';
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/translations';
import { api, ApiError } from '../services/api';
import { ADJUSTMENT_REASONS, type AdjustmentReason, type Product } from '../types';
import { WHOLE_UNITS } from '../utils/bill';
import { newKey } from '../utils/keys';
import { parseQuantity } from '../utils/money';
import { formatQuantity } from '../utils/receipt';

const ALWAYS_REMOVES: AdjustmentReason[] = ['damage', 'expiry', 'internal_use'];
const NEEDS_NOTE: AdjustmentReason[] = ['correction', 'other'];

/** Stock changes that are not a sale, purchase or return: damage, expiry, a count, a correction. */
export function AdjustStockPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const productId = params.get('product');
  const [product, setProduct] = useState<Product | null>(null);
  const [reason, setReason] = useState<AdjustmentReason>('damage');
  const [change, setChange] = useState<'add' | 'remove'>('remove');
  const [quantity, setQuantity] = useState('');
  const [note, setNote] = useState('');
  const [key, setKey] = useState(newKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!productId) {
      setProduct(null);
      return;
    }
    if (product?.id === productId) return;
    api<{ product: Product }>(`/products/${productId}`)
      .then(({ product }) => setProduct(product))
      .catch(setError);
  }, [productId, product?.id]);

  const pick = (p: Product) => {
    setProduct(p);
    setParams({ product: p.id });
    setDone(null);
    setError(null);
  };

  const counting = reason === 'stock_count';
  const removes = ALWAYS_REMOVES.includes(reason) || (!counting && change === 'remove');
  const amount = parseQuantity(quantity);
  const whole = product && WHOLE_UNITS.includes(product.unit);
  const amountOk = amount !== null && (counting ? amount >= 0 : amount > 0) && (!whole || Number.isInteger(amount));
  const noteOk = !NEEDS_NOTE.includes(reason) || note.trim().length >= 3;
  const stockAfter =
    product && amountOk
      ? counting
        ? amount!
        : Math.round((product.stock + (removes ? -amount! : amount!)) * 1000) / 1000
      : null;
  const canSave = product && amountOk && noteOk && stockAfter !== null && stockAfter >= 0 && !busy;
  const unit = product ? t(`unit_${product.unit}` as TranslationKey) : '';

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSave) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ stock: number; movement: { quantity: number } }>('/stock-adjustments', {
        method: 'POST',
        body: {
          idempotencyKey: key,
          productId: product!.id,
          reason,
          ...(counting ? { countedQuantity: amount } : { quantity: amount, change: removes ? 'remove' : 'add' }),
          note: note.trim(),
        },
      });
      setProduct({ ...product!, stock: res.stock });
      const delta = res.movement.quantity;
      setDone(
        `${movementLabel(t, reason)}: ${delta > 0 ? '+' : ''}${formatQuantity(delta)} ${unit}. ${t('stockNow')}: ${formatQuantity(res.stock)} ${unit}`,
      );
      setQuantity('');
      setNote('');
      setKey(newKey());
      setRefreshKey((n) => n + 1);
    } catch (e) {
      // A lost answer is retried with the same key, so it is never applied twice.
      if (!(e instanceof ApiError && (e.code === 'NETWORK' || e.status >= 500))) setKey(newKey());
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Link to="/stock?tab=movements" className="inline-block font-medium text-brand hover:underline">
        {t('backToStock')}
      </Link>
      <h1 className="text-xl font-bold">{t('adjustStock')}</h1>

      <div className="grid items-start gap-4 md:grid-cols-2">
        <div className="card">
          <ProductPicker onPick={pick} autoFocus={!productId} />
        </div>

        {product && (
          <form onSubmit={submit} className="card space-y-4">
            <div>
              <p className="text-lg font-semibold wrap-anywhere">{product.name}</p>
              <p className="text-slate-600">
                <span className="font-mono">{product.productCode}</span> · {t('stockNow')}:{' '}
                <span className="font-semibold tabular-nums" data-testid="current-stock">
                  {formatQuantity(product.stock)} {unit}
                </span>
              </p>
            </div>
            <label className="block space-y-1">
              <span className="font-medium">{t('reason')}</span>
              <select className="input" value={reason} onChange={(e) => setReason(e.target.value as AdjustmentReason)}>
                {ADJUSTMENT_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {movementLabel(t, r)}
                  </option>
                ))}
              </select>
            </label>
            {NEEDS_NOTE.includes(reason) && (
              <fieldset className="flex gap-4">
                <legend className="sr-only">{t('qtyChange')}</legend>
                {(['add', 'remove'] as const).map((c) => (
                  <label key={c} className="flex min-h-11 items-center gap-2">
                    <input type="radio" name="change" className="size-5 accent-brand" checked={change === c} onChange={() => setChange(c)} />
                    {t(c === 'add' ? 'addToStock' : 'removeFromStock')}
                  </label>
                ))}
              </fieldset>
            )}
            <label className="block space-y-1">
              <span className="font-medium">
                {counting ? t('countedQuantity') : removes ? t('quantityToRemove') : t('quantityToAdd')} ({unit})
              </span>
              <input
                className="input"
                inputMode="decimal"
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </label>
            {quantity && !amountOk && <p className="text-sm text-red-700">{whole ? t('wholeQuantity') : t('invalidQuantity')}</p>}
            {stockAfter !== null && (
              <p className={stockAfter < 0 ? 'font-semibold text-red-700' : ''}>
                {t('stockAfter')}: {formatQuantity(stockAfter)} {unit}
                {stockAfter < 0 && ` — ${t('notEnoughStock')}`}
              </p>
            )}
            <label className="block space-y-1">
              <span className="font-medium">
                {NEEDS_NOTE.includes(reason) ? t('whyRequired') : t('note')}
              </span>
              <input className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            {done && (
              <p role="status" className="rounded-md border border-green-300 bg-green-50 px-3 py-2 text-green-800">
                ✓ {done}
              </p>
            )}
            <ErrorMessage error={error} />
            <button className="btn" disabled={!canSave}>
              {busy ? t('saving') : t('saveAdjustment')}
            </button>
          </form>
        )}
      </div>

      {product && (
        <section className="card space-y-3">
          <h2 className="font-semibold">
            {t('stockHistory')}: {product.name}
          </h2>
          <StockHistory productId={product.id} refreshKey={refreshKey} />
        </section>
      )}
    </div>
  );
}
