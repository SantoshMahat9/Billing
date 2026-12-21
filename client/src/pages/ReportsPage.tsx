import { useEffect, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ErrorMessage } from '../components/ErrorMessage';
import { TabButton } from '../components/TabButton';
import { PayByLabel } from '../features/customers/UdharTools';
import { useI18n } from '../i18n';
import type { TranslationKey } from '../i18n/translations';
import { api } from '../services/api';
import type { Customer, Language } from '../types';
import { csvRupees, downloadCsv } from '../utils/csv';
import { monthRange, periodQuery, today } from '../utils/dates';
import { formatRoundOff, formatRupees } from '../utils/money';
import { formatBillDate, formatQuantity } from '../utils/receipt';

const TABS = ['sales', 'products', 'stock', 'discounts', 'udhar', 'suppliers'] as const;
type Tab = (typeof TABS)[number];

interface Range {
  from: string;
  to: string;
}

function useReport<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    setData(null);
    setError(null);
    api<T>(path)
      .then((res) => live && setData(res))
      .catch((e) => live && setError(e));
    return () => {
      live = false;
    };
  }, [path]);
  return { data, error };
}

const withPeriod = (path: string, range: Range, extra: Record<string, string> = {}) =>
  `${path}?${new URLSearchParams({ ...periodQuery(range.from, range.to), ...extra })}`;

function formatPeriod(period: string, language: Language) {
  const [y, m, d] = period.split('-').map(Number);
  const locale = language === 'hi' ? 'hi-IN' : 'en-IN';
  return d
    ? new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', numberingSystem: 'latn' }).format(new Date(y, m - 1, d))
    : new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', numberingSystem: 'latn' }).format(new Date(y, m - 1, 1));
}

/** Owner and manager reports. Everything is read from saved bills, returns and payments. */
export function ReportsPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.includes(params.get('tab') as Tab) ? (params.get('tab') as Tab) : 'sales';
  const [draft, setDraft] = useState<Range>({ from: today(), to: today() });
  const [range, setRange] = useState<Range>(draft);
  const usesPeriod = tab === 'sales' || tab === 'products' || tab === 'discounts' || tab === 'suppliers';

  const apply = (next: Range) => {
    setDraft(next);
    if (next.from && next.to && next.from <= next.to) setRange(next);
  };

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t('navReports')}</h1>
      <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {TABS.map((name) => (
          <TabButton key={name} active={tab === name} onClick={() => setParams({ tab: name })}>
            {t(`report_${name}` as TranslationKey)}
          </TabButton>
        ))}
      </div>

      {usesPeriod && (
        <div className="card flex flex-wrap items-end gap-3">
          <label className="space-y-1">
            <span className="block font-medium">{t('fromDate')}</span>
            <input className="input" type="date" value={draft.from} onChange={(e) => apply({ ...draft, from: e.target.value })} />
          </label>
          <label className="space-y-1">
            <span className="block font-medium">{t('toDate')}</span>
            <input className="input" type="date" value={draft.to} onChange={(e) => apply({ ...draft, to: e.target.value })} />
          </label>
          <button type="button" className="btn-secondary" onClick={() => apply({ from: today(), to: today() })}>
            {t('today')}
          </button>
          <button type="button" className="btn-secondary" onClick={() => apply(monthRange(0))}>
            {t('thisMonth')}
          </button>
          <button type="button" className="btn-secondary" onClick={() => apply(monthRange(-1))}>
            {t('lastMonth')}
          </button>
          {draft.from > draft.to && <p className="w-full text-sm text-red-700">{t('badDateRange')}</p>}
        </div>
      )}

      {tab === 'sales' && <SalesReport range={range} />}
      {tab === 'products' && <ProductsReport range={range} />}
      {tab === 'stock' && <StockReport />}
      {tab === 'discounts' && <DiscountReport range={range} />}
      {tab === 'udhar' && <UdharReport />}
      {tab === 'suppliers' && <SuppliersReport range={range} />}
    </div>
  );
}

function Stat({ label, value, tone, testId }: { label: string; value: ReactNode; tone?: 'good' | 'bad'; testId?: string }) {
  return (
    <div className="card p-3">
      <p className="text-sm text-slate-600">{label}</p>
      <p
        className={`text-xl font-bold tabular-nums ${tone === 'bad' ? 'text-red-700' : tone === 'good' ? 'text-green-800' : ''}`}
        data-testid={testId}
      >
        {value}
      </p>
    </div>
  );
}

function Loading({ error }: { error: unknown }) {
  const { t } = useI18n();
  return error ? <ErrorMessage error={error} /> : <p>{t('loading')}</p>;
}

function CsvButton({ onClick }: { onClick: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" className="btn-secondary" onClick={onClick}>
      {t('downloadExcel')}
    </button>
  );
}

// ---------------------------------------------------------------- sales

interface SalesRow {
  period: string;
  bills: number;
  subtotalPaise: number;
  discountPaise: number;
  roundOffPaise: number;
  salesPaise: number;
  cashSalesPaise: number;
  upiSalesPaise: number;
  udharSalesPaise: number;
  udharLentPaise: number;
  returns: number;
  refundsPaise: number;
  cashCollectedPaise: number;
  upiCollectedPaise: number;
  netSalesPaise: number;
  costOfGoodsPaise: number;
  profitPaise: number;
  cashInPaise: number;
  upiInPaise: number;
}

function SalesReport({ range }: { range: Range }) {
  const { t, language } = useI18n();
  const [groupBy, setGroupBy] = useState<'day' | 'month'>('day');
  const { data, error } = useReport<{ rows: SalesRow[]; totals: SalesRow; linesWithoutCost: number }>(
    withPeriod('/reports/sales', range, { groupBy }),
  );
  if (!data) return <Loading error={error} />;
  const { totals } = data;

  const columns: [TranslationKey, (r: SalesRow) => number][] = [
    ['salesAfterDiscount', (r) => r.salesPaise],
    ['discount', (r) => r.discountPaise],
    ['returns', (r) => r.refundsPaise],
    ['netSales', (r) => r.netSalesPaise],
    ['cash', (r) => r.cashSalesPaise],
    ['upi', (r) => r.upiSalesPaise],
    ['credit', (r) => r.udharSalesPaise],
    // Only when there is any: most days have none, and the table is wide already.
    ...(totals.udharLentPaise > 0
      ? ([['udharWithoutBill', (r) => r.udharLentPaise]] as [TranslationKey, (r: SalesRow) => number][])
      : []),
    ['udharCollected', (r) => r.cashCollectedPaise + r.upiCollectedPaise],
    ['estimatedProfit', (r) => r.profitPaise],
  ];
  const csv = () =>
    downloadCsv(`sales-${range.from}-to-${range.to}.csv`, [t('date'), t('bills'), ...columns.map(([k]) => t(k))], [
      ...data.rows.map((r) => [r.period, r.bills, ...columns.map(([, get]) => csvRupees(get(r)))]),
      [t('total'), totals.bills, ...columns.map(([, get]) => csvRupees(get(totals)))],
    ]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={t('netSales')} value={formatRupees(totals.netSalesPaise)} testId="net-sales" />
        <Stat label={t('bills')} value={totals.bills} />
        <Stat label={t('estimatedProfit')} value={formatRupees(totals.profitPaise)} tone={totals.profitPaise < 0 ? 'bad' : 'good'} testId="profit" />
        <Stat label={t('discountGiven')} value={formatRupees(totals.discountPaise)} />
        <Stat label={t('cashIn')} value={formatRupees(totals.cashInPaise)} testId="cash-in" />
        <Stat label={t('upiIn')} value={formatRupees(totals.upiInPaise)} testId="upi-in" />
        <Stat label={t('udharGiven')} value={formatRupees(totals.udharSalesPaise + totals.udharLentPaise)} testId="udhar-given" />
        <Stat label={t('udharCollected')} value={formatRupees(totals.cashCollectedPaise + totals.upiCollectedPaise)} />
      </div>
      {totals.returns > 0 && (
        <p>
          {t('returns')}: {totals.returns} · {formatRupees(totals.refundsPaise)}
        </p>
      )}
      {totals.roundOffPaise !== 0 && (
        <p>
          {t('roundOffInSales')}: <span data-testid="round-off">{formatRoundOff(totals.roundOffPaise)}</span>
        </p>
      )}
      <p className="text-sm text-slate-600">
        {t('profitNote')} {data.linesWithoutCost > 0 && t('linesWithoutCost')} {t('cashInNote')}
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2">
          <span className="font-medium">{t('groupBy')}</span>
          <select className="input w-auto" value={groupBy} onChange={(e) => setGroupBy(e.target.value as 'day' | 'month')}>
            <option value="day">{t('byDay')}</option>
            <option value="month">{t('byMonth')}</option>
          </select>
        </label>
        <CsvButton onClick={csv} />
      </div>

      {data.rows.length === 0 ? (
        <p className="card text-slate-600">{t('noSales')}</p>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-right text-sm" data-testid="sales-table">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-2 py-2 text-left">{t('date')}</th>
                <th className="px-2 py-2">{t('bills')}</th>
                {columns.map(([k]) => (
                  <th key={k} className="px-2 py-2">
                    {t(k)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {data.rows.map((r) => (
                <tr key={r.period} className="border-t border-slate-100">
                  <td className="px-2 py-2 text-left whitespace-nowrap">{formatPeriod(r.period, language)}</td>
                  <td className="px-2 py-2">{r.bills}</td>
                  {columns.map(([k, get]) => (
                    <td key={k} className="px-2 py-2 whitespace-nowrap">
                      {formatRupees(get(r))}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-slate-300 font-bold tabular-nums">
              <tr>
                <td className="px-2 py-2 text-left">{t('total')}</td>
                <td className="px-2 py-2">{totals.bills}</td>
                {columns.map(([k, get]) => (
                  <td key={k} className="px-2 py-2 whitespace-nowrap">
                    {formatRupees(get(totals))}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- products

interface ProductRow {
  productId: string;
  productCode: string;
  name: string;
  unit: string;
  bills: number;
  quantity: number;
  returnedQuantity: number;
  salesPaise: number;
  refundsPaise: number;
  netSalesPaise: number;
  costPaise: number;
  profitPaise: number;
}

function ProductsReport({ range }: { range: Range }) {
  const { t } = useI18n();
  const { data, error } = useReport<{
    rows: ProductRow[];
    totals: { products: number; netSalesPaise: number; profitPaise: number };
    unsold: { productId: string; productCode: string; name: string; unit: string; stock: number; valueAtCostPaise: number }[];
  }>(withPeriod('/reports/products', range));
  if (!data) return <Loading error={error} />;
  const unit = (u: string) => t(`unit_${u}` as TranslationKey);

  const csv = () =>
    downloadCsv(
      `products-${range.from}-to-${range.to}.csv`,
      [t('code'), t('productName'), t('unit'), t('qtySold'), t('qtyReturned'), t('netSales'), t('cost'), t('estimatedProfit')],
      data.rows.map((r) => [
        r.productCode,
        r.name,
        unit(r.unit),
        r.quantity,
        r.returnedQuantity,
        csvRupees(r.netSalesPaise),
        csvRupees(r.costPaise),
        csvRupees(r.profitPaise),
      ]),
    );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Stat label={t('productsSold')} value={data.totals.products} />
        <Stat label={t('netSales')} value={formatRupees(data.totals.netSalesPaise)} />
        <Stat label={t('estimatedProfit')} value={formatRupees(data.totals.profitPaise)} tone={data.totals.profitPaise < 0 ? 'bad' : 'good'} />
      </div>
      <p className="text-sm text-slate-600">{t('productSalesNote')}</p>
      <CsvButton onClick={csv} />
      {data.rows.length === 0 ? (
        <p className="card text-slate-600">{t('noSales')}</p>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-right text-sm" data-testid="products-table">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-2 py-2 text-left">{t('productName')}</th>
                <th className="px-2 py-2">{t('qtySold')}</th>
                <th className="px-2 py-2">{t('qtyReturned')}</th>
                <th className="px-2 py-2">{t('netSales')}</th>
                <th className="px-2 py-2">{t('cost')}</th>
                <th className="px-2 py-2">{t('estimatedProfit')}</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {data.rows.map((r) => (
                <tr key={r.productId} className="border-t border-slate-100">
                  <td className="px-2 py-2 text-left">
                    <Link to={`/products/${r.productId}`} className="text-brand hover:underline">
                      {r.name}
                    </Link>
                    <span className="block font-mono text-xs text-slate-500">{r.productCode}</span>
                  </td>
                  <td className="px-2 py-2 whitespace-nowrap">
                    {formatQuantity(r.quantity)} {unit(r.unit)}
                  </td>
                  <td className="px-2 py-2">{r.returnedQuantity ? formatQuantity(r.returnedQuantity) : ''}</td>
                  <td className="px-2 py-2">{formatRupees(r.netSalesPaise)}</td>
                  <td className="px-2 py-2">{formatRupees(r.costPaise)}</td>
                  <td className={`px-2 py-2 font-semibold ${r.profitPaise < 0 ? 'text-red-700' : ''}`}>{formatRupees(r.profitPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data.unsold.length > 0 && (
        <section className="card space-y-2">
          <h2 className="font-semibold">{t('notSold')}</h2>
          <p className="text-sm text-slate-600">{t('notSoldNote')}</p>
          <ul className="divide-y divide-slate-100" data-testid="unsold">
            {data.unsold.map((p) => (
              <li key={p.productId} className="flex justify-between gap-3 py-1">
                <Link to={`/products/${p.productId}`} className="text-brand hover:underline">
                  {p.name}
                </Link>
                <span className="text-slate-600 tabular-nums">
                  {formatQuantity(p.stock)} {unit(p.unit)} · {formatRupees(p.valueAtCostPaise)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- stock

interface StockRow {
  productId: string;
  productCode: string;
  name: string;
  unit: string;
  stock: number;
  reorderLevel: number;
  lowStock: boolean;
  purchasePricePaise: number;
  sellingPricePaise: number;
  valueAtCostPaise: number;
  valueAtPricePaise: number;
}

function StockReport() {
  const { t } = useI18n();
  const [lowOnly, setLowOnly] = useState(false);
  const { data, error } = useReport<{
    rows: StockRow[];
    totals: { products: number; lowStock: number; valueAtCostPaise: number; valueAtPricePaise: number };
  }>(`/reports/stock?low=${lowOnly ? 1 : 0}`);
  const unit = (u: string) => t(`unit_${u}` as TranslationKey);

  const csv = () =>
    data &&
    downloadCsv(
      `stock-${today()}.csv`,
      [t('code'), t('productName'), t('unit'), t('stock'), t('reorderLevel'), t('purchasePrice'), t('sellingPrice'), t('valueAtCost'), t('valueAtPrice')],
      data.rows.map((r) => [
        r.productCode,
        r.name,
        unit(r.unit),
        r.stock,
        r.reorderLevel,
        csvRupees(r.purchasePricePaise),
        csvRupees(r.sellingPricePaise),
        csvRupees(r.valueAtCostPaise),
        csvRupees(r.valueAtPricePaise),
      ]),
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="size-5 accent-brand" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
          {t('lowStockOnly')}
        </label>
        {data && <CsvButton onClick={() => csv()} />}
      </div>
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label={t('products')} value={data.totals.products} />
            <Stat label={t('lowStock')} value={data.totals.lowStock} tone={data.totals.lowStock ? 'bad' : undefined} />
            <Stat label={t('valueAtCost')} value={formatRupees(data.totals.valueAtCostPaise)} testId="value-at-cost" />
            <Stat label={t('valueAtPrice')} value={formatRupees(data.totals.valueAtPricePaise)} />
          </div>
          <div className="card overflow-x-auto p-0">
            <table className="w-full text-right text-sm" data-testid="stock-table">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2 py-2 text-left">{t('productName')}</th>
                  <th className="px-2 py-2">{t('stock')}</th>
                  <th className="px-2 py-2">{t('reorderLevelShort')}</th>
                  <th className="px-2 py-2">{t('valueAtCost')}</th>
                  <th className="px-2 py-2">{t('valueAtPrice')}</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {data.rows.map((r) => (
                  <tr key={r.productId} className={`border-t border-slate-100 ${r.lowStock ? 'bg-red-50' : ''}`}>
                    <td className="px-2 py-2 text-left">
                      <Link to={`/products/${r.productId}`} className="text-brand hover:underline">
                        {r.name}
                      </Link>
                      {r.lowStock && <span className="ml-2 text-xs font-semibold text-red-700">⚠ {t('lowStock')}</span>}
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap">
                      {formatQuantity(r.stock)} {unit(r.unit)}
                    </td>
                    <td className="px-2 py-2">{r.reorderLevel ? formatQuantity(r.reorderLevel) : ''}</td>
                    <td className="px-2 py-2">{formatRupees(r.valueAtCostPaise)}</td>
                    <td className="px-2 py-2">{formatRupees(r.valueAtPricePaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- discounts

function DiscountReport({ range }: { range: Range }) {
  const { t, language } = useI18n();
  const { data, error } = useReport<{
    bills: {
      id: string;
      billNumber: string;
      createdAt: string;
      customerName: string | null;
      createdByName: string;
      subtotalPaise: number;
      discountPercent: number;
      discountAmountPaise: number;
    }[];
    byStaff: { name: string; bills: number; discountPaise: number }[];
    totals: { bills: number; discountPaise: number };
  }>(withPeriod('/reports/discounts', range));
  if (!data) return <Loading error={error} />;

  const csv = () =>
    downloadCsv(
      `discounts-${range.from}-to-${range.to}.csv`,
      [t('billNumber'), t('date'), t('customer'), t('by'), t('subtotal'), t('discountPercent'), t('discountAmount')],
      data.bills.map((b) => [
        b.billNumber,
        formatBillDate(b.createdAt, language),
        b.customerName ?? '',
        b.createdByName,
        csvRupees(b.subtotalPaise),
        b.discountPercent,
        csvRupees(b.discountAmountPaise),
      ]),
    );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Stat label={t('discountedBills')} value={data.totals.bills} />
        <Stat label={t('discountGiven')} value={formatRupees(data.totals.discountPaise)} testId="discount-total" />
      </div>
      {data.byStaff.length > 0 && (
        <div className="card space-y-1">
          <h2 className="font-semibold">{t('discountByStaff')}</h2>
          {data.byStaff.map((s) => (
            <p key={s.name} className="flex justify-between tabular-nums">
              <span>
                {s.name} · {s.bills} {t('bills').toLowerCase()}
              </span>
              <span className="font-semibold">{formatRupees(s.discountPaise)}</span>
            </p>
          ))}
        </div>
      )}
      <CsvButton onClick={csv} />
      {data.bills.length === 0 ? (
        <p className="card text-slate-600">{t('noDiscounts')}</p>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-600">
              <tr>
                <th className="px-2 py-2">{t('billNumber')}</th>
                <th className="px-2 py-2">{t('date')}</th>
                <th className="px-2 py-2">{t('by')}</th>
                <th className="px-2 py-2 text-right">{t('discountPercent')}</th>
                <th className="px-2 py-2 text-right">{t('discountAmount')}</th>
              </tr>
            </thead>
            <tbody>
              {data.bills.map((b) => (
                <tr key={b.id} className="border-t border-slate-100">
                  <td className="px-2 py-2">
                    <Link to={`/bills/${b.id}`} className="font-mono text-brand hover:underline">
                      {b.billNumber}
                    </Link>
                    {b.customerName && <span className="block text-slate-500">{b.customerName}</span>}
                  </td>
                  <td className="px-2 py-2 whitespace-nowrap">{formatBillDate(b.createdAt, language)}</td>
                  <td className="px-2 py-2">{b.createdByName}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{b.discountPercent}%</td>
                  <td className="px-2 py-2 text-right font-semibold tabular-nums">{formatRupees(b.discountAmountPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- udhar

function UdharReport() {
  const { t } = useI18n();
  const { data, error } = useReport<{ customers: Customer[]; total: number; totalDuePaise: number; customersWithDue: number }>(
    '/customers?due=1',
  );
  if (!data) return <Loading error={error} />;
  const sorted = [...data.customers].sort((a, b) => b.balancePaise - a.balancePaise);

  const csv = () =>
    downloadCsv(
      `udhar-${today()}.csv`,
      [t('customerName'), t('phone'), t('due'), t('payBy')],
      sorted.map((c) => [c.name, c.phone, csvRupees(c.balancePaise), c.payByDate ?? '']),
    );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Stat label={t('totalUdhar')} value={formatRupees(data.totalDuePaise)} tone={data.totalDuePaise ? 'bad' : undefined} />
        <Stat label={t('customersOwingCount')} value={data.customersWithDue} />
      </div>
      <CsvButton onClick={csv} />
      {sorted.length === 0 ? (
        <p className="card text-slate-600">{t('noDue')}</p>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-600">
              <tr>
                <th className="px-2 py-2">{t('customerName')}</th>
                <th className="px-2 py-2">{t('phone')}</th>
                <th className="px-2 py-2 text-right">{t('due')}</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((c) => (
                <tr key={c.id} className="border-t border-slate-100">
                  <td className="px-2 py-2">
                    <Link to={`/customers/${c.id}`} className="text-brand hover:underline">
                      {c.name}
                    </Link>
                    <span className="block">
                      <PayByLabel customer={c} />
                    </span>
                  </td>
                  <td className="px-2 py-2">{c.phone}</td>
                  <td className="px-2 py-2 text-right font-semibold text-red-700 tabular-nums">{formatRupees(c.balancePaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.total > data.customers.length && (
            <p className="px-2 py-2 text-sm text-slate-600">
              {t('showingFirst')} {data.customers.length}. <Link to="/customers" className="text-brand hover:underline">{t('navCustomers')}</Link>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- suppliers

interface SupplierRow {
  supplierId: string | null;
  name: string | null;
  phone: string;
  purchases: number;
  boughtPaise: number;
  paidAtPurchasePaise: number;
  paidLaterPaise: number;
  correctedPaise: number;
  owedNowPaise: number;
}

/** Bought and paid in the period, next to what is owed today. */
function SuppliersReport({ range }: { range: Range }) {
  const { t } = useI18n();
  const { data, error } = useReport<{
    rows: SupplierRow[];
    totals: {
      boughtPaise: number;
      paidPaise: number;
      cashPaidPaise: number;
      upiPaidPaise: number;
      bankPaidPaise: number;
      correctedPaise: number;
      notRecordedPaise: number;
      owedNowPaise: number;
      suppliersOwed: number;
    };
  }>(withPeriod('/reports/suppliers', range));
  if (!data) return <Loading error={error} />;
  const { totals } = data;
  const name = (r: SupplierRow) => r.name ?? t('supplierNotNamed');
  const columns: [TranslationKey, (r: SupplierRow) => number][] = [
    ['bought', (r) => r.boughtPaise],
    ['paidToSuppliers', (r) => r.paidAtPurchasePaise + r.paidLaterPaise],
    ['corrections', (r) => r.correctedPaise],
    ['owedNow', (r) => r.owedNowPaise],
  ];

  const csv = () =>
    downloadCsv(
      `suppliers-${range.from}-to-${range.to}.csv`,
      [t('supplier'), t('phone'), t('purchases'), ...columns.map(([k]) => t(k))],
      data.rows.map((r) => [name(r), r.phone, r.purchases, ...columns.map(([, get]) => csvRupees(get(r)))]),
    );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Stat
          label={t('owedNow')}
          value={formatRupees(totals.owedNowPaise)}
          tone={totals.owedNowPaise ? 'bad' : undefined}
          testId="owed-now"
        />
        <Stat label={t('suppliersToPay')} value={totals.suppliersOwed} />
        <Stat label={t('bought')} value={formatRupees(totals.boughtPaise)} testId="bought" />
        <Stat label={t('paidCash')} value={formatRupees(totals.cashPaidPaise)} testId="paid-cash" />
        <Stat label={t('paidUpi')} value={formatRupees(totals.upiPaidPaise)} testId="paid-upi" />
        <Stat label={t('paidBank')} value={formatRupees(totals.bankPaidPaise)} testId="paid-bank" />
      </div>
      <p className="text-sm text-slate-600">
        {t('supplierReportNote')}{' '}
        {totals.notRecordedPaise > 0 && `${t('paymentNotRecorded')}: ${formatRupees(totals.notRecordedPaise)}.`}
      </p>
      <CsvButton onClick={csv} />
      {data.rows.length === 0 ? (
        <p className="card text-slate-600">{t('noSupplierActivity')}</p>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-right text-sm" data-testid="suppliers-table">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-2 py-2 text-left">{t('supplier')}</th>
                <th className="px-2 py-2">{t('purchases')}</th>
                {columns.map(([k]) => (
                  <th key={k} className="px-2 py-2">
                    {t(k)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {data.rows.map((r) => (
                <tr key={r.supplierId ?? 'none'} className="border-t border-slate-100">
                  <td className="px-2 py-2 text-left">
                    {r.supplierId ? (
                      <Link to={`/stock/suppliers/${r.supplierId}`} className="text-brand hover:underline">
                        {name(r)}
                      </Link>
                    ) : (
                      name(r)
                    )}
                  </td>
                  <td className="px-2 py-2">{r.purchases}</td>
                  {columns.map(([k, get]) => (
                    <td
                      key={k}
                      className={`px-2 py-2 whitespace-nowrap ${k === 'owedNow' && r.owedNowPaise > 0 ? 'font-semibold text-red-700' : ''}`}
                    >
                      {formatRupees(get(r))}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
