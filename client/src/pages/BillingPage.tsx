import { useCallback, useEffect, useRef, useState } from 'react';
import { ErrorMessage } from '../components/ErrorMessage';
import { ScanBox } from '../components/ScanBox';
import { useSession } from '../features/auth/AuthContext';
import { CustomerPicker } from '../features/billing/CustomerPicker';
import { parseLineQuantity, useCart, type CartLine } from '../features/billing/useCart';
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/translations';
import { api, ApiError } from '../services/api';
import { BillActions, usePrintReceipt } from '../features/bills/BillActions';
import type { Customer, Product, Sale, ShopSettings } from '../types';
import { lineTotalPaise, WHOLE_UNITS } from '../utils/bill';
import { SplitPayment } from '../features/billing/SplitPayment';
import { paymentBreakdown } from '../utils/payments';
import { formatRoundOff, formatRupees } from '../utils/money';

interface SaleResult {
  sale: Sale;
  replayed: boolean;
  customerBalancePaise: number | null;
}

const AUTO_PRINT_KEY = 'puja.autoPrintReceipt';

type Notice =
  | { kind: 'unknown'; code: string }
  | { kind: 'inactive'; name: string }
  | { kind: 'billUpdated' }
  | { kind: 'networkRetry' };

// Codes the server returns when the bill on screen no longer matches the database.
const STALE_CART_ERRORS = [
  'PRICE_CHANGED',
  'INSUFFICIENT_STOCK',
  'PRODUCT_INACTIVE',
  'UNKNOWN_PRODUCT',
  'CUSTOMER_INACTIVE',
  'UNKNOWN_CUSTOMER',
  'CREDIT_LIMIT',
];

const focusScanBox = () => document.getElementById('scan-box')?.focus();
const wideScreen = () => window.matchMedia('(min-width: 768px)').matches;

/** A short low tone, so the cashier notices a failed scan without looking. */
function beep() {
  try {
    const audio = new AudioContext();
    const osc = audio.createOscillator();
    osc.frequency.value = 220;
    osc.connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + 0.25);
    osc.onended = () => void audio.close();
  } catch {
    // sound is optional
  }
}

export function BillingPage() {
  const { user, can } = useSession();
  const { t } = useI18n();
  const [maxDiscount, setMaxDiscount] = useState(0);
  const [roundBills, setRoundBills] = useState(false);
  const {
    cart,
    quantities,
    discountPercent,
    bill,
    cashReceivedPaise,
    splitCashPaise,
    splitUpiPaise,
    splitRestPaise,
    update,
    addProduct,
    setQuantity,
    removeLine,
    refreshProducts,
    clear,
  } = useCart(user.id, roundBills);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<SaleResult | null>(null);
  const [lastScanned, setLastScanned] = useState<string | null>(null);
  const canDiscount = can('discount:apply');
  const canGiveUdhar = can('udhar:give');
  const printReceipt = usePrintReceipt();
  // Chosen per computer: the counter PC has a receipt printer, a phone may not.
  const [autoPrint, setAutoPrint] = useState(() => localStorage.getItem(AUTO_PRINT_KEY) === '1');

  // Bring settings, prices and stock up to date, also for a bill left open earlier.
  const lineIds = cart.lines.map((l) => l.product.id).join(',');
  const lineIdsRef = useRef(lineIds);
  lineIdsRef.current = lineIds;
  const customerIdRef = useRef(cart.customer?.id);
  customerIdRef.current = cart.customer?.id;
  const refresh = useCallback(async () => {
    const { settings } = await api<{ settings: ShopSettings }>('/settings');
    setMaxDiscount(settings.maxDiscountPercent);
    setRoundBills(settings.roundBills);
    const customerId = customerIdRef.current;
    if (customerId) {
      const res = await api<{ customer: Customer }>(`/customers/${customerId}`);
      update({ customer: res.customer });
    }
    if (lineIdsRef.current) {
      const res = await api<{ products: Product[] }>(`/products?ids=${lineIdsRef.current}`);
      refreshProducts(res.products);
    }
  }, []);
  useEffect(() => {
    void refresh().catch(() => {});
  }, [refresh]);

  // Scanners type like a keyboard. If focus is on a button or tick box, send the keys to the scan box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const typesText =
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit'].includes(target.type));
      if (typesText || target.isContentEditable) return;
      // Space still presses the focused button or tick box.
      if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.altKey && !e.metaKey) focusScanBox();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function scan(code: string) {
    setNotice(null);
    setError(null);
    if (done) setDone(null);
    try {
      const { product } = await api<{ product: Product }>(
        `/products/lookup?code=${encodeURIComponent(code)}`,
      );
      if (!product.active) {
        beep();
        setNotice({ kind: 'inactive', name: product.name });
        return;
      }
      addProduct(product);
      setLastScanned(product.id);
    } catch (e) {
      beep();
      if (e instanceof ApiError && e.code === 'UNKNOWN_CODE') setNotice({ kind: 'unknown', code });
      else setError(e);
    }
  }

  const discountOk =
    discountPercent !== null && discountPercent <= maxDiscount && (canDiscount || discountPercent === 0);
  const cashOk =
    cart.method !== 'cash' ||
    cart.cashReceived.trim() === '' ||
    (cashReceivedPaise !== null && cashReceivedPaise >= bill.grandTotalPaise);
  const linesOk = cart.lines.every(
    (l, i) => quantities[i] !== null && l.product.active && quantities[i]! <= l.product.stock,
  );
  // What would go on Udhar with this bill, and whether it may.
  const newUdhar = cart.method === 'credit' ? bill.grandTotalPaise : cart.method === 'split' ? (splitRestPaise ?? 0) : 0;
  const limitPaise = cart.customer?.creditLimitPaise ?? null;
  const overLimit = cart.customer !== null && limitPaise !== null && cart.customer.balancePaise + newUdhar > limitPaise;
  const udharProblem =
    newUdhar <= 0
      ? null
      : !canGiveUdhar
        ? t('errorUDHAR_NOT_ALLOWED')
        : overLimit
          ? `${t('errorCREDIT_LIMIT')} ${t('udharLimit')}: ${formatRupees(limitPaise!)} · ${t('udharNow')}: ${formatRupees(cart.customer!.balancePaise)}`
          : null;
  const creditOk = cart.method !== 'credit' || (cart.customer !== null && cart.customer.active);
  // Split: the amounts must be valid and not more than the bill; any rest needs a customer for Udhar.
  const splitOk =
    cart.method !== 'split' ||
    (splitRestPaise !== null &&
      splitRestPaise >= 0 &&
      (splitRestPaise === 0 || (cart.customer !== null && cart.customer.active)));
  const canComplete = cart.lines.length > 0 && linesOk && discountOk && cashOk && creditOk && splitOk && !udharProblem && !busy;

  async function complete() {
    if (!canComplete) return;
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const res = await api<SaleResult>('/sales', {
        method: 'POST',
        body: {
          idempotencyKey: cart.key,
          ...(cart.customer && { customerId: cart.customer.id }),
          items: cart.lines.map((l) => ({ productId: l.product.id, quantity: parseLineQuantity(l) })),
          discountPercent,
          expectedGrandTotalPaise: bill.grandTotalPaise,
          payment:
            cart.method === 'cash'
              ? { method: 'cash', ...(cashReceivedPaise !== null && { cashReceivedPaise }) }
              : cart.method === 'upi'
                ? { method: 'upi', ...(cart.upiReference.trim() && { reference: cart.upiReference.trim() }) }
                : cart.method === 'split'
                  ? {
                      method: 'split',
                      cashPaise: splitCashPaise,
                      upiPaise: splitUpiPaise,
                      ...(cart.upiReference.trim() && splitUpiPaise! > 0 && { upiReference: cart.upiReference.trim() }),
                    }
                  : { method: 'credit' },
        },
      });
      setDone(res);
      clear();
      setLastScanned(null);
      if (autoPrint) printReceipt(res.sale).catch(setError);
    } catch (e) {
      if (e instanceof ApiError && STALE_CART_ERRORS.includes(e.code)) {
        await refresh().catch(() => {});
        setNotice({ kind: 'billUpdated' });
      } else if (e instanceof ApiError && (e.code === 'NETWORK' || e.status >= 500)) {
        setNotice({ kind: 'networkRetry' });
      } else {
        setError(e);
      }
    } finally {
      setBusy(false);
      focusScanBox();
    }
  }

  function clearBill() {
    if (cart.lines.length > 0 && !window.confirm(t('confirmClear'))) return;
    clear();
    setNotice(null);
    setError(null);
    focusScanBox();
  }

  const unit = (line: CartLine) => t(`unit_${line.product.unit}` as TranslationKey);

  return (
    <div className="space-y-4">
      {done && (
        <section role="status" className="card space-y-2 border-green-300 bg-green-50">
          <p className="text-lg font-bold text-green-800">✓ {t('saleDone')}</p>
          {done.replayed && <p className="text-green-900">{t('alreadySaved')}</p>}
          <p>
            {t('billNumber')}: <span className="font-mono font-semibold">{done.sale.billNumber}</span> ·{' '}
            {t('items')}: {done.sale.items.length}
          </p>
          <p className="text-2xl font-bold tabular-nums">
            {formatRupees(done.sale.grandTotalPaise)}{' '}
            <span className="text-base font-semibold">· {t(done.sale.paymentMethod)}</span>
          </p>
          {done.sale.paymentMethod === 'mixed' && <p data-testid="done-breakdown">{paymentBreakdown(done.sale, t)}</p>}
          {done.sale.customerName && (
            <p className="text-lg">
              {done.sale.customerName}
              {done.customerBalancePaise !== null && (
                <>
                  {' '}
                  · {t('udharNow')}:{' '}
                  <span className="font-bold tabular-nums">{formatRupees(done.customerBalancePaise)}</span>
                </>
              )}
            </p>
          )}
          {done.sale.changePaise !== null && (
            <p className="text-lg">
              {t('changeToReturn')}:{' '}
              <span className="font-bold tabular-nums">{formatRupees(done.sale.changePaise)}</span>
            </p>
          )}
          <BillActions sale={done.sale} />
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setDone(null);
              focusScanBox();
            }}
          >
            {t('newBill')}
          </button>
        </section>
      )}

      <div className="grid items-start gap-4 md:grid-cols-[1fr_20rem]">
        <section className="space-y-4">
          <div className="card space-y-3">
            <ScanBox onScan={(code) => void scan(code)} autoFocus={wideScreen()} />
            {notice?.kind === 'unknown' && (
              <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2">
                ⚠ {t('unknownCode')} <span className="font-mono font-semibold">{notice.code}</span>
              </p>
            )}
            {notice?.kind === 'inactive' && (
              <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2">
                ⚠ {t('productDeactivatedScan')} <span className="font-semibold wrap-anywhere">{notice.name}</span>
              </p>
            )}
          </div>

          <div className="card p-0">
            {cart.lines.length === 0 ? (
              <p className="p-5 text-slate-600">{t('cartEmpty')}</p>
            ) : (
              <ul className="divide-y divide-slate-200">
                {cart.lines.map((line, i) => {
                  const qty = quantities[i];
                  const short = qty !== null && qty > line.product.stock;
                  const step = (delta: number) => {
                    const next = Math.max(1, Math.round(((qty ?? 0) + delta) * 1000) / 1000);
                    setQuantity(line.product.id, String(next));
                  };
                  return (
                    <li
                      key={line.product.id}
                      className={`flex flex-wrap items-center gap-3 p-3 ${
                        lastScanned === line.product.id ? 'bg-amber-50' : ''
                      }`}
                    >
                      <div className="min-w-0 flex-1 basis-40">
                        <p className="font-semibold wrap-anywhere">{line.product.name}</p>
                        <p className="text-sm text-slate-600 tabular-nums">
                          <span className="font-mono">{line.product.productCode}</span> ·{' '}
                          {formatRupees(line.product.sellingPricePaise)} / {unit(line)}
                        </p>
                        {!line.product.active && (
                          <p className="text-sm font-semibold text-red-700">⚠ {t('productInactive')}</p>
                        )}
                        {short && (
                          <p className="text-sm font-semibold text-red-700">
                            ⚠ {t('inStock')}: {line.product.stock} {unit(line)}
                          </p>
                        )}
                        {qty === null && (
                          <p className="text-sm font-semibold text-red-700">
                            ⚠ {t('invalidQuantity')}
                            {WHOLE_UNITS.includes(line.product.unit) &&
                              ` (${t('wholeQuantity')})`}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          className="btn-secondary px-3"
                          aria-label={`${t('decrease')}: ${line.product.name}`}
                          onClick={() => step(-1)}
                        >
                          −
                        </button>
                        <input
                          className="input w-20 text-center tabular-nums"
                          inputMode="decimal"
                          aria-label={`${t('qty')}: ${line.product.name}`}
                          aria-invalid={qty === null || short}
                          value={line.quantity}
                          onChange={(e) => setQuantity(line.product.id, e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && focusScanBox()}
                        />
                        <button
                          type="button"
                          className="btn-secondary px-3"
                          aria-label={`${t('increase')}: ${line.product.name}`}
                          onClick={() => step(1)}
                        >
                          +
                        </button>
                      </div>
                      <p className="w-24 text-right font-semibold tabular-nums">
                        {qty === null
                          ? '—'
                          : formatRupees(lineTotalPaise(Math.round(qty * 1000), line.product.sellingPricePaise))}
                      </p>
                      <button
                        type="button"
                        className="btn-secondary px-3"
                        aria-label={`${t('remove')}: ${line.product.name}`}
                        onClick={() => {
                          removeLine(line.product.id);
                          focusScanBox();
                        }}
                      >
                        ✕
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        <aside className="card space-y-4 md:sticky md:top-4">
          <CustomerPicker customer={cart.customer} onChange={(customer) => update({ customer })} />
          {cart.customer && !cart.customer.active && (
            <p role="alert" className="text-sm font-semibold text-red-700">
              ⚠ {t('errorCUSTOMER_INACTIVE')}
            </p>
          )}

          <dl className="space-y-2 tabular-nums">
            <div className="flex justify-between">
              <dt>{t('subtotal')}</dt>
              <dd className="font-semibold">{formatRupees(bill.subtotalPaise)}</dd>
            </div>
          </dl>

          <label className="block space-y-1">
            <span className="font-medium">{t('discountPercent')}</span>
            <input
              className="input tabular-nums"
              inputMode="decimal"
              placeholder="0"
              disabled={!canDiscount}
              aria-invalid={!discountOk}
              value={cart.discount}
              onChange={(e) => update({ discount: e.target.value })}
            />
            <span className="block text-sm text-slate-600">
              {canDiscount ? `${t('maximum')}: ${maxDiscount}%` : t('discountNotAllowed')}
            </span>
            {!discountOk && (
              <span role="alert" className="block text-sm font-semibold text-red-700">
                ⚠ {t('invalidDiscount')} {maxDiscount}%
              </span>
            )}
          </label>

          <dl className="space-y-2 border-t border-slate-200 pt-3 tabular-nums">
            <div className="flex justify-between">
              <dt>{t('discountAmount')}</dt>
              <dd className="font-semibold">− {formatRupees(bill.discountAmountPaise)}</dd>
            </div>
            {bill.roundOffPaise !== 0 && (
              <div className="flex justify-between">
                <dt>{t('roundOff')}</dt>
                <dd className="font-semibold" data-testid="round-off">
                  {formatRoundOff(bill.roundOffPaise)}
                </dd>
              </div>
            )}
            <div className="flex items-baseline justify-between">
              <dt className="text-lg font-bold">{t('payable')}</dt>
              <dd className="text-2xl font-bold text-brand" data-testid="payable">
                {formatRupees(bill.grandTotalPaise)}
              </dd>
            </div>
          </dl>

          <fieldset className="space-y-2">
            <legend className="font-medium">{t('paymentMethod')}</legend>
            <div className="grid grid-cols-2 gap-2">
              {(['cash', 'upi', 'credit', 'split'] as const)
                .filter((method) => method !== 'credit' || canGiveUdhar || cart.method === 'credit')
                .map((method) => (
                <label
                  key={method}
                  className={`flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-md border font-semibold ${
                    cart.method === method ? 'border-brand bg-brand text-white' : 'border-slate-300'
                  }`}
                >
                  <input
                    type="radio"
                    name="method"
                    className="sr-only"
                    checked={cart.method === method}
                    onChange={() => update({ method })}
                  />
                  {cart.method === method && '✓ '}
                  {t(method === 'split' ? 'mixed' : method)}
                </label>
              ))}
            </div>
          </fieldset>

          {cart.method === 'cash' ? (
            <label className="block space-y-1">
              <span className="font-medium">{t('cashReceived')}</span>
              <input
                className="input tabular-nums"
                inputMode="decimal"
                aria-invalid={!cashOk}
                value={cart.cashReceived}
                onChange={(e) => update({ cashReceived: e.target.value })}
              />
              {!cashOk && (
                <span role="alert" className="block text-sm font-semibold text-red-700">
                  ⚠ {t('cashTooLow')}
                </span>
              )}
              {cashOk && cashReceivedPaise !== null && bill.grandTotalPaise > 0 && (
                <span className="block text-lg tabular-nums">
                  {t('changeToReturn')}:{' '}
                  <span className="font-bold">{formatRupees(cashReceivedPaise - bill.grandTotalPaise)}</span>
                </span>
              )}
            </label>
          ) : cart.method === 'split' ? (
            <SplitPayment
              total={bill.grandTotalPaise}
              cash={cart.splitCash}
              upi={cart.splitUpi}
              upiReference={cart.upiReference}
              cashPaise={splitCashPaise}
              upiPaise={splitUpiPaise}
              restPaise={splitRestPaise}
              customerBalancePaise={cart.customer?.active ? cart.customer.balancePaise : null}
              udharProblem={udharProblem}
              onChange={update}
            />
          ) : cart.method === 'credit' ? (
            udharProblem ? (
              <p role="alert" className="text-sm font-semibold text-red-700">
                ⚠ {udharProblem}
              </p>
            ) : cart.customer ? (
              <p className="tabular-nums">
                {t('udharAfter')}:{' '}
                <span className="text-lg font-bold text-red-700" data-testid="udhar-after">
                  {formatRupees(cart.customer.balancePaise + bill.grandTotalPaise)}
                </span>
              </p>
            ) : (
              <p role="alert" className="text-sm font-semibold text-red-700">
                ⚠ {t('creditNeedsCustomer')}
              </p>
            )
          ) : (
            <label className="block space-y-1">
              <span className="font-medium">{t('upiReference')}</span>
              <input
                className="input font-mono"
                maxLength={50}
                autoComplete="off"
                value={cart.upiReference}
                onChange={(e) => update({ upiReference: e.target.value })}
              />
            </label>
          )}

          {notice?.kind === 'billUpdated' && (
            <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2">
              ⚠ {t('billUpdated')}
            </p>
          )}
          {notice?.kind === 'networkRetry' && (
            <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2">
              ⚠ {t('networkRetry')}
            </p>
          )}
          <ErrorMessage error={error} />

          <button type="button" className="btn w-full py-3 text-lg" disabled={!canComplete} onClick={() => void complete()}>
            {busy ? t('completing') : t('completeSale')}
          </button>
          <button type="button" className="btn-secondary w-full" disabled={busy} onClick={clearBill}>
            {t('clearBill')}
          </button>
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input
              type="checkbox"
              className="size-5 accent-brand"
              checked={autoPrint}
              onChange={(e) => {
                setAutoPrint(e.target.checked);
                localStorage.setItem(AUTO_PRINT_KEY, e.target.checked ? '1' : '0');
              }}
            />
            {t('autoPrint')}
          </label>
        </aside>
      </div>
    </div>
  );
}
