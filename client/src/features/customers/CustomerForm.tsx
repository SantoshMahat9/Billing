import { useState, type FormEvent } from 'react';
import { ErrorMessage } from '../../components/ErrorMessage';
import { useI18n } from '../../i18n';
import { api } from '../../services/api';
import type { Customer } from '../../types';
import { paiseToInput, parseRupees } from '../../utils/money';
import { useSession } from '../auth/AuthContext';

interface Props {
  /** Omit to add a new customer. */
  customer?: Customer;
  onSaved: (customer: Customer) => void;
  onCancel?: () => void;
  /** Just name and phone, for quick adding at the billing counter. */
  compact?: boolean;
}

export function CustomerForm({ customer, onSaved, onCancel, compact }: Props) {
  const { can } = useSession();
  const { t } = useI18n();
  const isNew = !customer;
  const [form, setForm] = useState({
    name: customer?.name ?? '',
    phone: customer?.phone ?? '',
    sameAsPhone: !customer || !customer.whatsappNumber || customer.whatsappNumber === customer.phone,
    whatsappNumber: customer?.whatsappNumber ?? '',
    whatsappOptIn: customer?.whatsappOptIn ?? false,
    address: customer?.address ?? '',
    openingBalance: '',
    creditLimit: customer?.creditLimitPaise == null ? '' : customer.creditLimitPaise === 0 ? '0' : paiseToInput(customer.creditLimitPaise),
    active: customer?.active ?? true,
  });
  const [amountProblem, setAmountProblem] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const canSetOpening = isNew && !compact && can('payments:collect');
  const canSetLimit = !compact && can('payments:collect');
  // Blank means no limit.
  const limitPaise = form.creditLimit.trim() === '' ? null : parseRupees(form.creditLimit);
  const limitProblem = form.creditLimit.trim() !== '' && limitPaise === null;

  const update = (changes: Partial<typeof form>) => {
    setForm({ ...form, ...changes });
    setSaved(false);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    const opening = form.openingBalance.trim() === '' ? 0 : parseRupees(form.openingBalance);
    setAmountProblem(opening === null);
    if (opening === null || limitProblem) return;

    const body = {
      name: form.name,
      phone: form.phone,
      whatsappNumber: form.sameAsPhone ? form.phone : form.whatsappNumber,
      whatsappOptIn: form.whatsappOptIn,
      address: form.address,
      ...(canSetLimit && { creditLimitPaise: limitPaise }),
      ...(isNew ? canSetOpening && { openingBalancePaise: opening } : { active: form.active }),
    };
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ customer: Customer }>(isNew ? '/customers' : `/customers/${customer.id}`, {
        method: isNew ? 'POST' : 'PATCH',
        body,
      });
      setSaved(!isNew);
      onSaved(res.customer);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const text = (key: 'name' | 'phone' | 'whatsappNumber' | 'address', label: Parameters<typeof t>[0], extra = {}) => (
    <label className="block space-y-1">
      <span className="font-medium">{t(label)}</span>
      <input
        className="input"
        value={form[key]}
        onChange={(e) => update({ [key]: e.target.value })}
        {...extra}
      />
    </label>
  );

  return (
    <form onSubmit={submit} className="space-y-4">
      {text('name', 'customerName', { required: true, maxLength: 100, autoFocus: compact })}
      {text('phone', 'phone', { type: 'tel', inputMode: 'tel', maxLength: 20 })}

      {!compact && (
        <>
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="size-5 accent-brand"
              checked={form.sameAsPhone}
              onChange={(e) => update({ sameAsPhone: e.target.checked })}
            />
            <span>
              {t('whatsappNumber')}: {t('sameAsPhone')}
            </span>
          </label>
          {!form.sameAsPhone && text('whatsappNumber', 'whatsappNumber', { type: 'tel', inputMode: 'tel', maxLength: 20 })}
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="size-5 accent-brand"
              checked={form.whatsappOptIn}
              onChange={(e) => update({ whatsappOptIn: e.target.checked })}
            />
            <span>{t('whatsappOptIn')}</span>
          </label>
          {customer?.whatsappOptIn && customer.whatsappOptInAt && (
            <p className="text-sm text-slate-600">
              {t('optInRecorded')} {new Date(customer.whatsappOptInAt).toLocaleString('en-IN')}
            </p>
          )}
          {text('address', 'address', { maxLength: 300 })}
        </>
      )}

      {canSetOpening && (
        <label className="block space-y-1">
          <span className="font-medium">{t('openingBalance')}</span>
          <input
            className="input tabular-nums"
            inputMode="decimal"
            placeholder="0"
            aria-invalid={amountProblem}
            value={form.openingBalance}
            onChange={(e) => update({ openingBalance: e.target.value })}
          />
          <span className="block text-sm text-slate-600">{t('openingBalanceHint')}</span>
          {amountProblem && (
            <span role="alert" className="block text-sm text-red-700">
              ⚠ {t('invalidAmount')}
            </span>
          )}
        </label>
      )}
      {canSetLimit && (
        <label className="block space-y-1">
          <span className="font-medium">{t('udharLimit')} (₹)</span>
          <input
            className="input tabular-nums"
            inputMode="decimal"
            aria-invalid={limitProblem}
            value={form.creditLimit}
            onChange={(e) => update({ creditLimit: e.target.value })}
          />
          <span className="block text-sm text-slate-600">{t('udharLimitHint')}</span>
          {limitProblem && (
            <span role="alert" className="block text-sm text-red-700">
              ⚠ {t('invalidAmount')}
            </span>
          )}
        </label>
      )}
      {!isNew && customer.openingBalancePaise > 0 && (
        <p className="text-sm text-slate-600">
          {t('openingEntry')}: ₹{paiseToInput(customer.openingBalancePaise)}
        </p>
      )}

      {!isNew && (
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            className="size-5 accent-brand"
            checked={form.active}
            onChange={(e) => update({ active: e.target.checked })}
          />
          <span className="font-medium">{t('customerActive')}</span>
        </label>
      )}

      <ErrorMessage error={error} />
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn" disabled={busy}>
          {busy ? t('saving') : isNew ? t('addCustomer') : t('save')}
        </button>
        {onCancel && (
          <button type="button" className="btn-secondary" onClick={onCancel}>
            {t('cancel')}
          </button>
        )}
        {saved && (
          <span role="status" className="text-green-700">
            ✓ {t('saved')}
          </span>
        )}
      </div>
    </form>
  );
}
