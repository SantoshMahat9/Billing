import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n';
import { api } from '../../services/api';
import type { Customer } from '../../types';
import { formatRupees } from '../../utils/money';
import { useSession } from '../auth/AuthContext';
import { CustomerForm } from '../customers/CustomerForm';

interface Props {
  customer: Customer | null;
  onChange: (customer: Customer | null) => void;
}

/** Walk-in by default; search for a customer or add one without leaving the bill. */
export function CustomerPicker({ customer, onChange }: Props) {
  const { can } = useSession();
  const { t } = useI18n();
  const [mode, setMode] = useState<'closed' | 'search' | 'add'>('closed');
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Customer[]>([]);

  useEffect(() => {
    if (mode !== 'search' || search.trim().length < 2) return setResults([]);
    let current = true;
    const timer = setTimeout(() => {
      api<{ customers: Customer[] }>(`/customers?search=${encodeURIComponent(search)}`)
        .then((res) => current && setResults(res.customers.slice(0, 8)))
        .catch(() => {});
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [search, mode]);

  const pick = (c: Customer | null) => {
    onChange(c);
    setMode('closed');
    setSearch('');
  };

  return (
    <div className="space-y-2">
      <p className="font-medium">{t('customer')}</p>
      {mode === 'closed' && (
        <div className="flex items-center justify-between gap-2 rounded-md bg-slate-100 p-3">
          <div className="min-w-0" data-testid="bill-customer">
            {customer ? (
              <>
                <p className="font-semibold wrap-anywhere">{customer.name}</p>
                <p className="text-sm text-slate-600 tabular-nums">
                  {customer.phone}
                  {customer.balancePaise > 0 && ` · ${t('udharNow')}: ${formatRupees(customer.balancePaise)}`}
                </p>
              </>
            ) : (
              <p>{t('walkIn')}</p>
            )}
          </div>
          <div className="flex gap-1">
            <button type="button" className="btn-secondary" onClick={() => setMode('search')}>
              {customer ? t('changeCustomer') : t('chooseCustomer')}
            </button>
            {customer && (
              <button
                type="button"
                className="btn-secondary px-3"
                aria-label={t('walkIn')}
                onClick={() => pick(null)}
              >
                ✕
              </button>
            )}
          </div>
        </div>
      )}

      {mode === 'search' && (
        <div className="space-y-2 rounded-md border border-slate-300 p-2">
          <input
            className="input"
            type="search"
            autoFocus
            placeholder={t('searchCustomers')}
            aria-label={t('searchCustomers')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setMode('closed')}
          />
          <ul className="divide-y divide-slate-200">
            {results.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 px-2 py-1 text-left hover:bg-slate-100"
                  onClick={() => pick(c)}
                >
                  <span>
                    <span className="font-semibold wrap-anywhere">{c.name}</span>{' '}
                    <span className="text-sm text-slate-600">{c.phone}</span>
                  </span>
                  {c.balancePaise > 0 && (
                    <span className="text-sm text-red-700 tabular-nums">{formatRupees(c.balancePaise)}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            {can('customers:manage') && (
              <button type="button" className="btn-secondary" onClick={() => setMode('add')}>
                {t('newCustomer')}
              </button>
            )}
            <button type="button" className="btn-secondary" onClick={() => setMode('closed')}>
              {t('cancel')}
            </button>
          </div>
        </div>
      )}

      {mode === 'add' && (
        <div className="rounded-md border border-slate-300 p-3">
          <CustomerForm compact onSaved={pick} onCancel={() => setMode('search')} />
        </div>
      )}
    </div>
  );
}
