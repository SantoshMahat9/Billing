import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ErrorMessage } from '../../components/ErrorMessage';
import { useI18n } from '../../i18n';
import { api } from '../../services/api';
import type { SupplierDues } from '../../types';
import { formatRupees } from '../../utils/money';
import { SupplierForm } from './SupplierForm';

/** Every supplier with what the shop owes them. */
export function SupplierList() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [onlyOwed, setOnlyOwed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [data, setData] = useState<SupplierDues | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let current = true;
    const query = new URLSearchParams({ search, due: onlyOwed ? '1' : '0', status: 'all' });
    const timer = setTimeout(() => {
      api<SupplierDues>(`/suppliers?${query}`)
        .then((res) => current && (setData(res), setError(null)))
        .catch((e) => current && setError(e));
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [search, onlyOwed]);

  return (
    <div className="space-y-4">
      {adding ? (
        <section className="card">
          <SupplierForm onSaved={(s) => navigate(`/stock/suppliers/${s.id}`)} onCancel={() => setAdding(false)} />
        </section>
      ) : (
        <button type="button" className="btn" onClick={() => setAdding(true)}>
          {t('newSupplier')}
        </button>
      )}

      {data && (
        <p className="card flex flex-wrap items-baseline justify-between gap-2">
          <span className="font-medium">{t('owedToSuppliers')}</span>
          <span className="tabular-nums">
            <span className="text-xl font-bold text-brand" data-testid="total-owed">
              {formatRupees(data.totalOwedPaise)}
            </span>{' '}
            <span className="text-slate-600">
              ({t('suppliersToPay')}: {data.suppliersOwed})
            </span>
          </span>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <input
          className="input flex-1 basis-60"
          type="search"
          maxLength={100}
          placeholder={t('searchSuppliers')}
          aria-label={t('searchSuppliers')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            className="size-5 accent-brand"
            checked={onlyOwed}
            onChange={(e) => setOnlyOwed(e.target.checked)}
          />
          {t('onlyOwed')}
        </label>
      </div>

      <ErrorMessage error={error} />
      {!data ? (
        !error && <p>{t('loading')}</p>
      ) : data.suppliers.length === 0 ? (
        <p className="card text-slate-600">{t('noSuppliers')}</p>
      ) : (
        <ul className="card divide-y divide-slate-200 py-0" data-testid="supplier-list">
          {data.suppliers.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <Link to={`/stock/suppliers/${s.id}`} className="font-semibold break-words text-brand hover:underline">
                  {s.name}
                </Link>
                <p className="text-sm text-slate-600">
                  {s.phone || '—'}
                  {!s.active && ` · ${t('inactive')}`}
                </p>
              </div>
              <p className={`text-right tabular-nums ${s.balancePaise > 0 ? 'font-semibold text-red-700' : 'text-slate-600'}`}>
                {s.balancePaise > 0 ? `${t('weOwe')}: ${formatRupees(s.balancePaise)}` : t('nothingOwed')}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
