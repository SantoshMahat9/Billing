import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ErrorMessage } from '../../components/ErrorMessage';
import { useI18n } from '../../i18n';
import type { TranslationKey } from '../../i18n/translations';
import { api } from '../../services/api';
import type { Sale } from '../../types';
import { startOfDay, today } from '../../utils/dates';
import { formatRupees } from '../../utils/money';
import { formatBillDate, formatQuantity } from '../../utils/receipt';
import { useSession } from '../auth/AuthContext';

// The same figures as Reports → Sales, read from the same report, for today so far.
interface SalesTotals {
  bills: number;
  discountPaise: number;
  udharSalesPaise: number;
  udharLentPaise: number;
  cashCollectedPaise: number;
  upiCollectedPaise: number;
  netSalesPaise: number;
  cashInPaise: number;
  upiInPaise: number;
}

interface LowStockRow {
  productId: string;
  name: string;
  unit: string;
  stock: number;
  reorderLevel: number;
}

interface Promised {
  customers: number;
  duePaise: number;
}

interface Udhar {
  totalDuePaise: number;
  customersWithDue: number;
  payToday: Promised;
  payLate: Promised;
}

interface Data {
  today: SalesTotals;
  // Yesterday from midnight to this time of day, so the morning is not compared with a whole day.
  yesterday: SalesTotals;
  lowStock: { rows: LowStockRow[]; count: number } | null;
  udhar: Udhar | null;
  suppliers: { totalOwedPaise: number; suppliersOwed: number } | null;
  recent: Sale[] | null;
  at: Date;
}

const salesQuery = (from: string, to: string) => `/reports/sales?${new URLSearchParams({ from, to, groupBy: 'day' })}`;

/** Change against yesterday by this time. Up is good for every figure that shows one. */
function Delta({ now, before, money }: { now: number; before: number; money: boolean }) {
  const { t } = useI18n();
  const diff = now - before;
  const amount = money ? formatRupees(Math.abs(diff)) : String(Math.abs(diff));
  const [arrow, tone] = diff > 0 ? ['▲', 'text-green-800'] : diff < 0 ? ['▼', 'text-red-700'] : ['–', 'text-slate-600'];
  return (
    <p className="text-sm text-slate-600">
      <span className={tone}>
        {arrow} {diff > 0 ? '+' : diff < 0 ? '−' : ''}
        {amount}
      </span>{' '}
      {t('vsYesterdaySoFar')}
    </p>
  );
}

function Tile({ label, value, children, testId }: { label: string; value: string; children?: ReactNode; testId?: string }) {
  return (
    <div className="card space-y-1 p-3">
      <p className="text-sm text-slate-600">{label}</p>
      <p className="text-xl font-semibold break-words" data-testid={testId}>
        {value}
      </p>
      {children}
    </div>
  );
}

/** Today at a glance, for the owner and the manager. Read only. */
export function Dashboard() {
  const { t, language } = useI18n();
  const { can } = useSession();
  // Booleans, not `can` itself: it is a new function on every render.
  const seesCustomers = can('customers:view');
  const seesBills = can('sales:reprint');
  const seesSuppliers = can('purchases:create');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const now = new Date();
      const day = today();
      const sameTimeYesterday = new Date(now.getTime() - 86_400_000).toISOString();
      const [todays, yesterdays, stock, customers, sales, suppliers] = await Promise.all([
        api<{ totals: SalesTotals }>(salesQuery(startOfDay(day), startOfDay(day, 1))),
        api<{ totals: SalesTotals }>(salesQuery(startOfDay(day, -1), sameTimeYesterday)),
        api<{ rows: LowStockRow[]; totals: { lowStock: number } }>('/reports/stock?low=1'),
        seesCustomers ? api<Udhar>('/customers?due=1') : Promise.resolve(null),
        seesBills ? api<{ sales: Sale[] }>('/sales') : Promise.resolve(null),
        seesSuppliers
          ? api<{ totalOwedPaise: number; suppliersOwed: number }>('/suppliers?due=1')
          : Promise.resolve(null),
      ]);
      setData({
        today: todays.totals,
        yesterday: yesterdays.totals,
        lowStock: { rows: stock.rows, count: stock.totals.lowStock },
        udhar: customers,
        recent: sales && sales.sales.slice(0, 5),
        suppliers: suppliers && { totalOwedPaise: suppliers.totalOwedPaise, suppliersOwed: suppliers.suppliersOwed },
        at: now,
      });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }, [seesCustomers, seesBills, seesSuppliers]);

  useEffect(() => {
    void load();
    // Fresh figures when the owner comes back to this tab.
    const onVisible = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  if (!data) return error ? <ErrorMessage error={error} /> : <p className="card">{t('loading')}</p>;
  const { today: d, yesterday: y } = data;
  const time = new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', {
    timeStyle: 'short',
    numberingSystem: 'latn',
  }).format(data.at);

  return (
    <section className="space-y-3" aria-labelledby="dash-title" data-testid="dashboard">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="dash-title" className="text-xl font-bold">
          {t('today')}
        </h2>
        <div className="flex items-center gap-3">
          <span className="text-sm text-slate-600">
            {t('updatedAt')} {time}
          </span>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => void load()}>
            {t('refresh')}
          </button>
        </div>
      </div>
      <ErrorMessage error={error} />

      <div className="card space-y-1">
        <p className="text-slate-600">{t('netSales')}</p>
        <p className="text-4xl font-semibold break-words text-brand md:text-5xl" data-testid="dash-net-sales">
          {formatRupees(d.netSalesPaise)}
        </p>
        <Delta now={d.netSalesPaise} before={y.netSalesPaise} money />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Tile label={t('bills')} value={String(d.bills)} testId="dash-bills">
          <Delta now={d.bills} before={y.bills} money={false} />
        </Tile>
        <Tile label={t('cashIn')} value={formatRupees(d.cashInPaise)} testId="dash-cash-in">
          <Delta now={d.cashInPaise} before={y.cashInPaise} money />
        </Tile>
        <Tile label={t('upiIn')} value={formatRupees(d.upiInPaise)} testId="dash-upi-in">
          <Delta now={d.upiInPaise} before={y.upiInPaise} money />
        </Tile>
        <Tile label={t('udharGiven')} value={formatRupees(d.udharSalesPaise + d.udharLentPaise)} testId="dash-udhar-given" />
        <Tile
          label={t('udharCollected')}
          value={formatRupees(d.cashCollectedPaise + d.upiCollectedPaise)}
          testId="dash-udhar-collected"
        />
        <Tile label={t('discountGiven')} value={formatRupees(d.discountPaise)} testId="dash-discount" />
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {data.lowStock && (
          <div className="card space-y-2" data-testid="dash-low-stock">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold">
                {t('lowStock')} ({data.lowStock.count})
              </h3>
              <Link to="/reports?tab=stock" className="text-brand underline">
                {t('seeAll')}
              </Link>
            </div>
            {data.lowStock.count === 0 ? (
              <p className="text-slate-600">✓ {t('noLowStock')}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.lowStock.rows.slice(0, 6).map((p) => (
                  <li key={p.productId} className="flex justify-between gap-3 py-1">
                    <span className="min-w-0 break-words">⚠ {p.name}</span>
                    <span className="shrink-0 text-slate-700">
                      {formatQuantity(p.stock)} / {formatQuantity(p.reorderLevel)} {t(`unit_${p.unit}` as TranslationKey)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {data.udhar && (
          <div className="card space-y-2" data-testid="dash-udhar">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold">{t('udharOutstanding')}</h3>
              <Link to="/reports?tab=udhar" className="text-brand underline">
                {t('seeAll')}
              </Link>
            </div>
            <p className="text-xl font-semibold">{formatRupees(data.udhar.totalDuePaise)}</p>
            <p className="text-sm text-slate-600">
              {t('customersOwingCount')}: {data.udhar.customersWithDue}
            </p>
            {data.udhar.payLate.customers > 0 && (
              <Link to="/customers?pay=late" className="block font-semibold text-red-700 underline" data-testid="dash-pay-late">
                ⚠ {t('payLate')} ({data.udhar.payLate.customers}) · {formatRupees(data.udhar.payLate.duePaise)}
              </Link>
            )}
            {data.udhar.payToday.customers > 0 && (
              <Link to="/customers?pay=today" className="block text-brand underline" data-testid="dash-pay-today">
                {t('payToday')} ({data.udhar.payToday.customers}) · {formatRupees(data.udhar.payToday.duePaise)}
              </Link>
            )}
          </div>
        )}
        {data.suppliers && (
          <div className="card space-y-2" data-testid="dash-suppliers">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold">{t('owedToSuppliers')}</h3>
              <Link to="/stock?tab=suppliers" className="text-brand underline">
                {t('seeAll')}
              </Link>
            </div>
            <p className="text-xl font-semibold">{formatRupees(data.suppliers.totalOwedPaise)}</p>
            <p className="text-sm text-slate-600">
              {t('suppliersToPay')}: {data.suppliers.suppliersOwed}
            </p>
          </div>
        )}
      </div>

      {data.recent && (
        <div className="card space-y-2" data-testid="dash-recent">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold">{t('recentBills')}</h3>
            <Link to="/bills" className="text-brand underline">
              {t('seeAll')}
            </Link>
          </div>
          {data.recent.length === 0 ? (
            <p className="text-slate-600">{t('noBillsYet')}</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.recent.map((s) => (
                <li key={s.id}>
                  <Link to={`/bills/${s.id}`} className="flex flex-wrap justify-between gap-x-3 py-1.5 hover:bg-slate-50">
                    <span>
                      <span className="font-medium">{s.billNumber}</span> · {s.customerName ?? t('walkIn')}
                    </span>
                    <span className="text-slate-700">
                      {formatRupees(s.grandTotalPaise)} · {formatBillDate(s.createdAt, language)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
