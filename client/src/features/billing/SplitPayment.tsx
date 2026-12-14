import { useI18n } from '../../i18n';
import { formatRupees, paiseToInput } from '../../utils/money';
import type { Cart } from './useCart';

interface Props {
  total: number;
  cash: string;
  upi: string;
  upiReference: string;
  /** Parsed amounts: null when the box holds something that is not an amount. */
  cashPaise: number | null;
  upiPaise: number | null;
  restPaise: number | null;
  /** The chosen customer's Udhar now, or null for no (active) customer. */
  customerBalancePaise: number | null;
  /** Why the rest cannot go on Udhar, if it cannot. */
  udharProblem: string | null;
  onChange: (changes: Partial<Cart>) => void;
}

/**
 * One bill paid in parts: some cash, some UPI, and whatever is left as Udhar
 * for the chosen customer. The server checks the same rules again.
 */
export function SplitPayment(props: Props) {
  const { t } = useI18n();
  const { total, cashPaise, upiPaise, restPaise, customerBalancePaise, onChange } = props;
  const restOf = (other: number | null) => paiseToInput(Math.max(0, total - (other ?? 0)));

  const amountField = (
    label: string,
    value: string,
    parsed: number | null,
    key: 'splitCash' | 'splitUpi',
    restLabel: string,
    other: number | null,
  ) => (
    <div className="space-y-1">
      <label className="block space-y-1">
        <span className="font-medium">{label}</span>
        <input
          className="input tabular-nums"
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={parsed === null}
          value={value}
          onChange={(e) => onChange({ [key]: e.target.value })}
        />
      </label>
      <button type="button" className="text-sm text-brand underline" onClick={() => onChange({ [key]: restOf(other) })}>
        {restLabel}
      </button>
    </div>
  );

  return (
    <div className="space-y-3 rounded-md border border-slate-200 p-3" data-testid="split-payment">
      <div className="grid grid-cols-2 gap-2">
        {amountField(t('splitCash'), props.cash, cashPaise, 'splitCash', t('restInCash'), upiPaise)}
        {amountField(t('splitUpi'), props.upi, upiPaise, 'splitUpi', t('restByUpi'), cashPaise)}
      </div>
      {upiPaise !== null && upiPaise > 0 && (
        <label className="block space-y-1">
          <span className="font-medium">{t('upiReference')}</span>
          <input
            className="input font-mono"
            maxLength={50}
            autoComplete="off"
            value={props.upiReference}
            onChange={(e) => onChange({ upiReference: e.target.value })}
          />
        </label>
      )}

      {restPaise === null ? (
        <p role="alert" className="text-sm font-semibold text-red-700">
          ⚠ {t('invalidAmount')}
        </p>
      ) : restPaise < 0 ? (
        <p role="alert" className="text-sm font-semibold text-red-700">
          ⚠ {t('splitTooMuch')}
        </p>
      ) : (
        <>
          <p className="flex items-baseline justify-between tabular-nums">
            <span className="font-medium">{t('splitRest')}</span>
            <span className={`text-lg font-bold ${restPaise > 0 ? 'text-red-700' : ''}`} data-testid="split-rest">
              {formatRupees(restPaise)}
            </span>
          </p>
          {restPaise > 0 &&
            (props.udharProblem ? (
              <p role="alert" className="text-sm font-semibold text-red-700">
                ⚠ {props.udharProblem}
              </p>
            ) : customerBalancePaise === null ? (
              <p role="alert" className="text-sm font-semibold text-red-700">
                ⚠ {t('splitNeedsCustomer')}
              </p>
            ) : (
              <p className="tabular-nums">
                {t('udharAfter')}:{' '}
                <span className="font-bold text-red-700" data-testid="udhar-after">
                  {formatRupees(customerBalancePaise + restPaise)}
                </span>
              </p>
            ))}
        </>
      )}
    </div>
  );
}
