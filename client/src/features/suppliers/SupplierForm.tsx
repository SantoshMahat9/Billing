import { useState, type FormEvent } from 'react';
import { ErrorMessage } from '../../components/ErrorMessage';
import { useI18n } from '../../i18n';
import { api } from '../../services/api';
import type { Supplier } from '../../types';
import { parseRupees } from '../../utils/money';

interface Props {
  /** Omit to add a new supplier. */
  supplier?: Supplier;
  onSaved: (supplier: Supplier) => void;
  onCancel?: () => void;
  /** Just name and phone, for quick adding while entering a purchase. */
  compact?: boolean;
}

export function SupplierForm({ supplier, onSaved, onCancel, compact }: Props) {
  const { t } = useI18n();
  const isNew = !supplier;
  const [form, setForm] = useState({
    name: supplier?.name ?? '',
    phone: supplier?.phone ?? '',
    address: supplier?.address ?? '',
    opening: '',
    active: supplier?.active ?? true,
  });
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const openingPaise = form.opening.trim() === '' ? 0 : parseRupees(form.opening);
  const update = (changes: Partial<typeof form>) => {
    setForm({ ...form, ...changes });
    setSaved(false);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (openingPaise === null || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ supplier: Supplier }>(isNew ? '/suppliers' : `/suppliers/${supplier.id}`, {
        method: isNew ? 'POST' : 'PATCH',
        body: {
          name: form.name.trim(),
          phone: form.phone.trim(),
          ...(!compact && { address: form.address.trim() }),
          ...(isNew ? { openingBalancePaise: openingPaise } : { active: form.active }),
        },
      });
      setSaved(true);
      onSaved(res.supplier);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className={`space-y-3 ${compact ? 'rounded-md border border-slate-200 p-3' : ''}`}>
      <label className="block space-y-1">
        <span className="font-medium">{t('supplierName')}</span>
        <input className="input" required maxLength={100} value={form.name} onChange={(e) => update({ name: e.target.value })} />
      </label>
      <label className="block space-y-1">
        <span className="font-medium">{t('phone')}</span>
        <input className="input" type="tel" maxLength={20} value={form.phone} onChange={(e) => update({ phone: e.target.value })} />
      </label>
      {!compact && (
        <label className="block space-y-1">
          <span className="font-medium">{t('address')}</span>
          <input className="input" maxLength={300} value={form.address} onChange={(e) => update({ address: e.target.value })} />
        </label>
      )}
      {!compact && isNew && (
        <label className="block space-y-1">
          <span className="font-medium">{t('supplierOpening')}</span>
          <input
            className="input tabular-nums"
            inputMode="decimal"
            aria-invalid={openingPaise === null}
            value={form.opening}
            onChange={(e) => update({ opening: e.target.value })}
          />
          <span className="block text-sm text-slate-600">{t('supplierOpeningHint')}</span>
          {openingPaise === null && (
            <span role="alert" className="block text-sm text-red-700">
              ⚠ {t('invalidAmount')}
            </span>
          )}
        </label>
      )}
      {!isNew && (
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            className="size-5 accent-brand"
            checked={form.active}
            onChange={(e) => update({ active: e.target.checked })}
          />
          {t('supplierActive')}
        </label>
      )}
      <ErrorMessage error={error} />
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn" disabled={busy || openingPaise === null}>
          {busy ? t('saving') : isNew ? t('addSupplier') : t('save')}
        </button>
        {onCancel && (
          <button type="button" className="btn-secondary" onClick={onCancel}>
            {t('cancel')}
          </button>
        )}
        {saved && !isNew && <span className="text-green-700">✓</span>}
      </div>
    </form>
  );
}
