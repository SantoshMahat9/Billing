import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ErrorMessage } from '../components/ErrorMessage';
import { useSession } from '../features/auth/AuthContext';
import { CustomerForm } from '../features/customers/CustomerForm';
import { useI18n } from '../i18n';
import { api } from '../services/api';
import type { Customer } from '../types';
import { formatRupees } from '../utils/money';

interface CustomerPage {
  customers: Customer[];
  total: number;
  pageSize: number;
  totalDuePaise: number;
  customersWithDue: number;
}

export function CustomersPage() {
  const { can } = useSession();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [onlyDue, setOnlyDue] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CustomerPage | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let current = true;
    const query = new URLSearchParams({ search, due: onlyDue ? '1' : '0', page: String(page) });
    const timer = setTimeout(() => {
      api<CustomerPage>(`/customers?${query}`)
        .then((res) => current && (setData(res), setError(null)))
        .catch((e) => current && setError(e));
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [search, onlyDue, page]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">{t('navCustomers')}</h1>
        {can('customers:manage') && !adding && (
          <button type="button" className="btn" onClick={() => setAdding(true)}>
            {t('addCustomer')}
          </button>
        )}
      </div>

      {adding && (
        <section className="card">
          <CustomerForm
            onSaved={(c) => navigate(`/customers/${c.id}`)}
            onCancel={() => setAdding(false)}
          />
        </section>
      )}

      {data && (
        <p className="card flex flex-wrap items-baseline justify-between gap-2">
          <span className="font-medium">{t('totalUdhar')}</span>
          <span className="tabular-nums">
            <span className="text-xl font-bold text-brand">{formatRupees(data.totalDuePaise)}</span>{' '}
            <span className="text-slate-600">
              ({data.customersWithDue} {t('customersOwing')})
            </span>
          </span>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <input
          className="input flex-1 basis-60"
          type="search"
          placeholder={t('searchCustomers')}
          aria-label={t('searchCustomers')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            className="size-5 accent-brand"
            checked={onlyDue}
            onChange={(e) => {
              setOnlyDue(e.target.checked);
              setPage(1);
            }}
          />
          {t('onlyWithDue')}
        </label>
      </div>

      <ErrorMessage error={error} />
      {!data ? (
        !error && <p>{t('loading')}</p>
      ) : data.customers.length === 0 ? (
        <p className="card text-slate-600">{t('noCustomers')}</p>
      ) : (
        <ul className="card divide-y divide-slate-200 py-0">
          {data.customers.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <Link to={`/customers/${c.id}`} className="font-semibold text-brand hover:underline">
                  {c.name}
                </Link>
                <p className="text-sm text-slate-600">
                  {c.phone || '—'}
                  {!c.active && ` · ${t('inactive')}`}
                </p>
              </div>
              <p className={`text-right tabular-nums ${c.balancePaise > 0 ? 'font-semibold text-red-700' : 'text-slate-600'}`}>
                {c.balancePaise > 0 ? `${t('due')}: ${formatRupees(c.balancePaise)}` : t('noDue')}
              </p>
            </li>
          ))}
        </ul>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-center gap-3">
          <button type="button" className="btn-secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            {t('previous')}
          </button>
          <span>
            {t('page')} {page} / {pages}
          </span>
          <button type="button" className="btn-secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            {t('next')}
          </button>
        </div>
      )}
    </div>
  );
}
