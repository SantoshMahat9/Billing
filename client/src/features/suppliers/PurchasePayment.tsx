import { useI18n } from '../../i18n';
import { SUPPLIER_PAY_METHODS, type SupplierPayMethod } from '../../types';
import { formatRupees, parseRupees } from '../../utils/money';

/** null until chosen: nothing is taken as paid, or as owed, by accident. */
export interface PurchasePaymentState {
  mode: 'full' | 'part' | 'later' | null;
  amount: string;
  method: SupplierPayMethod;
  reference: string;
}

export const emptyPurchasePayment: PurchasePaymentState = { mode: null, amount: '', method: 'cash', reference: '' };

/** What is paid now and what stays owed. `ok` only when it can be saved. */
export function readPurchasePayment(state: PurchasePaymentState, totalPaise: number, hasSupplier: boolean) {
  const typed = parseRupees(state.amount);
  const paidPaise = state.mode === 'full' ? totalPaise : state.mode === 'later' ? 0 : state.mode === 'part' ? typed : null;
  const duePaise = paidPaise === null ? null : totalPaise - paidPaise;
  const needsSupplier = !hasSupplier && (state.mode === 'later' || state.mode === 'part');
  return {
    paidPaise,
    duePaise,
    needsSupplier,
    tooMuch: duePaise !== null && duePaise < 0,
    ok: duePaise !== null && duePaise >= 0 && !needsSupplier,
  };
}

export function PayMethodButtons({ value, onChange }: { value: SupplierPayMethod; onChange: (m: SupplierPayMethod) => void }) {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t('paymentMethod')}>
      {SUPPLIER_PAY_METHODS.map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={value === m}
          className={`${value === m ? 'btn' : 'btn-secondary'} px-1`}
          onClick={() => onChange(m)}
        >
          {value === m && '✓ '}
          {t(m)}
        </button>
      ))}
    </div>
  );
}

export function PurchasePayment({
  state,
  onChange,
  totalPaise,
  hasSupplier,
}: {
  state: PurchasePaymentState;
  onChange: (state: PurchasePaymentState) => void;
  totalPaise: number;
  hasSupplier: boolean;
}) {
  const { t } = useI18n();
  const change = (changes: Partial<PurchasePaymentState>) => onChange({ ...state, ...changes });
  const { paidPaise, duePaise, needsSupplier, tooMuch } = readPurchasePayment(state, totalPaise, hasSupplier);
  const modes = [
    ['full', t('payFull')],
    ['part', t('payPart')],
    ['later', t('payLater')],
  ] as const;

  return (
    <div className="space-y-3" data-testid="purchase-payment">
      <div className="space-y-1">
        <p className="font-medium">{t('paidSupplier')}</p>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t('paidSupplier')}>
          {modes.map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={state.mode === mode}
              className={`${state.mode === mode ? 'btn' : 'btn-secondary'} px-1 text-sm`}
              onClick={() => change({ mode })}
            >
              {state.mode === mode && '✓ '}
              {label}
            </button>
          ))}
        </div>
      </div>
      {state.mode === null && <p className="text-sm text-slate-600">{t('choosePaid')}</p>}
      {state.mode === 'part' && (
        <label className="block space-y-1">
          <span className="font-medium">{t('paidNow')}</span>
          <input
            className="input tabular-nums"
            inputMode="decimal"
            aria-invalid={state.amount !== '' && (paidPaise === null || tooMuch)}
            value={state.amount}
            onChange={(e) => change({ amount: e.target.value })}
          />
          {state.amount !== '' && paidPaise === null && (
            <span role="alert" className="block text-sm text-red-700">
              ⚠ {t('invalidAmount')}
            </span>
          )}
          {tooMuch && (
            <span role="alert" className="block text-sm text-red-700">
              ⚠ {t('errorPURCHASE_OVERPAID')}
            </span>
          )}
        </label>
      )}
      {(state.mode === 'full' || state.mode === 'part') && (
        <>
          <PayMethodButtons value={state.method} onChange={(method) => change({ method })} />
          {state.method !== 'cash' && (
            <label className="block space-y-1">
              <span className="font-medium">{t('reference')}</span>
              <input
                className="input font-mono"
                maxLength={50}
                value={state.reference}
                onChange={(e) => change({ reference: e.target.value })}
              />
            </label>
          )}
        </>
      )}
      {duePaise !== null && duePaise > 0 && (
        <p className="flex items-baseline justify-between">
          <span>{t('leftToPay')}</span>
          <span className="text-lg font-bold text-red-700 tabular-nums" data-testid="purchase-due">
            {formatRupees(duePaise)}
          </span>
        </p>
      )}
      {needsSupplier && (
        <p role="alert" className="text-sm font-medium text-red-700">
          ⚠ {t('errorSUPPLIER_REQUIRED')}
        </p>
      )}
    </div>
  );
}
