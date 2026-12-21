import { CustomerPayment } from '../models/CustomerPayment.js';
import { Product } from '../models/Product.js';
import { Purchase } from '../models/Purchase.js';
import { Sale } from '../models/Sale.js';
import { SaleReturn } from '../models/SaleReturn.js';
import { Supplier } from '../models/Supplier.js';
import { SupplierPayment } from '../models/SupplierPayment.js';
import { UdharEntry } from '../models/UdharEntry.js';
import { lineTotalPaise } from './billing.js';

// Reports read saved bills, returns and payments only; they never change anything.
// Profit is an estimate: it uses the purchase price saved on each bill line and
// leaves out shop expenses and tax.

export interface Period {
  from: Date;
  to: Date;
  timeZone: string;
}

const inRange = ({ from, to }: Period) => ({ createdAt: { $gte: from, $lt: to } });

const periodKey = (groupBy: 'day' | 'month', timeZone: string) => ({
  $dateToString: { format: groupBy === 'day' ? '%Y-%m-%d' : '%Y-%m', date: '$createdAt', timezone: timeZone },
});

/** quantity × unit cost for one line, in paise (missing cost counts as 0). */
const lineCost = (line: string) => ({
  $round: [{ $divide: [{ $multiply: [`${line}.quantityMilli`, { $ifNull: [`${line}.unitCostPaise`, 0] }] }, 1000] }, 0],
});

/** What a bill took in by one method, from its payment rows (a split bill has several). */
const paidBy = (method: string) => ({
  $sum: {
    $reduce: {
      input: '$payments',
      initialValue: 0,
      in: { $add: ['$$value', { $cond: [{ $eq: ['$$this.method', method] }, '$$this.amountPaise', 0] }] },
    },
  },
});

const sumIf = (condition: unknown, value: unknown) => ({ $sum: { $cond: [condition, value, 0] } });
const is = (field: string, value: string) => ({ $eq: [field, value] });

const SALE_FIELDS = [
  'bills',
  'subtotalPaise',
  'discountPaise',
  'roundOffPaise',
  'salesPaise',
  'cashSalesPaise',
  'upiSalesPaise',
  'udharSalesPaise',
  'costPaise',
  'returns',
  'refundsPaise',
  'cashRefundsPaise',
  'upiRefundsPaise',
  'udharRefundsPaise',
  'restockedCostPaise',
  'cashCollectedPaise',
  'upiCollectedPaise',
  // Udhar given without a bill, and how much of it left as cash or UPI.
  'udharLentPaise',
  'cashLentPaise',
  'upiLentPaise',
] as const;
type SaleFields = Record<(typeof SALE_FIELDS)[number], number>;

function withTotals(row: SaleFields) {
  const netSalesPaise = row.salesPaise - row.refundsPaise;
  const costOfGoodsPaise = row.costPaise - row.restockedCostPaise;
  return {
    ...row,
    netSalesPaise,
    costOfGoodsPaise,
    profitPaise: netSalesPaise - costOfGoodsPaise,
    // Money that came in: sales, less refunds, plus Udhar paid back, less money lent.
    cashInPaise: row.cashSalesPaise - row.cashRefundsPaise + row.cashCollectedPaise - row.cashLentPaise,
    upiInPaise: row.upiSalesPaise - row.upiRefundsPaise + row.upiCollectedPaise - row.upiLentPaise,
  };
}

/** Sales, returns and money received, per day or per month. */
export async function salesReport(period: Period, groupBy: 'day' | 'month') {
  const key = periodKey(groupBy, period.timeZone);
  const [sales, returns, collections, lent, missingCost] = await Promise.all([
    Sale.aggregate<Partial<SaleFields> & { _id: string }>([
      { $match: inRange(period) },
      {
        $group: {
          _id: key,
          bills: { $sum: 1 },
          subtotalPaise: { $sum: '$subtotalPaise' },
          discountPaise: { $sum: '$discountAmountPaise' },
          roundOffPaise: { $sum: '$roundOffPaise' },
          salesPaise: { $sum: '$grandTotalPaise' },
          cashSalesPaise: paidBy('cash'),
          upiSalesPaise: paidBy('upi'),
          udharSalesPaise: { $sum: '$dueAmountPaise' },
          costPaise: { $sum: { $sum: { $map: { input: '$items', in: lineCost('$$this') } } } },
        },
      },
    ]),
    SaleReturn.aggregate<Partial<SaleFields> & { _id: string }>([
      { $match: inRange(period) },
      {
        $group: {
          _id: key,
          returns: { $sum: 1 },
          refundsPaise: { $sum: '$refundPaise' },
          cashRefundsPaise: sumIf(is('$refundMethod', 'cash'), '$refundPaise'),
          upiRefundsPaise: sumIf(is('$refundMethod', 'upi'), '$refundPaise'),
          udharRefundsPaise: sumIf(is('$refundMethod', 'udhar'), '$refundPaise'),
          restockedCostPaise: {
            $sum: {
              $sum: {
                $map: { input: { $filter: { input: '$items', cond: '$$this.restock' } }, in: lineCost('$$this') },
              },
            },
          },
        },
      },
    ]),
    CustomerPayment.aggregate<Partial<SaleFields> & { _id: string }>([
      { $match: inRange(period) },
      {
        $group: {
          _id: key,
          cashCollectedPaise: sumIf(is('$method', 'cash'), '$amountPaise'),
          upiCollectedPaise: sumIf(is('$method', 'upi'), '$amountPaise'),
        },
      },
    ]),
    UdharEntry.aggregate<Partial<SaleFields> & { _id: string }>([
      { $match: inRange(period) },
      {
        $group: {
          _id: key,
          udharLentPaise: { $sum: '$amountPaise' },
          cashLentPaise: sumIf(is('$method', 'cash'), '$amountPaise'),
          upiLentPaise: sumIf(is('$method', 'upi'), '$amountPaise'),
        },
      },
    ]),
    // Bill lines saved before costs were recorded make the profit less certain.
    Sale.aggregate<{ n: number }>([
      { $match: inRange(period) },
      { $unwind: '$items' },
      { $match: { 'items.unitCostPaise': { $not: { $type: 'number' } } } },
      { $count: 'n' },
    ]),
  ]);

  const byPeriod = new Map<string, SaleFields>();
  for (const part of [sales, returns, collections, lent]) {
    for (const { _id, ...values } of part) {
      const row = byPeriod.get(_id) ?? (Object.fromEntries(SALE_FIELDS.map((f) => [f, 0])) as SaleFields);
      Object.assign(row, values);
      byPeriod.set(_id, row);
    }
  }
  const rows = [...byPeriod.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, row]) => ({ period, ...withTotals(row) }));
  const total = Object.fromEntries(
    SALE_FIELDS.map((f) => [f, rows.reduce((sum, row) => sum + row[f], 0)]),
  ) as SaleFields;

  return { rows, totals: withTotals(total), linesWithoutCost: missingCost[0]?.n ?? 0 };
}

/** What sold, product by product, after the bill discount and returns. */
export async function productReport(period: Period) {
  const [sold, returned] = await Promise.all([
    Sale.aggregate<{
      _id: unknown;
      name: string;
      productCode: string;
      unit: string;
      quantityMilli: number;
      salesPaise: number;
      costPaise: number;
      bills: number;
    }>([
      { $match: inRange(period) },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.productId',
          name: { $last: '$items.name' },
          productCode: { $last: '$items.productCode' },
          unit: { $last: '$items.unit' },
          quantityMilli: { $sum: '$items.quantityMilli' },
          // The line's share of the bill discount is taken off.
          salesPaise: {
            $sum: { $multiply: ['$items.lineTotalPaise', { $subtract: [1, { $divide: ['$discountPercent', 100] }] }] },
          },
          costPaise: { $sum: lineCost('$items') },
          bills: { $sum: 1 },
        },
      },
    ]),
    SaleReturn.aggregate<{ _id: unknown; quantityMilli: number; refundPaise: number; restockedCostPaise: number }>([
      { $match: inRange(period) },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.productId',
          quantityMilli: { $sum: '$items.quantityMilli' },
          refundPaise: { $sum: '$items.refundPaise' },
          restockedCostPaise: { $sum: { $cond: ['$items.restock', lineCost('$items'), 0] } },
        },
      },
    ]),
  ]);

  const returnsById = new Map(returned.map((r) => [String(r._id), r]));
  const rows = sold
    .map((s) => {
      const r = returnsById.get(String(s._id));
      const salesPaise = Math.round(s.salesPaise);
      const netSalesPaise = salesPaise - (r?.refundPaise ?? 0);
      const costPaise = s.costPaise - (r?.restockedCostPaise ?? 0);
      return {
        productId: String(s._id),
        productCode: s.productCode,
        name: s.name,
        unit: s.unit,
        bills: s.bills,
        quantity: s.quantityMilli / 1000,
        returnedQuantity: (r?.quantityMilli ?? 0) / 1000,
        salesPaise,
        refundsPaise: r?.refundPaise ?? 0,
        netSalesPaise,
        costPaise,
        profitPaise: netSalesPaise - costPaise,
      };
    })
    .sort((a, b) => b.netSalesPaise - a.netSalesPaise);

  // Products in stock that did not sell at all in the period.
  const unsold = await Product.find({
    active: true,
    stockMilli: { $gt: 0 },
    _id: { $nin: sold.map((s) => s._id) },
  })
    .sort({ name: 1 })
    .limit(200);

  const sum = (field: 'salesPaise' | 'refundsPaise' | 'netSalesPaise' | 'costPaise' | 'profitPaise') =>
    rows.reduce((total, row) => total + row[field], 0);
  return {
    rows,
    totals: {
      products: rows.length,
      salesPaise: sum('salesPaise'),
      refundsPaise: sum('refundsPaise'),
      netSalesPaise: sum('netSalesPaise'),
      costPaise: sum('costPaise'),
      profitPaise: sum('profitPaise'),
    },
    unsold: unsold.map((p) => ({
      productId: String(p._id),
      productCode: p.productCode,
      name: p.name,
      unit: p.unit,
      stock: p.stockMilli / 1000,
      valueAtCostPaise: lineTotalPaise(p.stockMilli, p.purchasePricePaise),
    })),
  };
}

/** Stock on hand today and what it is worth. */
export async function stockReport(lowOnly: boolean) {
  const products = await Product.find({
    active: true,
    ...(lowOnly && {
      $expr: { $and: [{ $gt: ['$reorderLevelMilli', 0] }, { $lte: ['$stockMilli', '$reorderLevelMilli'] }] },
    }),
  }).sort({ name: 1 });

  const rows = products.map((p) => ({
    productId: String(p._id),
    productCode: p.productCode,
    name: p.name,
    unit: p.unit,
    stock: p.stockMilli / 1000,
    reorderLevel: p.reorderLevelMilli / 1000,
    lowStock: p.reorderLevelMilli > 0 && p.stockMilli <= p.reorderLevelMilli,
    purchasePricePaise: p.purchasePricePaise,
    sellingPricePaise: p.sellingPricePaise,
    valueAtCostPaise: lineTotalPaise(Math.max(0, p.stockMilli), p.purchasePricePaise),
    valueAtPricePaise: lineTotalPaise(Math.max(0, p.stockMilli), p.sellingPricePaise),
  }));
  return {
    rows,
    totals: {
      products: rows.length,
      lowStock: rows.filter((r) => r.lowStock).length,
      valueAtCostPaise: rows.reduce((sum, r) => sum + r.valueAtCostPaise, 0),
      valueAtPricePaise: rows.reduce((sum, r) => sum + r.valueAtPricePaise, 0),
    },
  };
}

const SUPPLIER_FIELDS = [
  'purchases',
  'boughtPaise',
  'paidAtPurchasePaise',
  'paidLaterPaise',
  'cashPaidPaise',
  'upiPaidPaise',
  'bankPaidPaise',
  'correctedPaise',
  // Purchases saved before payments were recorded: bought, but not known how paid.
  'notRecordedPaise',
] as const;
type SupplierFields = Record<(typeof SUPPLIER_FIELDS)[number], number>;

/** Bought from and paid to each supplier in the period, and what is owed to each today. */
export async function supplierReport(period: Period) {
  const paidBy = (method: string) => sumIf(is('$paymentMethod', method), '$paidPaise');
  const [bought, paid, owed] = await Promise.all([
    Purchase.aggregate<Record<string, number> & { _id: unknown }>([
      { $match: inRange(period) },
      {
        $group: {
          _id: '$supplierId',
          purchases: { $sum: 1 },
          boughtPaise: { $sum: '$totalPaise' },
          paidAtPurchasePaise: { $sum: '$paidPaise' },
          cash: paidBy('cash'),
          upi: paidBy('upi'),
          bank: paidBy('bank'),
          notRecordedPaise: sumIf({ $eq: [{ $ifNull: ['$paidPaise', null] }, null] }, '$totalPaise'),
        },
      },
    ]),
    SupplierPayment.aggregate<Record<string, number> & { _id: unknown }>([
      { $match: inRange(period) },
      {
        $group: {
          _id: '$supplierId',
          cash: sumIf(is('$method', 'cash'), '$amountPaise'),
          upi: sumIf(is('$method', 'upi'), '$amountPaise'),
          bank: sumIf(is('$method', 'bank'), '$amountPaise'),
          reduced: sumIf(is('$method', 'reduce'), '$amountPaise'),
          increased: sumIf(is('$method', 'increase'), '$amountPaise'),
        },
      },
    ]),
    Supplier.find({ balancePaise: { $gt: 0 } }),
  ]);

  // null stands for goods bought without naming a supplier.
  const key = (id: unknown) => (id ? String(id) : '');
  const boughtBy = new Map(bought.map((b) => [key(b._id), b]));
  const paidTo = new Map(paid.map((p) => [key(p._id), p]));
  const ids = new Set([...boughtBy.keys(), ...paidTo.keys(), ...owed.map((s) => String(s._id))]);
  const suppliers = await Supplier.find({ _id: { $in: [...ids].filter(Boolean) } });
  const byId = new Map(suppliers.map((s) => [String(s._id), s]));

  const rows = [...ids]
    .map((id) => {
      const b = boughtBy.get(id);
      const p = paidTo.get(id);
      const supplier = byId.get(id);
      const cashLater = p?.cash ?? 0;
      const upiLater = p?.upi ?? 0;
      const bankLater = p?.bank ?? 0;
      return {
        supplierId: id || null,
        name: supplier?.name ?? null,
        phone: supplier?.phone ?? '',
        purchases: b?.purchases ?? 0,
        boughtPaise: b?.boughtPaise ?? 0,
        paidAtPurchasePaise: b?.paidAtPurchasePaise ?? 0,
        paidLaterPaise: cashLater + upiLater + bankLater,
        cashPaidPaise: (b?.cash ?? 0) + cashLater,
        upiPaidPaise: (b?.upi ?? 0) + upiLater,
        bankPaidPaise: (b?.bank ?? 0) + bankLater,
        // Changes to the debt without money; below zero when it was lowered.
        correctedPaise: (p?.increased ?? 0) - (p?.reduced ?? 0),
        notRecordedPaise: b?.notRecordedPaise ?? 0,
        owedNowPaise: supplier?.balancePaise ?? 0,
      };
    })
    .sort((a, b) => b.owedNowPaise - a.owedNowPaise || b.boughtPaise - a.boughtPaise);

  const totals = Object.fromEntries(
    SUPPLIER_FIELDS.map((f) => [f, rows.reduce((sum, row) => sum + row[f], 0)]),
  ) as SupplierFields;
  return {
    rows,
    totals: {
      ...totals,
      paidPaise: totals.paidAtPurchasePaise + totals.paidLaterPaise,
      owedNowPaise: rows.reduce((sum, row) => sum + row.owedNowPaise, 0),
      suppliersOwed: owed.length,
    },
  };
}

/** Every discounted bill in the period, and who gave how much. */
export async function discountReport(period: Period) {
  const match = { ...inRange(period), discountAmountPaise: { $gt: 0 } };
  const [bills, byStaff] = await Promise.all([
    Sale.find(match).sort({ createdAt: -1, _id: -1 }).limit(500),
    Sale.aggregate<{ _id: string; bills: number; discountPaise: number }>([
      { $match: match },
      { $group: { _id: '$createdByName', bills: { $sum: 1 }, discountPaise: { $sum: '$discountAmountPaise' } } },
      { $sort: { discountPaise: -1 } },
    ]),
  ]);
  return {
    bills: bills.map((s) => ({
      id: String(s._id),
      billNumber: s.billNumber,
      createdAt: s.createdAt,
      customerName: s.customerName ?? null,
      createdByName: s.createdByName,
      subtotalPaise: s.subtotalPaise,
      discountPercent: s.discountPercent,
      discountAmountPaise: s.discountAmountPaise,
      grandTotalPaise: s.grandTotalPaise,
    })),
    byStaff: byStaff.map((s) => ({ name: s._id, bills: s.bills, discountPaise: s.discountPaise })),
    totals: {
      bills: byStaff.reduce((sum, s) => sum + s.bills, 0),
      discountPaise: byStaff.reduce((sum, s) => sum + s.discountPaise, 0),
    },
  };
}
