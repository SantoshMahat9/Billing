import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ErrorMessage } from '../components/ErrorMessage';
import { useI18n } from '../i18n';
import { api } from '../services/api';
import type { Sale, SaleMethod } from '../types';
import { formatRupees } from '../utils/money';
import { startOfDay, today } from '../utils/dates';
import { formatBillDate } from '../utils/receipt';

interface BillList {
  sales: Sale[];
  total: number;
  totalPaise: number;
  page: number;
  pageSize: number;
}

interface Filters {
  search: string;
  from: string;
  to: string;
  method: '' | SaleMethod;
}

export function BillsPage() {
  const { t, language } = useI18n();
  const [draft, setDraft] = useState<Filters>({ search: '', from: '', to: '', method: '' });
  const [filters, setFilters] = useState(draft);
  const [page, setPage] = useState(1);
  const [list, setList] = useState<BillList | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    const query = new URLSearchParams({ page: String(page) });
    if (filters.search.trim()) query.set('search', filters.search.trim());
    if (filters.from) query.set('from', startOfDay(filters.from));
    if (filters.to) query.set('to', startOfDay(filters.to, 1));
    if (filters.method) query.set('method', filters.method);
    let live = true;
    api<BillList>(`/sales?${query}`)
      .then((res) => {
        if (!live) return;
        setList(res);
        setError(null);
      })
      .catch((e) => live && setError(e));
    return () => {
      live = false;
    };
  }, [filters, page]);

  const apply = (next: Filters) => {
    setDraft(next);
    setFilters(next);
    setPage(1);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    apply(draft);
  };
  const pages = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t('billsTitle')}</h1>
      <form onSubmit={submit} className="card grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block space-y-1 sm:col-span-2">
          <span className="font-medium">{t('searchBills')}</span>
          <input
            className="input"
            type="search"
            maxLength={60}
            value={draft.search}
            onChange={(e) => setDraft({ ...draft, search: e.target.value })}
          />
        </label>
        <label className="block space-y-1">
          <span className="font-medium">{t('fromDate')}</span>
          <input className="input" type="date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
        </label>
        <label className="block space-y-1">
          <span className="font-medium">{t('toDate')}</span>
          <input className="input" type="date" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
        </label>
        <label className="block space-y-1">
          <span className="font-medium">{t('paymentMethod')}</span>
          <select
            className="input"
            value={draft.method}
            onChange={(e) => setDraft({ ...draft, method: e.target.value as Filters['method'] })}
          >
            <option value="">{t('all')}</option>
            <option value="cash">{t('cash')}</option>
            <option value="upi">{t('upi')}</option>
            <option value="credit">{t('credit')}</option>
            <option value="mixed">{t('mixed')}</option>
          </select>
        </label>
        <div className="flex flex-wrap items-end gap-2 sm:col-span-2 lg:col-span-3">
          <button className="btn">{t('find')}</button>
          <button type="button" className="btn-secondary" onClick={() => apply({ ...draft, from: today(), to: today() })}>
            {t('today')}
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => apply({ search: '', from: '', to: '', method: '' })}
          >
            {t('clearFilters')}
          </button>
        </div>
      </form>

      <ErrorMessage error={error} />
      {!list ? (
        !error && <p>{t('loading')}</p>
      ) : (
        <>
          <p className="text-lg" data-testid="bills-summary">
            <span className="font-bold">{list.total}</span> {t('billsCount')} ·{' '}
            <span className="font-bold tabular-nums">{formatRupees(list.totalPaise)}</span>
          </p>
          {list.sales.length === 0 ? (
            <p className="card text-slate-600">{t('noBills')}</p>
          ) : (
            <div className="card overflow-x-auto p-0">
              <table className="w-full text-left">
                <thead className="bg-slate-50 text-sm text-slate-600">
                  <tr>
                    <th className="px-3 py-2">{t('billNumber')}</th>
                    <th className="px-3 py-2">{t('date')}</th>
                    <th className="px-3 py-2">{t('customer')}</th>
                    <th className="px-3 py-2">{t('paymentMethod')}</th>
                    <th className="px-3 py-2 text-right">{t('payable')}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.sales.map((sale) => (
                    <tr key={sale.id} className="border-t border-slate-100">
                      <td className="px-3 py-2">
                        <Link to={`/bills/${sale.id}`} className="font-mono font-semibold text-brand hover:underline">
                          {sale.billNumber}
                        </Link>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">{formatBillDate(sale.createdAt, language)}</td>
                      <td className="px-3 py-2">{sale.customerName ?? <span className="text-slate-500">{t('walkIn')}</span>}</td>
                      <td className="px-3 py-2">{t(sale.paymentMethod)}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatRupees(sale.grandTotalPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {pages > 1 && (
            <div className="flex items-center gap-3">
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
        </>
      )}
    </div>
  );
}
